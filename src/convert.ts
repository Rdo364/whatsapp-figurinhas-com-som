import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ConversionError, ffmpeg, mapLimit, PARALLEL, probe, ToolError, withTempDir } from './ffmpeg.js';
import { addStickerMetadata, inspectWebp, type StickerMetadata } from './webp.js';

/** Limites das figurinhas do WhatsApp (repositório oficial WhatsApp/stickers). */
export const STICKER_SIZE = 512;
export const MAX_STATIC_BYTES = 100_000;
export const MAX_ANIMATED_BYTES = 500_000;
export const MAX_SECONDS = 10;
export const MAX_INPUT_BYTES = 16 * 1024 * 1024;
export const MAX_AUDIO_BYTES = 256_000;

/** Espaço guardado para o bloco EXIF com nome do pacote. */
const METADATA_RESERVE = 2_000;
/** Volume máximo abaixo disso (dBFS) conta como "sem som audível". */
const SILENCE_DB = -50;

/**
 * Como o vídeo ocupa o quadrado 512×512:
 * - `cortar` (padrão): preenche o quadrado inteiro cortando o excesso no centro, sem bordas.
 * - `esticar`: estica o vídeo para preencher o quadrado inteiro, sem cortar e sem bordas
 *   (a imagem fica um pouco deformada se não for quadrada).
 * - `inteiro`: mostra o quadro todo, com bordas transparentes onde sobrar espaço.
 */
export type FitMode = 'cortar' | 'esticar' | 'inteiro';

/** Efeitos de áudio do `!som`. */
export const AUDIO_EFFECTS = ['estourado', 'esquilo', 'grave', 'eco'] as const;
export type AudioEffect = (typeof AUDIO_EFFECTS)[number];

/** Velocidade mínima e máxima aceitas (ex.: `0.5x` a `4x`). */
export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;

/** Edições pedidas pela pessoa: trecho, velocidade, reverso e efeitos no áudio. */
export type EditOptions = {
  /** Início do trecho, em segundos do vídeo original. */
  start?: number;
  /** Fim do trecho, em segundos do vídeo original. */
  end?: number;
  /** 2 = o dobro da velocidade, 0.5 = metade. */
  speed?: number;
  reverse?: boolean;
  effects?: AudioEffect[];
};

export type StickerOptions = {
  fit?: FitMode;
  edit?: EditOptions;
  /** A origem é uma imagem parada (foto + áudio): aceita animação com poucos quadros diferentes. */
  still?: boolean;
  meta?: StickerMetadata;
  /** Também extrai o áudio (em paralelo com a imagem). */
  withAudio?: boolean;
  /** Recebe o tempo de cada etapa, para medir desempenho. */
  onStep?: (step: string, ms: number) => void;
};

export type StickerResult = {
  sticker: Buffer;
  animated: boolean;
  durationMs: number;
  /** O trecho pedido era mais longo que o limite e só o começo dele foi usado. */
  trimmed: boolean;
  /** O arquivo de origem tem uma faixa de áudio. */
  hasAudio: boolean;
  /** Áudio Ogg/Opus pronto, quando `withAudio` foi pedido e deu certo. */
  audio?: Buffer;
  /** A faixa de áudio existe, mas está em silêncio. */
  audioSilent?: boolean;
  /** Por que o áudio não pôde ser preparado (a figurinha em si saiu). */
  audioError?: Error;
};

/**
 * Degraus de qualidade, do melhor para o mais leve: [quadros/s, qualidade WebP, resolução de trabalho].
 * Abaixo de 512 o conteúdo é reduzido e ampliado de volta: o arquivo fica menor e a figurinha
 * continua do mesmo tamanho na tela.
 */
const LADDER: readonly (readonly [number, number, number])[] = [
  [15, 60, 512], [12, 50, 512], [10, 45, 448], [10, 35, 384], [8, 30, 320], [6, 25, 256], [5, 20, 192],
];

function withMetadata(webp: Buffer, meta?: StickerMetadata): Buffer {
  return meta?.packName || meta?.publisher ? addStickerMetadata(webp, meta) : webp;
}

