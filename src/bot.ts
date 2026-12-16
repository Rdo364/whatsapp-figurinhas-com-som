import { mkdir } from 'node:fs/promises';
import makeWASocket, {
  DisconnectReason, downloadMediaMessage, jidDecode, normalizeMessageContent, useMultiFileAuthState,
  type WAMessage, type WASocket,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import {
  findAudioSource, findMedia, findOwnImage, findQuote, findQuotedAudio, findQuotedSticker, findReplyAuthor, findUrl, HELP_TEXT, messageText, OFFICIAL_HELP_TEXT,
  parseCommand, parseEdit, parseFakeQuote, parseFit, parseQuoteArgs,
  type Command, type FileSource, type QuoteSource,
} from './commands.js';
import { DOWNLOAD_MAX_MINUTES, downloadFromLink } from './download.js';
import { createAnimatedSticker, createStaticSticker, createStillVideo, MAX_INPUT_BYTES, type FitMode, type StickerResult } from './convert.js';
import { checkTools, ConversionError, ToolError } from './ffmpeg.js';
import { createQuoteImage } from './quote.js';
import { JobQueue, TimeoutError } from './queue.js';
import { markConnected, setQr, startQrPage } from './qr-page.js';
import { sendSoundSticker } from './sound-sticker.js';
import { countRequest, printBanner, startTerminalMenu } from './terminal.js';
import { mediaToMp3, stickerToImage, stickerToVideo } from './tools.js';

// ---------------------------------------------------------------- configuração (.env)
const AUTH_DIR = process.env.AUTH_DIR || './sessao';
const QR_PORT = Number(process.env.QR_PORT || 3999);
/** Números (DDI+DDD+número, só dígitos) que podem usar o bot. Vazio = qualquer pessoa. */
const ALLOWED = new Set((process.env.ALLOWED_NUMBERS ?? '').split(/[,;\s]+/).map(n => n.replace(/\D/g, '')).filter(Boolean));
/** Nome mostrado ao tocar na figurinha (metadados EXIF). */
const STICKER_META = { packName: process.env.STICKER_PACK_NAME ?? 'Criada por Dexter', publisher: process.env.STICKER_PUBLISHER ?? '' };
/** DEBUG=true registra a chegada de cada mensagem e o tempo das etapas (sem conteúdo nem números). */
const DEBUG = process.env.DEBUG === 'true';
const MAX_PENDING = Number(process.env.MAX_PENDING || 5);
const MAX_AGE_SECONDS = 5 * 60;

const logger = pino({ level: process.env.LOG_LEVEL || 'silent' });
let socket: WASocket;
let reconnectAttempt = 0;
let reconnectTimer: NodeJS.Timeout | undefined;
let stopping = false;
let connected = false;

const log = (...parts: unknown[]) => console.log(`[${new Date().toLocaleTimeString('pt-BR')}]`, ...parts);
const logError = (...parts: unknown[]) => console.error(`[${new Date().toLocaleTimeString('pt-BR')}]`, ...parts);

const queue = new JobQueue(MAX_PENDING, 5 * 60_000, error => logError('Pedido interrompido:', error));

/** Nomes de perfil vistos nas mensagens recebidas (jid → nome), usados no !quote. */
const names = new Map<string, string>();
function rememberName(message: WAMessage): void {
  if (message.key.fromMe || !message.pushName) return;
  for (const jid of [message.key.participant, message.key.participantAlt, message.key.remoteJid, message.key.remoteJidAlt]) {
    if (jid && !jid.endsWith('@g.us')) names.set(jid, message.pushName);
  }
  if (names.size > 5000) names.delete(names.keys().next().value!);
}

/** Últimas mensagens de texto de cada chat (só desde que o bot ligou), para o `!q 3` juntar mensagens seguidas. */
type Recent = { id: string; authors: string[]; text: string };
const recent = new Map<string, Recent[]>();
function rememberText(message: WAMessage): void {
  const chat = message.key.remoteJid, id = message.key.id;
  if (!chat || !id) return;
  const text = messageText(normalizeMessageContent(message.message));
  if (!text || text.startsWith('!')) return; // comandos do bot não entram no quote
  const jids = message.key.fromMe ? [socket?.user?.id] : [message.key.participant, message.key.participantAlt, chat];
  const authors = jids.map(jid => (jid ? jidDecode(jid)?.user : undefined)).filter((user): user is string => !!user);
  if (!authors.length) return;
  const list = recent.get(chat) ?? [];
  if (list.some(item => item.id === id)) return;
  list.push({ id, authors, text });
  if (list.length > 60) list.shift();
  recent.delete(chat);
  recent.set(chat, list);
  if (recent.size > 300) recent.delete(recent.keys().next().value!);
}

/** A mensagem respondida e as anteriores seguidas da mesma pessoa, até `count`, juntas em ordem. */
function recentRun(chat: string, id: string | undefined, count: number): string[] {
  const list = recent.get(chat);
  const end = id ? list?.findIndex(item => item.id === id) ?? -1 : -1;
  if (!list || end < 0) return [];
  const texts: string[] = [];
  for (let i = end; i >= 0 && texts.length < count; i--) {
    if (!list[i]!.authors.some(author => list[end]!.authors.includes(author))) break;
    texts.unshift(list[i]!.text);
  }
  return texts;
}

// ---------------------------------------------------------------- utilidades

const handled = new Set<string>();
function firstTime(message: WAMessage): boolean {
  const id = `${message.key.remoteJid}|${message.key.id}`;
  if (handled.has(id)) return false;
  handled.add(id);
  if (handled.size > 2000) handled.delete(handled.values().next().value!);
  return true;
}

/** Telefone de quem mandou a mensagem, resolvendo o formato @lid quando preciso. */
async function senderPhone(message: WAMessage): Promise<string | undefined> {
  const key = message.key;
  const group = key.remoteJid?.endsWith('@g.us');
  const candidates = group ? [key.participantAlt, key.participant] : [key.remoteJidAlt, key.remoteJid];
  for (const jid of candidates) if (jid?.endsWith('@s.whatsapp.net')) return jidDecode(jid)?.user;
  const lid = candidates.find(jid => jid?.endsWith('@lid'));
  if (lid) {
    const pn = await socket.signalRepository.lidMapping.getPNForLID(lid).catch(() => null);
    if (pn) return jidDecode(pn)?.user;
  }
  return undefined;
}

async function allowed(message: WAMessage): Promise<boolean> {
  if (message.key.fromMe || !ALLOWED.size) return true;
  const phone = await senderPhone(message);
  return !!phone && ALLOWED.has(phone);
}

async function reply(message: WAMessage, text: string): Promise<void> {
  await socket.sendMessage(message.key.remoteJid!, { text }, { quoted: message }).catch(error => logError('Não consegui responder:', error));
}

async function react(message: WAMessage, emoji: string): Promise<void> {
  await socket.sendMessage(message.key.remoteJid!, { react: { text: emoji, key: message.key } }).catch(() => {});
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Tenta de novo uma vez (rede instável, upload que caiu). Erros de conversão não são repetidos. */
async function retryOnce<T>(work: () => Promise<T>, label: string): Promise<T> {
  try { return await work(); }
  catch (error) {
    if (error instanceof ConversionError) throw error;
    logError(`${label} falhou, tentando de novo:`, error instanceof Error ? error.message : error);
    await wait(1500);
    return work();
  }
}

class DownloadError extends Error {}

async function download(source: WAMessage): Promise<Buffer> {
  try {
    const buffer = await retryOnce(() => downloadMediaMessage(source, 'buffer',
      { options: { signal: AbortSignal.timeout(60_000) } }, { logger, reuploadRequest: socket.updateMediaMessage }), 'Download');
    if (buffer.length > MAX_INPUT_BYTES) throw new ConversionError('O arquivo passa de 16 MB.');
    return buffer;
  } catch (error) {
    if (error instanceof ConversionError) throw error;
    throw new DownloadError(error instanceof Error ? error.message : String(error));
  }
}

/** Texto amigável para cada tipo de falha. */
function friendlyError(error: unknown, kind: 'sticker' | 'convert' = 'sticker'): string {
  if (error instanceof ConversionError) return kind === 'convert' ? `Não consegui converter: ${error.message}` : `Não consegui criar a figurinha: ${error.message}`;
  if (error instanceof DownloadError) return 'Não consegui baixar o arquivo do WhatsApp (ele pode ter expirado). Reenvie o arquivo e tente de novo.';
  if (error instanceof TimeoutError) return 'Demorou demais para processar. Tente um vídeo mais curto ou mais leve.';
  if (error instanceof ToolError && /não foi encontrado/.test(error.message)) return 'O bot está sem o FFmpeg instalado. Avise quem cuida dele.';
  return kind === 'convert' ? 'Algo deu errado na conversão. Tente de novo ou com outro arquivo.' : 'Algo deu errado ao criar a figurinha. Tente de novo ou com outro arquivo.';
}

// ---------------------------------------------------------------- pedidos

async function sendPlainSticker(message: WAMessage, result: StickerResult): Promise<void> {
  await retryOnce(() => socket.sendMessage(message.key.remoteJid!,
    { sticker: result.sticker, isAnimated: result.animated, width: 512, height: 512 }, { quoted: message }), 'Envio da figurinha');
}

/** Tenta a figurinha com som; devolve um aviso se precisou cair para a versão sem som. */
async function trySoundSticker(message: WAMessage, gif: boolean, result: StickerResult): Promise<{ sent: boolean; notice?: string }> {
  if (!result.hasAudio) return { sent: false, notice: gif ? 'GIF não tem som, então mandei sem som.' : 'Esse vídeo não tem áudio, então mandei sem som.' };
  if (result.audioSilent) return { sent: false, notice: 'O áudio desse vídeo está mudo, então mandei sem som.' };
  if (!result.audio) {
    logError('Falha ao extrair o áudio:', result.audioError);
    return { sent: false, notice: 'Não consegui extrair o áudio desse vídeo, então mandei sem som.' };
  }
  try {
    await retryOnce(() => sendSoundSticker(socket, message.key.remoteJid!,
      { sticker: result.sticker, audio: result.audio!, durationMs: result.durationMs, quoted: message }), 'Envio com som');
    return { sent: true };
  } catch (error) {
    logError('Falha no envio com som:', error);
    return { sent: false, notice: 'O WhatsApp recusou a versão com som, então mandei sem som.' };
  }
}

/** Foto de perfil de quem escreveu a mensagem (vazio se a pessoa não tem foto ou a deixou privada). */
async function fetchAvatar(jid: string): Promise<Buffer | undefined> {
  try {
    const url = await socket.profilePictureUrl(jid, 'image');
    if (!url) return undefined;
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    return response.ok ? Buffer.from(await response.arrayBuffer()) : undefined;
  } catch {
    return undefined;
  }
}

/** Manda o quote pronto: como imagem ou como figurinha (esticada ou inteira). */
async function sendQuote(message: WAMessage, image: Buffer, sticker: boolean, fit: FitMode): Promise<void> {
  if (sticker) {
    const result = await createStaticSticker(image, fit, STICKER_META);
    await sendPlainSticker(message, result);
  } else {
    await retryOnce(() => socket.sendMessage(message.key.remoteJid!, { image, mimetype: 'image/png' }, { quoted: message }), 'Envio do quote');
  }
}

/** Baixa a foto da mensagem citada; se falhar, o quote sai sem a miniatura. */
async function quotePhoto(quote: QuoteSource): Promise<Buffer | undefined> {
  if (!quote.image || quote.image.fileLength > MAX_INPUT_BYTES) return undefined;
  return download(quote.image.message).catch(error => { logError('Foto do quote indisponível:', error instanceof Error ? error.message : error); return undefined; });
}

async function handleQuote(message: WAMessage, text: string): Promise<void> {
  const quote = findQuote(message);
  if (!quote) {
    await reply(message, 'Responda a uma mensagem com *!quote* para eu transformar em imagem.\nOpções: *!qs* (figurinha), *!q Nome* (nome livre), *!q 3* (junta 3 mensagens) ou *!qf Nome | Mensagem* (quote falso).');
    return;
  }
  const { sticker, fit, name: customName, count } = parseQuoteArgs(text);
  const started = performance.now();
  await react(message, '⏳');
  try {
    const jid = quote.author ?? message.key.remoteJid!;
    const mine = jidDecode(jid)?.user === jidDecode(socket.user?.id ?? '')?.user;
    // Prioridade: nome digitado no comando > nome de perfil visto > nome do bot > Anônimo.
    const name = customName ?? names.get(jid) ?? (mine ? socket.user?.name : undefined) ?? 'Anônimo';

    let body = quote.text;
    let notice: string | undefined;
    if (count > 1) {
      const run = recentRun(message.key.remoteJid!, quote.id, count);
      if (run.length > 1) body = run.join('\n');
      if (run.length < count) notice = run.length > 1
        ? `Só achei ${run.length} mensagens seguidas dessa pessoa (o bot só enxerga o que chegou depois que ligou).`
        : 'Não achei outras mensagens seguidas dessa pessoa (o bot só enxerga o que chegou depois que ligou), então usei só essa.';
    }
    const [avatar, photo] = await Promise.all([fetchAvatar(jid), quotePhoto(quote)]);
    const image = await createQuoteImage({ text: body, name, avatar, photo });
    await sendQuote(message, image, sticker, fit);
    await react(message, '✅');
    if (notice) await reply(message, notice);
    log(`!quote ${sticker ? `figurinha ${fit}` : 'imagem'} ok em ${((performance.now() - started) / 1000).toFixed(1)} s${avatar ? '' : ' (sem foto)'}` +
      `${photo ? ' (com foto)' : ''}${customName ? ' (nome livre)' : ''}${count > 1 ? ` (x${count})` : ''}`);
  } catch (error) {
    logError(`!quote falhou em ${((performance.now() - started) / 1000).toFixed(1)} s:`, error);
    await react(message, '❌');
    await reply(message, 'Não consegui criar o quote. Tente de novo com outra mensagem.');
  }
}

/** `!qf Nome | Mensagem`: quote sem precisar responder a nada (se responder a alguém, usa a foto dessa pessoa). */
async function handleFakeQuote(message: WAMessage, text: string): Promise<void> {
  const fake = parseFakeQuote(text);
  if (!fake) {
    await reply(message, 'Use assim: *!qf Nome | Mensagem* (imagem) ou *!qfs Nome | Mensagem* (figurinha).\nExemplo: !qf Maria Souza | Hoje eu não vou trabalhar\nSe responder a alguém, o quote usa a foto dessa pessoa.');
    return;
  }
  const started = performance.now();
  await react(message, '⏳');
  try {
    const author = findReplyAuthor(message);
    const avatar = author ? await fetchAvatar(author) : undefined;
    const image = await createQuoteImage({ text: fake.body, name: fake.name, avatar });
    await sendQuote(message, image, fake.sticker, fake.fit);
    await react(message, '✅');
    log(`!qf ${fake.sticker ? `figurinha ${fake.fit}` : 'imagem'} ok em ${((performance.now() - started) / 1000).toFixed(1)} s${avatar ? ' (com foto)' : ''}`);
  } catch (error) {
    logError(`!qf falhou em ${((performance.now() - started) / 1000).toFixed(1)} s:`, error);
    await react(message, '❌');
    await reply(message, 'Não consegui criar o quote. Tente de novo.');
  }
}

/** `!toimg`, `!tovid`, `!toaudio`: o caminho de volta. */
async function handleConvert(command: 'toimg' | 'tovid' | 'toaudio', message: WAMessage, text: string): Promise<void> {
  const typed = text.split(/\s+/, 1)[0]?.toLowerCase() || `!${command}`;
  const source: FileSource | undefined = command === 'toaudio' ? findAudioSource(message) : findQuotedSticker(message);
  if (!source) {
    await reply(message, command === 'toaudio'
      ? `Responda a um vídeo ou áudio com *${typed}* para eu extrair o MP3.`
      : `Responda a uma figurinha${command === 'tovid' ? ' animada' : ''} com *${typed}*.\n(Figurinhas com som ainda não funcionam nesse comando.)`);
    return;
  }
  if (source.fileLength > MAX_INPUT_BYTES) { await reply(message, 'Esse arquivo passa de 16 MB.'); return; }
  const started = performance.now();
  await react(message, '⏳');
  try {
    const input = await download(source.message);
    const jid = message.key.remoteJid!;
    if (command === 'toimg') {
      const image = await stickerToImage(input);
      await retryOnce(() => socket.sendMessage(jid, { image, mimetype: 'image/png' }, { quoted: message }), 'Envio da imagem');
    } else if (command === 'tovid') {
      const video = await stickerToVideo(input);
      await retryOnce(() => socket.sendMessage(jid, { video, mimetype: 'video/mp4', gifPlayback: true }, { quoted: message }), 'Envio do vídeo');
    } else {
      const audio = await mediaToMp3(input);
      await retryOnce(() => socket.sendMessage(jid, { audio, mimetype: 'audio/mpeg' }, { quoted: message }), 'Envio do MP3');
    }
    await react(message, '✅');
    log(`!${command} ok em ${((performance.now() - started) / 1000).toFixed(1)} s`);
  } catch (error) {
    logError(`!${command} falhou em ${((performance.now() - started) / 1000).toFixed(1)} s:`, error);
    await react(message, '❌');
    await reply(message, friendlyError(error, 'convert'));
  }
}

/** Envia a figurinha animada (com som, se pedido e possível) e avisa o que mudou. Devolve se saiu com som. */
async function deliverAnimated(message: WAMessage, result: StickerResult, wantSound: boolean, gif: boolean): Promise<boolean> {
  const notices: string[] = [];
  if (result.trimmed) notices.push('A figurinha tem no máximo 10 segundos, então usei só o começo do trecho.');
  let withSound = false;
  if (wantSound) {
    const sound = await trySoundSticker(message, gif, result);
    withSound = sound.sent;
    if (sound.notice) notices.push(sound.notice);
  }
  if (!withSound) await sendPlainSticker(message, result);
  await react(message, withSound ? '🔊' : '✅');
  if (notices.length) await reply(message, notices.join('\n'));
  return withSound;
}

/** Foto (na própria mensagem) + áudio (respondido) → figurinha que toca o áudio. */
async function handlePhotoAudio(message: WAMessage, text: string, photo: FileSource, audio: FileSource): Promise<void> {
  if (photo.fileLength > MAX_INPUT_BYTES || audio.fileLength > MAX_INPUT_BYTES) { await reply(message, 'Esse arquivo passa de 16 MB.'); return; }
  const started = performance.now();
  await react(message, '⏳');
  try {
    const [image, sound] = await Promise.all([download(photo.message), download(audio.message)]);
    const video = await createStillVideo(image, sound);
    const fit = parseFit(text);
    const result = await createAnimatedSticker(video, { fit, meta: STICKER_META, withAudio: true, still: true, edit: parseEdit(text) });
    const withSound = await deliverAnimated(message, result, true, false);
    log(`!som foto+áudio [${fit}] ${withSound ? 'com som' : 'sem som'} ok em ${((performance.now() - started) / 1000).toFixed(1)} s (${Math.round(result.sticker.length / 1024)} KB)`);
  } catch (error) {
    logError(`!som foto+áudio falhou em ${((performance.now() - started) / 1000).toFixed(1)} s:`, error);
    await react(message, '❌');
    await reply(message, friendlyError(error));
  }
}

/** Vídeos acima disso vão como documento (o WhatsApp recusa vídeos muito grandes). */
const VIDEO_AS_DOCUMENT_ABOVE = 30 * 1024 * 1024;

/** `!video link` e `!audio link`: baixa pelo yt-dlp (até 10 minutos) e manda de volta. */
async function handleDownload(command: 'video' | 'audio', message: WAMessage, text: string): Promise<void> {
  const typed = text.split(/\s+/, 1)[0]?.toLowerCase() || `!${command}`;
  const url = findUrl(text) ?? findUrl(findQuote(message)?.text ?? '');
  if (!url) {
    await reply(message, `Mande o link junto: *${typed} https://...* (ou responda a uma mensagem que tenha o link).\nLimite: ${DOWNLOAD_MAX_MINUTES} minutos.`);
    return;
  }
  const started = performance.now();
  await react(message, '⏳');
  try {
    const result = await downloadFromLink(url, command);
    const jid = message.key.remoteJid!;
    if (command === 'audio') {
      await retryOnce(() => socket.sendMessage(jid, { audio: result.file, mimetype: 'audio/mpeg' }, { quoted: message }), 'Envio do áudio');
      await reply(message, `🎵 ${result.title}`);
    } else if (result.file.length > VIDEO_AS_DOCUMENT_ABOVE) {
      await retryOnce(() => socket.sendMessage(jid,
        { document: result.file, mimetype: 'video/mp4', fileName: `${result.title}.mp4`, caption: result.title }, { quoted: message }), 'Envio do vídeo');
    } else {
      await retryOnce(() => socket.sendMessage(jid,
        { video: result.file, mimetype: 'video/mp4', caption: result.title }, { quoted: message }), 'Envio do vídeo');
    }
    await react(message, '✅');
    log(`!${command} ok em ${((performance.now() - started) / 1000).toFixed(1)} s (${(result.file.length / 1024 / 1024).toFixed(1)} MB)`);
  } catch (error) {
    logError(`!${command} falhou em ${((performance.now() - started) / 1000).toFixed(1)} s:`, error);
    await react(message, '❌');
    await reply(message,
      error instanceof ConversionError ? `Não consegui baixar: ${error.message}`
        : error instanceof ToolError && /não foi encontrado/.test(error.message) ? 'O bot está sem o yt-dlp instalado. Avise quem cuida dele.'
          : error instanceof TimeoutError ? 'Demorou demais para baixar. Tente um vídeo mais curto.'
            : 'Algo deu errado ao baixar. Tente de novo ou com outro link.');
  }
}

async function handle(command: Command, text: string, message: WAMessage): Promise<void> {
  if (command === 'ajuda') { await reply(message, HELP_TEXT); return; }
  if (command === 'oficial') { await reply(message, OFFICIAL_HELP_TEXT); return; }
  if (command === 'video' || command === 'audio') { await handleDownload(command, message, text); return; }
  if (command === 'quote') { await handleQuote(message, text); return; }
  if (command === 'quotefalso') { await handleFakeQuote(message, text); return; }
  if (command === 'toimg' || command === 'tovid' || command === 'toaudio') { await handleConvert(command, message, text); return; }

  // Foto + áudio: a foto vem na própria mensagem (com a legenda !som) e o áudio é o que foi respondido.
  if (command === 'som') {
    const audio = findQuotedAudio(message), photo = findOwnImage(message);
    if (audio && photo) { await handlePhotoAudio(message, text, photo, audio); return; }
    if (audio && !findMedia(message)) {
      await reply(message, 'Para juntar com o áudio, responda ao áudio mandando uma *foto* com a legenda *!som*.');
      return;
    }
  }

  const media = findMedia(message);
  if (!media) {
    // Mostra o comando que a pessoa digitou (ex.: !somesticado), e não só a forma básica.
    const typed = text.split(/\s+/, 1)[0]?.toLowerCase() || `!${command}`;
    await reply(message, command === 'som'
      ? `Mande um vídeo com a legenda *${typed}* ou responda a um vídeo com *${typed}*.\nTambém dá para responder a um áudio mandando uma foto com a legenda *${typed}*.`
      : `Mande uma foto, vídeo ou GIF com a legenda *${typed}* ou responda a um deles com *${typed}*.`);
    return;
  }
  if (media.fileLength > MAX_INPUT_BYTES) { await reply(message, 'Esse arquivo passa de 16 MB. Corte o vídeo ou mande um menor.'); return; }

  const started = performance.now();
  const steps: string[] = [];
  await react(message, '⏳');
  try {
    const input = await download(media.message);
    const fit = parseFit(text);
    if (media.kind === 'image') {
      const result = await createStaticSticker(input, fit, STICKER_META);
      await sendPlainSticker(message, result);
      if (command === 'som') await reply(message, 'Foto não tem som 🙂 Mandei uma figurinha comum.\n(Para uma foto tocar um áudio: responda ao áudio com a foto e a legenda !som.)');
      await react(message, '✅');
      log(`!${command} foto [${fit}] ok em ${((performance.now() - started) / 1000).toFixed(1)} s`);
      return;
    }

    const result = await createAnimatedSticker(input, {
      fit, meta: STICKER_META, withAudio: command === 'som', edit: parseEdit(text),
      onStep: DEBUG ? (step, ms) => steps.push(`${step} ${Math.round(ms)}ms`) : undefined,
    });
    const withSound = await deliverAnimated(message, result, command === 'som', media.gif);
    log(`!${command} [${fit}] ${withSound ? 'com som' : 'sem som'} ok em ${((performance.now() - started) / 1000).toFixed(1)} s` +
      ` (${Math.round(result.sticker.length / 1024)} KB)${steps.length ? ` — ${steps.join(', ')}` : ''}`);
  } catch (error) {
    logError(`!${command} falhou em ${((performance.now() - started) / 1000).toFixed(1)} s:`, error);
    await react(message, '❌');
    await reply(message, friendlyError(error));
  }
}

function logArrival(type: string, message: WAMessage): void {
  const chat = message.key.remoteJid?.split('@')[1] ?? '?';
  const content = normalizeMessageContent(message.message);
  const kinds = content ? Object.keys(content).filter(k => k !== 'messageContextInfo').join(',') : '(sem conteúdo)';
  const age = message.messageTimestamp ? Math.round(Date.now() / 1000 - Number(message.messageTimestamp)) : '?';
  log(`[chegou] upsert=${type} chat=@${chat} deMim=${!!message.key.fromMe} tipo=${kinds}` +
    `${message.messageStubType ? ` stub=${message.messageStubType}` : ''} idade=${age}s comando=${parseCommand(messageText(content)) ?? '-'}`);
}

async function onMessage(message: WAMessage): Promise<void> {
  if (!message.message || message.key.remoteJid === 'status@broadcast') return;
  const sentAt = Number(message.messageTimestamp ?? 0);
  if (sentAt && Date.now() / 1000 - sentAt > MAX_AGE_SECONDS) return; // não processa mensagens antigas ao reconectar
  const text = messageText(normalizeMessageContent(message.message));
  const command = parseCommand(text);
  if (!command || !firstTime(message)) return;
  if (!(await allowed(message))) return;

  const owner = `${message.key.remoteJid}|${message.key.participant ?? ''}|${message.key.fromMe ? 'eu' : ''}`;
  const result = queue.add(owner, async () => { countRequest(command); await handle(command, text, message); });
  if (result.status === 'full') await reply(message, 'Estou com muitos pedidos agora. Tente de novo em um minuto.');
  else if (result.status === 'duplicate') await reply(message, 'Ainda estou fazendo seu pedido anterior. Espere ele chegar e mande de novo.');
  else if (result.position > 1) await reply(message, `Na fila: você é o ${result.position}º. Já já sai!`);
}

// ---------------------------------------------------------------- conexão

async function connect(): Promise<void> {
  await mkdir(AUTH_DIR, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const current = makeWASocket({ auth: state, logger, markOnlineOnConnect: false, syncFullHistory: false });
  socket = current;
  current.ev.on('creds.update', () => { saveCreds().catch(error => logError('Não consegui salvar a sessão:', error)); });
  current.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      setQr(qr);
      startQrPage(QR_PORT);
      console.log('\nEscaneie o QR no WhatsApp: Configurações › Aparelhos conectados › Conectar um aparelho');
      console.log(`(ou abra http://localhost:${QR_PORT} para ver o QR como imagem)\n`);
      qrcode.generate(qr, { small: true });
    }
    if (connection === 'open') {
      reconnectAttempt = 0;
      markConnected();
      connected = true;
      printBanner({ name: socket.user?.name, number: socket.user?.id ? jidDecode(socket.user.id)?.user : undefined, allowed: ALLOWED.size });
    }
    if (connection === 'close') connected = false;
    if (connection === 'close' && !stopping && socket === current) {
      const status = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
      if (status === DisconnectReason.loggedOut) {
        logError(`O celular desconectou o bot. Apague a pasta "${AUTH_DIR}" e rode de novo para gerar outro QR.`);
        process.exit(1);
      }
      if (status === DisconnectReason.connectionReplaced) {
        logError('Outra cópia do bot abriu esta mesma sessão. Feche a outra antes de rodar esta.');
        process.exit(1);
      }
      if (status === DisconnectReason.forbidden) {
        logError('O WhatsApp recusou a conexão (403). O número pode ter sido bloqueado.');
        process.exit(1);
      }
      const delay = status === DisconnectReason.restartRequired ? 500 : Math.min(60_000, 1000 * 2 ** Math.min(reconnectAttempt++, 6));
      log(`Conexão caiu (código ${status ?? '?'}). Tentando de novo em ${(delay / 1000).toFixed(1)} s.`);
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => { connect().catch(error => logError('Falha ao reconectar:', error)); }, delay);
    }
  });
  current.ev.on('messages.upsert', ({ messages, type }) => {
    for (const message of messages) {
      rememberName(message);
      rememberText(message);
      if (DEBUG) logArrival(type, message);
      if (type !== 'notify' && type !== 'append') continue;
      onMessage(message).catch(error => logError('Erro ao ler mensagem:', error));
    }
  });
}

