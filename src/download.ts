import { execFile } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { constants, setPriority } from 'node:os';
import { dirname, join } from 'node:path';
import { ConversionError, ToolError, withTempDir } from './ffmpeg.js';

/** Caminho do yt-dlp. Se ele já está no PATH, não precisa definir nada. */
const YTDLP = process.env.YTDLP_PATH || 'yt-dlp';

/** Limites pensados para não pesar no PC nem estourar o WhatsApp (todos ajustáveis no .env). */
export const DOWNLOAD_MAX_MINUTES = Number(process.env.DOWNLOAD_MAX_MINUTES || 10);
const MAX_MB = Number(process.env.DOWNLOAD_MAX_MB || 50);
/** Altura máxima do vídeo: 480p baixa rápido, ocupa pouco disco e ainda fica boa no celular. */
const MAX_HEIGHT = Number(process.env.DOWNLOAD_MAX_HEIGHT || 480);
/** Precisa ficar abaixo do limite de cada pedido na fila (5 min), deixando folga para enviar o arquivo. */
const TIMEOUT_MS = 180_000;

export type DownloadKind = 'video' | 'audio';
export type Download = { file: Buffer; title: string; kind: DownloadKind };

function run(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(YTDLP, args, { timeout: TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: 10 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout);
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
          return reject(new ToolError('O yt-dlp não foi encontrado. Instale-o ou defina YTDLP_PATH no .env.'));
        reject(Object.assign(error, { stderr }));
      });
    // Prioridade baixa: o download não deixa o resto do PC lento (o FFmpeg que ele abre herda isso).
    try { if (child.pid) setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* sem permissão: segue normal */ }
  });
}

/** Traduz a mensagem de erro do yt-dlp para algo que a pessoa entenda. */
function explain(stderr: string, killed: boolean): string {
  if (killed) return 'o download demorou demais.';
  if (/Unsupported URL/i.test(stderr)) return 'esse link não é de um site que eu consiga baixar.';
  if (/Private video|Sign in|log ?in|members-only|confirm your age|age-restricted/i.test(stderr))
    return 'o vídeo é privado, restrito por idade ou exige login.';
  if (/unavailable|removed|not available|does not exist|404/i.test(stderr)) return 'o vídeo não está disponível.';
  return 'o site recusou o download ou o link está inválido.';
}

export async function downloadFromLink(url: string, kind: DownloadKind): Promise<Download> {
  return withTempDir(async dir => {
    const args = [
      '--no-playlist', '-q', '--no-warnings',
      '--print', '%(title)s', '--no-simulate',
      '--retries', '2', '--fragment-retries', '2', '--socket-timeout', '20',
      '--max-filesize', `${MAX_MB}M`,
      // Ignora transmissões ao vivo e vídeos acima do limite de duração (duração desconhecida passa).
      '--match-filter', `!is_live & duration?<=${DOWNLOAD_MAX_MINUTES * 60}`,
      '-o', join(dir, 'baixado.%(ext)s'),
    ];
    if (process.env.FFMPEG_PATH) args.push('--ffmpeg-location', dirname(process.env.FFMPEG_PATH));
    if (kind === 'audio') {
      args.push('-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '5');
    } else {
      // Prefere H.264 + AAC (toca em qualquer celular e não precisa recodificar); cai para o que existir.
      const h = MAX_HEIGHT;
      args.push('-f', `bv*[height<=${h}][vcodec^=avc1]+ba[acodec^=mp4a]/b[height<=${h}][ext=mp4]/bv*[height<=${h}]+ba/b[height<=${h}]/b`,
        '--merge-output-format', 'mp4');
    }
    args.push('--', url);

    let stdout: string;
    try {
      stdout = await run(args);
    } catch (error) {
      if (error instanceof ToolError) throw error;
      const failure = error as { killed?: boolean; stderr?: string };
      throw new ConversionError(explain(failure.stderr ?? '', !!failure.killed));
    }

    const name = (await readdir(dir)).find(file => file.startsWith('baixado.') && !/\.(part|ytdl|json)$/.test(file));
    if (!name) throw new ConversionError(`o link passa dos limites (${DOWNLOAD_MAX_MINUTES} minutos, ${MAX_MB} MB, sem transmissão ao vivo) ou não pôde ser baixado.`);
    const path = join(dir, name);
    if ((await stat(path)).size > MAX_MB * 1024 * 1024) throw new ConversionError(`o arquivo passa de ${MAX_MB} MB.`);

    const title = stdout.split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? 'download';
    return { file: await readFile(path), title: title.replace(/[\\/:*?"<>|]/g, ' ').slice(0, 100), kind };
  });
}