function checkInput(input: Buffer): void {
  if (!input.length) throw new ConversionError('O arquivo veio vazio.');
  if (input.length > MAX_INPUT_BYTES) throw new ConversionError('O arquivo passa de 16 MB.');
}

/** Primeira etapa: só ajusta o enquadramento (o resto fica para os degraus). */
function framingFilter(fit: FitMode, fps?: number, speed = 1, reverse = false): string {
  const S = STICKER_SIZE;
  const steps = [speed !== 1 ? `setpts=PTS/${speed}` : '', fps ? `fps=${fps}` : ''];
  if (fit === 'cortar') steps.push(`scale=${S}:${S}:force_original_aspect_ratio=increase:flags=lanczos`, `crop=${S}:${S}`);
  else if (fit === 'esticar') steps.push(`scale=${S}:${S}:flags=lanczos`);
  else steps.push(`scale=${S}:${S}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos`);
  steps.push('setsar=1');
  if (reverse) steps.push('reverse');
  return steps.filter(Boolean).join(',');
}

/** Filtro de um degrau, aplicado sobre o intermediário já enquadrado (largura w × altura h). */
function stepFilter(fit: FitMode, [fps, , detail]: readonly [number, number, number], w: number, h: number, prefix = ''): string {
  const S = STICKER_SIZE;
  const steps = [prefix, `fps=${fps}`];
  if (detail < S) {
    const dw = Math.max(2, Math.round(w * detail / S / 2) * 2), dh = Math.max(2, Math.round(h * detail / S / 2) * 2);
    steps.push(`scale=${dw}:${dh}:flags=area`, `scale=${w}:${h}:flags=bicubic`);
  }
  if (fit === 'inteiro') {
    // yuva420p em todos os quadros: as sobras ficam transparentes (e não pretas).
    steps.push('format=rgba', `pad=${S}:${S}:(ow-iw)/2:(oh-ih)/2:color=black@0`, 'format=yuva420p');
  } else steps.push('format=yuv420p');
  return steps.filter(Boolean).join(',');
}

async function encodeWebp(source: string, output: string, filter: string, quality: number, timeoutMs = 120_000): Promise<number> {
  await ffmpeg(['-loglevel', 'error', '-i', source, '-an', '-vf', filter,
    '-c:v', 'libwebp_anim', '-lossless', '0', '-quality', String(quality), '-compression_level', '4',
    '-loop', '0', '-f', 'webp', output], timeoutMs);
  return (await stat(output)).size;
}

/** Filtro de cada efeito de áudio. Os de tom mantêm a duração original. */
const EFFECT_FILTERS: Record<AudioEffect, string> = {
  estourado: 'bass=g=16,volume=9dB,acompressor=threshold=0.05:ratio=12:attack=5:release=50:makeup=2,alimiter=limit=0.95',
  esquilo: 'aresample=48000,asetrate=48000*1.6,aresample=48000,atempo=0.625',
  grave: 'aresample=48000,asetrate=48000*0.75,aresample=48000,atempo=1.333333',
  eco: 'aecho=0.8:0.88:300|600:0.4|0.25',
};

/** `atempo` só aceita 0,5–2 por etapa nas versões mais antigas do FFmpeg, então encadeia. */
function tempoFilters(speed: number): string[] {
  const out: string[] = [];
  let rest = speed;
  while (rest > 2) { out.push('atempo=2'); rest /= 2; }
  while (rest < 0.5) { out.push('atempo=0.5'); rest /= 0.5; }
  if (Math.abs(rest - 1) > 0.001) out.push(`atempo=${rest.toFixed(4)}`);
  return out;
}

type AudioPlan = { start: number; sourceSeconds: number; seconds: number; speed: number; reverse: boolean; effects: AudioEffect[] };

/**
 * Extrai o áudio do trecho usado: Ogg/Opus mono 48 kHz (o formato das mensagens de voz, que
 * toca em todos os aparelhos), com um fade curto nas pontas para não estalar quando repete.
 * Acompanha a velocidade, o reverso e os efeitos pedidos para ficar sincronizado com a imagem.
 */
