/**
 * Caminho inverso: figurinha → imagem, figurinha animada → vídeo, vídeo/áudio → MP3.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { ConversionError, ffmpeg, probe, ToolError, withTempDir } from './ffmpeg.js';
import { extractAnimationFrames, inspectWebp } from './webp.js';
import { MAX_INPUT_BYTES } from './convert.js';

function checkInput(input: Buffer): void {
  if (!input.length) throw new ConversionError('O arquivo veio vazio.');
  if (input.length > MAX_INPUT_BYTES) throw new ConversionError('O arquivo passa de 16 MB.');
}

/** Figurinha (estática ou animada, neste caso o primeiro quadro) → PNG, mantendo a transparência. */
export async function stickerToImage(input: Buffer): Promise<Buffer> {
  checkInput(input);
  try {
    const image = await loadImage(input);
    const canvas = createCanvas(image.width, image.height);
    canvas.getContext('2d').drawImage(image, 0, 0);
    return canvas.toBuffer('image/png');
  } catch {
    throw new ConversionError('Não consegui abrir essa figurinha.');
  }
}

/** Limites do vídeo gerado a partir da figurinha animada. */
const MAX_VIDEO_FRAMES = 400;
const MAX_VIDEO_SECONDS = 30;

/**
 * Figurinha animada → vídeo MP4 (para mandar como GIF).
 * Remonta cada quadro do WebP na mão (posição, mistura e descarte) em vez de depender de o FFmpeg
 * instalado saber ler WebP animado. As partes transparentes ficam pretas, pois o MP4 não tem transparência.
 */
export async function stickerToVideo(input: Buffer): Promise<Buffer> {
  checkInput(input);
  let info;
  try { info = inspectWebp(input); } catch { throw new ConversionError('Isso não é uma figurinha válida.'); }
  if (!info.animated || info.frames < 2) throw new ConversionError('Essa figurinha não é animada. Use *!toimg* para virar imagem.');
  const frames = extractAnimationFrames(input);
  if (frames.length > MAX_VIDEO_FRAMES || info.durationMs > MAX_VIDEO_SECONDS * 1000)
    throw new ConversionError('Essa figurinha é longa demais para converter.');

  return withTempDir(async dir => {
    const { width, height } = info;
    const canvas = createCanvas(width, height), ctx = canvas.getContext('2d');
    const flat = createCanvas(width, height), flatCtx = flat.getContext('2d');
    let previous: { x: number; y: number; width: number; height: number } | undefined;
    const list: string[] = [];

    for (const [index, frame] of frames.entries()) {
      if (previous) ctx.clearRect(previous.x, previous.y, previous.width, previous.height);
      let image;
      try { image = await loadImage(frame.webp); } catch { throw new ConversionError('Não consegui ler os quadros dessa figurinha.'); }
      if (!frame.blend) ctx.clearRect(frame.x, frame.y, frame.width, frame.height);
      ctx.drawImage(image, frame.x, frame.y);
      previous = frame.dispose ? frame : undefined;

      flatCtx.fillStyle = '#000';
      flatCtx.fillRect(0, 0, width, height);
      flatCtx.drawImage(canvas, 0, 0);
      const name = `q${String(index).padStart(4, '0')}.png`;
      await writeFile(join(dir, name), flat.toBuffer('image/png'));
      list.push(`file '${name}'`, `duration ${(Math.max(frame.durationMs, 20) / 1000).toFixed(3)}`);
    }
    list.push(`file 'q${String(frames.length - 1).padStart(4, '0')}.png'`); // o concat ignora a duração do último arquivo
    await writeFile(join(dir, 'lista.txt'), list.join('\n'));

    const output = join(dir, 'saida.mp4');
    await ffmpeg(['-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'lista.txt'),
      '-vf', 'fps=25,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-movflags', '+faststart', '-an', output], 120_000)
      .catch((error: unknown) => {
        throw error instanceof ToolError && !/não foi encontrado/.test(error.message)
          ? new ConversionError('Não consegui montar o vídeo.') : error;
      });
    return readFile(output);
  });
}

/** Vídeo ou áudio (inclusive mensagem de voz) → MP3. */
export async function mediaToMp3(input: Buffer): Promise<Buffer> {
  checkInput(input);
  return withTempDir(async dir => {
    const source = join(dir, 'entrada'), output = join(dir, 'audio.mp3');
    await writeFile(source, input);
    const info = await probe(source);
    if (!info.hasAudio) throw new ConversionError('Esse arquivo não tem áudio.');
    await ffmpeg(['-loglevel', 'error', '-i', source, '-map', '0:a:0', '-vn', '-sn', '-dn',
      '-c:a', 'libmp3lame', '-b:a', '128k', '-map_metadata', '-1', output], 120_000)
      .catch((error: unknown) => {
        if (error instanceof ToolError && /Unknown encoder|libmp3lame/i.test(error.message))
          throw new ConversionError('O FFmpeg do bot não tem o encoder de MP3 (libmp3lame).');
        throw error instanceof ToolError && !/não foi encontrado/.test(error.message)
          ? new ConversionError('Não consegui extrair o áudio.') : error;
      });
    const mp3 = await readFile(output);
    if (!mp3.length) throw new ConversionError('O áudio saiu vazio.');
    return mp3;
  });
}