async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  log(`${signal} recebido: terminando o pedido em andamento antes de sair...`);
  clearTimeout(reconnectTimer);
  await Promise.race([queue.idle(), wait(15_000)]);
  socket?.end(undefined);
  process.exit(0);
}

process.on('SIGINT', () => { void shutdown('SIGINT'); });
process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
process.on('unhandledRejection', error => logError('Erro não tratado:', error));

const problems = await checkTools();
if (problems.length) {
  console.error('O bot não pode começar:\n- ' + problems.join('\n- '));
  console.error('Instale um FFmpeg completo (ex.: https://www.gyan.dev/ffmpeg/builds/ no Windows, "apt install ffmpeg" no Linux, "brew install ffmpeg" no macOS).');
  process.exit(1);
}
startTerminalMenu({
  helpText: HELP_TEXT,
  officialHelpText: OFFICIAL_HELP_TEXT,
  status: () => ({
    connected,
    name: socket?.user?.name,
    number: socket?.user?.id ? jidDecode(socket.user.id)?.user : undefined,
    queued: queue.size,
    allowed: ALLOWED.size,
  }),
  config: () => [
    ['Pasta da sessão', AUTH_DIR],
    ['Página do QR', `http://localhost:${QR_PORT}`],
    ['Números liberados', ALLOWED.size ? `${ALLOWED.size}` : 'todos'],
    ['Nome do pacote', STICKER_META.packName || '—'],
    ['Fila (máx. pendentes)', String(MAX_PENDING)],
    ['Download (máx.)', `${DOWNLOAD_MAX_MINUTES} minutos`],
    ['FFmpeg', process.env.FFMPEG_PATH || 'PATH'],
    ['yt-dlp', process.env.YTDLP_PATH || 'PATH'],
    ['Debug', DEBUG ? 'ligado' : 'desligado'],
  ],
  onExit: reason => { void shutdown(reason); },
});
await connect();