async function extractAudio(source: string, plan: AudioPlan, output: string): Promise<{ audio: Buffer; silent: boolean }> {
  const fadeOut = Math.max(0, plan.seconds - 0.12).toFixed(3);
  const filters = [
    ...(plan.reverse ? ['areverse'] : []),
    ...plan.effects.map(effect => EFFECT_FILTERS[effect]),
    ...tempoFilters(plan.speed),
    `afade=t=in:d=0.02`, `afade=t=out:st=${fadeOut}:d=0.12`, 'volumedetect',
  ];
  const { stderr } = await ffmpeg(['-loglevel', 'info', '-ss', plan.start.toFixed(3), '-t', plan.sourceSeconds.toFixed(3), '-i', source,
    '-map', '0:a:0', '-vn', '-sn', '-dn', '-ac', '1', '-ar', '48000', '-t', plan.seconds.toFixed(3),
    '-af', filters.join(','),
    '-c:a', 'libopus', '-b:a', '64k', '-application', 'audio', '-map_metadata', '-1', '-f', 'ogg', output], 60_000);
  const audio = await readFile(output);
  if (!audio.length) throw new ConversionError('O áudio saiu vazio.');
  if (audio.length > MAX_AUDIO_BYTES) throw new ConversionError('O áudio ficou grande demais.');
  const raw = /max_volume:\s*(-?[\d.]+|-inf) dB/.exec(stderr)?.[1];
  const maxVolume = raw === '-inf' ? -Infinity : Number(raw);
  return { audio, silent: raw !== undefined && maxVolume <= SILENCE_DB };
}

/**
 * Foto + áudio → vídeo curto (mp4) com a foto parada e o áudio, para seguir o mesmo caminho da figurinha com som.
 * A foto "pisca" de leve a cada meio segundo: sem isso o codificador de WebP junta os quadros iguais
 * e a figurinha deixaria de ser uma animação.
 */
export async function createStillVideo(image: Buffer, audio: Buffer): Promise<Buffer> {
  checkInput(image);
  if (!audio.length) throw new ConversionError('O áudio veio vazio.');
  return withTempDir(async dir => {
    const imagePath = join(dir, 'imagem'), audioPath = join(dir, 'audio'), output = join(dir, 'saida.mp4');
    await writeFile(imagePath, image);
    await writeFile(audioPath, audio);
    if (!(await probe(imagePath)).hasVideo) throw new ConversionError('Não encontrei uma imagem nesse arquivo.');
    const audioInfo = await probe(audioPath);
    if (!audioInfo.hasAudio) throw new ConversionError('Não encontrei áudio nesse arquivo.');
    const seconds = Math.min(MAX_SECONDS, audioInfo.durationSec ?? MAX_SECONDS);
    if (seconds < 0.2) throw new ConversionError('O áudio é curto demais (mínimo 0,2 s).');
    const filter = `scale=1024:1024:force_original_aspect_ratio=decrease:force_divisible_by=2,eq=brightness='0.04*lt(mod(t,1),0.5)':eval=frame,format=yuv420p`;
    await ffmpeg(['-loglevel', 'error', '-loop', '1', '-framerate', '10', '-i', imagePath, '-i', audioPath,
      '-t', seconds.toFixed(3), '-map', '0:v:0', '-map', '1:a:0', '-vf', filter,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'stillimage', '-c:a', 'aac', '-b:a', '96k', '-shortest', output], 60_000)
      .catch((error: unknown) => {
        throw error instanceof ToolError && !/não foi encontrado/.test(error.message)
          ? new ConversionError('Não consegui juntar a foto com o áudio.') : error;
      });
    return readFile(output);
  });
}

/** Foto → figurinha estática (WebP 512×512, até 100 KB). */
export async function createStaticSticker(input: Buffer, fit: FitMode = 'cortar', meta?: StickerMetadata): Promise<StickerResult> {
  checkInput(input);
  return withTempDir(async dir => {
    const source = join(dir, 'entrada'), output = join(dir, 'figurinha.webp');
    await writeFile(source, input);
    const info = await probe(source);
    if (!info.hasVideo) throw new ConversionError('Não encontrei uma imagem nesse arquivo.');
    const S = STICKER_SIZE;
    const filter = fit === 'cortar'
      ? `scale=${S}:${S}:force_original_aspect_ratio=increase:flags=lanczos,crop=${S}:${S},setsar=1`
      : fit === 'esticar'
      ? `scale=${S}:${S}:flags=lanczos,setsar=1`
      : `scale=${S}:${S}:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba,pad=${S}:${S}:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1`;
    for (const quality of [80, 65, 50, 35, 20]) {
      await ffmpeg(['-loglevel', 'error', '-i', source, '-frames:v', '1', '-vf', filter,
        '-c:v', 'libwebp', '-quality', String(quality), '-compression_level', '6', '-f', 'webp', output], 30_000);
      const sticker = withMetadata(await readFile(output), meta);
      if (sticker.length <= MAX_STATIC_BYTES) {
        inspectWebp(sticker);
        return { sticker, animated: false, durationMs: 0, trimmed: false, hasAudio: false };
      }
    }
    throw new ConversionError('Não consegui deixar a figurinha abaixo de 100 KB.');
  });
}

/**
 * Vídeo/GIF → figurinha animada (WebP 512×512, em loop, até 10 s e 500 KB), opcionalmente com o áudio.
 *
 * Para ser rápido mesmo com vídeos pesados:
 * 1. decodifica o vídeo uma única vez para um intermediário 512 px (e, em paralelo, extrai o áudio);
 * 2. estima o tamanho final de cada degrau de qualidade com amostras curtas, codificadas em paralelo;
 * 3. faz a codificação completa direto no melhor degrau que deve caber (e desce um se não couber).
 */
export async function createAnimatedSticker(input: Buffer, options: StickerOptions = {}): Promise<StickerResult> {
  checkInput(input);
  const fit = options.fit ?? 'cortar';
  const limit = MAX_ANIMATED_BYTES - METADATA_RESERVE;
  const timed = async <T>(step: string, work: () => Promise<T>): Promise<T> => {
    const t = performance.now();
    try { return await work(); } finally { options.onStep?.(step, performance.now() - t); }
  };
  return withTempDir(async dir => {
    const source = join(dir, 'entrada'), base = join(dir, 'base.mkv');
    await writeFile(source, input);
    const info = await timed('analisar', () => probe(source));
    if (!info.hasVideo) throw new ConversionError('Não encontrei vídeo nesse arquivo.');

    // Trecho usado: a partir de `start`, até `end` (se pedido), no máximo 10 s *depois* da velocidade
    // (ex.: 2x aproveita até 20 s do original). `seconds` é a duração final da figurinha.
    const edit = options.edit ?? {};
    const speed = Math.min(MAX_SPEED, Math.max(MIN_SPEED, edit.speed ?? 1));
    const reverse = !!edit.reverse;
    const start = Math.max(0, edit.start ?? 0);
    const total = info.durationSec;
    if (total !== undefined && start >= total - 0.1)
      throw new ConversionError(`O início passa do fim do vídeo (ele dura ${total.toFixed(1).replace('.', ',')} s).`);
    if (edit.end !== undefined && edit.end <= start + 0.05)
      throw new ConversionError('O tempo final precisa ser maior que o inicial (ex.: 0:05 0:15).');
    const wanted = (edit.end !== undefined ? Math.min(edit.end, total ?? edit.end) : total ?? MAX_SECONDS * speed) - start;
    const sourceSeconds = Math.min(MAX_SECONDS * speed, wanted);
    const seconds = sourceSeconds / speed;
    if (seconds < 0.2) throw new ConversionError('O trecho é curto demais (mínimo 0,2 s).');

    // Áudio em paralelo com todo o trabalho de imagem. Falha no áudio não derruba a figurinha.
    const audioTask = options.withAudio && info.hasAudio
      ? timed('áudio', () => extractAudio(source, { start, sourceSeconds, seconds, speed, reverse, effects: edit.effects ?? [] },
        join(dir, 'audio.ogg'))).then(
        result => ({ ...result, error: undefined }),
        (error: Error) => ({ audio: undefined, silent: false, error }))
      : undefined;

    // 1. Intermediário: enquadrado em 512, no máximo 15 quadros/s, só os primeiros 10 s.
    const baseFps = Math.min(15, Math.round(info.fps ?? 15)) || 15;
    await timed('decodificar', () => ffmpeg(['-loglevel', 'error', '-ss', start.toFixed(3), '-t', sourceSeconds.toFixed(3), '-i', source,
      '-map', '0:v:0', '-an', '-sn', '-dn', '-vf', framingFilter(fit, baseFps, speed, reverse),
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '10', '-pix_fmt', 'yuv444p', base], 120_000)
      .catch((error: unknown) => {
        throw error instanceof ToolError && !/não foi encontrado/.test(error.message)
          ? new ConversionError('Não consegui ler o vídeo. Ele pode estar corrompido ou num formato não suportado.') : error;
      }));
    const baseInfo = await probe(base);
    const w = baseInfo.width ?? STICKER_SIZE, h = baseInfo.height ?? STICKER_SIZE;

    // 2. Estimativa: amostra de três janelas curtas (começo, meio, fim), ~1,5 s de vídeo.
    //    Busca binária pelo melhor degrau que deve caber: 2–3 amostras em vez de codificar tudo.
    let first = 0;
    if (seconds > 3) {
      const win = 0.5, mid = seconds / 2 - win / 2, end = seconds - win;
      // Entre aspas simples as vírgulas fazem parte da expressão, não separam filtros.
      const select = `select='between(t,0,${win})+between(t,${mid.toFixed(2)},${(mid + win).toFixed(2)})+between(t,${end.toFixed(2)},${seconds.toFixed(2)})',setpts=N/${baseFps}/TB`;
      const fitsEstimate = async (i: number) => {
        const size = await encodeWebp(base, join(dir, `amostra-${i}.webp`), stepFilter(fit, LADDER[i]!, w, h, select), LADDER[i]![1], 60_000);
        return size * seconds / (3 * win) <= limit * 0.85;
      };
      // Duas rodadas de duas amostras em paralelo (7 degraus):
      //   1ª: degraus 1 e 4. Se o 1 cabe, pronto (vídeos leves param aqui).
      //   2ª: degraus 2 e 3 (se o 4 cabe) ou 5 e 6 (se não); o 7 é o último recurso.
      first = await timed('estimar', async () => {
        const check = (steps: number[]) => Promise.all(steps.map(fitsEstimate));
        const [top, middle] = await check([0, 3]);
        if (top) return 0;
        const [a, b] = await check(middle ? [1, 2] : [4, 5]);
        if (middle) return a ? 1 : b ? 2 : 3;
        return a ? 4 : b ? 5 : 6;
      });
    }

    // 3. Codificação final no degrau escolhido; se a estimativa errou, desce um degrau.
    let sticker: Buffer | undefined;
    for (let i = first; i < LADDER.length && !sticker; i++) {
      const output = join(dir, `final-${i}.webp`), step = LADDER[i]!;
      const size = await timed(`codificar (degrau ${i + 1})`, () => encodeWebp(base, output, stepFilter(fit, step, w, h), step[1]));
      if (size <= limit) sticker = withMetadata(await readFile(output), options.meta);
    }
    if (!sticker) throw new ConversionError('Não consegui deixar a animação abaixo de 500 KB. Tente um trecho mais curto.');

    const webp = inspectWebp(sticker);
    if (!webp.animated || (webp.frames < 2 && !options.still)) throw new ConversionError('Esse vídeo é curto ou parado demais para virar animação.');
    if (webp.width !== STICKER_SIZE || webp.height !== STICKER_SIZE) throw new ToolError(`Figurinha saiu com ${webp.width}×${webp.height}.`);

    const audio = await audioTask;
    return {
      sticker, animated: true, durationMs: webp.durationMs,
      trimmed: wanted > sourceSeconds + 0.05, hasAudio: info.hasAudio,
      audio: audio?.audio, audioSilent: audio?.silent, audioError: audio?.error,
    };
  });
}