import { normalizeMessageContent, type proto, type WAMessage } from '@whiskeysockets/baileys';
import { AUDIO_EFFECTS, type AudioEffect, type EditOptions, type FitMode } from './convert.js';

export type Command = 'som' | 'figurinha' | 'quote' | 'quotefalso' | 'toimg' | 'tovid' | 'toaudio' | 'video' | 'audio' | 'oficial' | 'ajuda';

const ALIASES: Record<string, Command> = {
  '!som': 'som', '!fs': 'som', '!figsom': 'som',
  '!somesticado': 'som', '!somesticada': 'som',
  '!fig': 'figurinha', '!figurinha': 'figurinha', '!f': 'figurinha', '!s': 'figurinha',
  '!figesticada': 'figurinha', '!figesticado': 'figurinha',
  '!quote': 'quote', '!q': 'quote', '!frase': 'quote',
  '!qs': 'quote', '!qse': 'quote', '!quotesticker': 'quote',
  '!qf': 'quotefalso', '!qfs': 'quotefalso',
  '!toimg': 'toimg', '!img': 'toimg',
  '!tovid': 'tovid', '!togif': 'tovid',
  '!toaudio': 'toaudio', '!tomp3': 'toaudio', '!mp3': 'toaudio',
  '!video': 'video', '!vídeo': 'video', '!baixar': 'video',
  '!audio': 'audio', '!áudio': 'audio', '!baixaraudio': 'audio',
  '!oficial': 'oficial', '!menuoficial': 'oficial', '!menu': 'ajuda', '!ajuda': 'ajuda', '!help': 'ajuda', '!comandos': 'ajuda',
};

/** Comandos que já significam "esticar a imagem" (sem precisar de nada depois). */
const ESTICAR_ALIASES = new Set(['!somesticado', '!somesticada', '!figesticada', '!figesticado']);

export const HELP_TEXT = [
  '╭━━━━━━━━━━━━━━━━━━╮',
  '      🔊 *MENU DO BOT* 🔊',
  '╰━━━━━━━━━━━━━━━━━━╯',
  '_Mande o arquivo com o comando na legenda, ou responda a uma mensagem com o comando._',
  '',
  '🎬 *FIGURINHA COM SOM*',
  'Vídeo + legenda do comando:',
  '• *!som* — corta as sobras  _(!fs, !figsom)_',
  '• *!somesticado* — estica, sem cortar  _(!somesticada)_',
  '• *!som inteiro* — imagem toda, sem cortar nem esticar',
  '• *Foto + áudio:* responda a um áudio mandando uma foto com *!som*',
  '',
  '🖼️ *FIGURINHA COMUM (sem som)*',
  'Foto, vídeo ou GIF:',
  '• *!fig* — corta as sobras  _(!f, !s, !figurinha)_',
  '• *!figesticada* — estica, sem cortar  _(!figesticado)_',
  '• *!fig inteiro* — imagem toda, sem cortar nem esticar',
  '',
  '✂️ *EDIÇÃO*',
  'Vale para !som e !fig, e dá para combinar tudo:',
  '• *0:05 0:15* — usa só esse trecho (início e fim)',
  '• *2x* · *0.5x* — velocidade (2x cabe até 20 s de vídeo)',
  '• *reverso* — de trás para frente',
  '• *estourado* · *esquilo* · *grave* · *eco* — efeitos no áudio',
  '_Exemplo: !som 0:30 0:45 2x reverso eco_',
  '',
  '💬 *QUOTE (CITAÇÃO)*',
  'Responda a uma mensagem:',
  '• *!q* — vira imagem  _(!quote, !frase)_',
  '• *!qs* — vira figurinha esticada  _(!qse, !quotesticker)_',
  '• *!qs inteiro* — figurinha sem esticar',
  '• *!q Nome* — usa o nome que você digitar',
  '• *!q 3* — junta as 3 últimas mensagens seguidas da pessoa (até 8)',
  '• Se a mensagem for uma foto, ela entra no quote',
  '',
  '🎭 *QUOTE FALSO*',
  'Não precisa responder a nada:',
  '• *!qf Nome | Mensagem* — imagem',
  '• *!qfs Nome | Mensagem* — figurinha',
  '_Se responder a alguém, usa a foto dessa pessoa._',
  '',
  '🔄 *CONVERTER*',
  'Responda ao arquivo:',
  '• *!toimg* — figurinha → imagem  _(!img)_',
  '• *!tovid* — figurinha animada → vídeo  _(!togif)_',
  '• *!toaudio* — vídeo ou áudio → MP3  _(!tomp3, !mp3)_',
  '',
  '⬇️ *BAIXAR POR LINK*',
  '• *!video link* — baixa o vídeo, até 10 min  _(!baixar)_',
  '• *!audio link* — baixa só o áudio em MP3  _(!baixaraudio)_',
  '_Também dá para responder a uma mensagem que tenha o link._',
  '',
  '⚠️ *LIMITES*',
  '• Figurinha de até 10 segundos',
  '• Arquivo de até 16 MB',
  '• Vídeo mandado como documento também vale',
  '• !tovid ainda não funciona com figurinha com som',
  '',
  '🗂️ *!oficial* — menu simples do projeto original  _(!menuoficial)_',
  '❓ *!ajuda* — mostra este menu  _(!menu, !help, !comandos)_',
].join('\n');

/** Menu simples do projeto original (coelhobugado/whatsapp-figurinhas-com-som). */
export const OFFICIAL_HELP_TEXT = [
  '*Bot de figurinhas com som* 🔊',
  '',
  '*!som* — envie um vídeo com a legenda !som, ou responda a um vídeo com !som.',
  '*!fig* — figurinha comum (sem som) de foto, vídeo ou GIF.',
  '*!ajuda* — mostra esta mensagem.',
  '',
  'A figurinha preenche o quadrado cortando as sobras. Para manter a imagem inteira, use *!som inteiro* ou *!fig inteiro*.',
  'Limites: usa os primeiros 10 segundos, arquivo de até 16 MB. Vídeos mandados como documento também valem.',
].join('\n');

/** Texto ou legenda da mensagem, já sem os embrulhos (temporária, visualização única etc.). */
export function messageText(content: proto.IMessage | undefined): string {
  return (content?.conversation ?? content?.extendedTextMessage?.text ?? content?.imageMessage?.caption
    ?? content?.videoMessage?.caption ?? content?.documentMessage?.caption ?? '').trim();
}

export function parseCommand(text: string): Command | undefined {
  const first = text.split(/\s+/, 1)[0]?.toLowerCase() ?? '';
  return ALIASES[first];
}

/**
 * Como a imagem ocupa o quadrado:
 * - `!som inteiro` / `!fig inteiro`: mantém o quadro todo (com bordas transparentes);
 * - `!somesticado` / `!figesticada` (ou `!som esticar`): estica para preencher, sem cortar;
 * - padrão: corta o excesso para preencher.
 */
export function parseFit(text: string): FitMode {
  const [first = '', ...args] = text.toLowerCase().split(/\s+/);
  if (args.some(t => t === 'inteiro' || t === '!inteiro')) return 'inteiro';
  if (ESTICAR_ALIASES.has(first) || args.some(t => ['esticar', 'esticado', 'esticada'].includes(t))) return 'esticar';
  return 'cortar';
}

/** "1:30" → 90, "0:05.5" → 5,5, "1:02:03" → 3723, "45s" → 45. */
function parseClock(token: string): number | undefined {
  const t = token.replace(',', '.');
  if (/^\d+(\.\d+)?s$/.test(t)) return parseFloat(t);
  if (!/^\d+(:\d{1,2}){1,2}(\.\d+)?$/.test(t)) return undefined;
  return t.split(':').reduce((total, part) => total * 60 + parseFloat(part), 0);
}

const EFFECT_NAMES = new Set<string>(AUDIO_EFFECTS);

/**
 * Edições do `!som` e `!fig`, em qualquer ordem:
 *   `0:05 0:15` (ou `0:05-0:15`)  trecho do vídeo (um tempo só = a partir dele)
 *   `2x`, `0.5x`, `1,5x`          velocidade
 *   `reverso`                     de trás para frente
 *   `estourado` `esquilo` `grave` `eco`   efeitos no áudio
 */
export function parseEdit(text: string): EditOptions {
  const edit: EditOptions = {};
  const times: number[] = [];
  const effects: AudioEffect[] = [];
  for (const raw of text.toLowerCase().split(/\s+/).slice(1)) {
    const token = raw.replace(/^!/, '');
    const speed = /^(\d+(?:[.,]\d+)?)x$/.exec(token)?.[1];
    if (speed) { edit.speed = parseFloat(speed.replace(',', '.')); continue; }
    if (token === 'reverso' || token === 'reverse') { edit.reverse = true; continue; }
    if (EFFECT_NAMES.has(token)) { if (!effects.includes(token as AudioEffect)) effects.push(token as AudioEffect); continue; }
    const range = token.split('-');
    const clocks = (range.length === 2 ? range : [token]).map(parseClock);
    if (clocks.every((c): c is number => c !== undefined)) times.push(...clocks);
  }
  if (times[0] !== undefined) edit.start = times[0];
  if (times[1] !== undefined) edit.end = times[1];
  if (effects.length) edit.effects = effects;
  return edit;
}

const QUOTE_STICKER_ALIASES = new Set(['!qs', '!qse', '!quotesticker']);
const QUOTE_STICKER_WORDS = new Set(['sticker', 'figurinha', 'fig']);

export type QuoteArgs = { sticker: boolean; fit: FitMode; name?: string; count: number };

/** Máximo de mensagens seguidas juntadas pelo `!q 3`. */
export const MAX_QUOTE_COUNT = 8;

/**
 * Argumentos do !quote:
 *   !quote                      → imagem, nome automático
 *   !qs  /  !qse  /  !quote sticker   → figurinha esticada (preenche o quadrado todo)
 *   !qs inteiro                 → figurinha sem esticar (com bordas transparentes)
 *   !q João da Silva            → imagem, com o nome informado
 *   !q 3                        → junta as 3 últimas mensagens seguidas da pessoa
 * As palavras de opção (sticker, inteiro, esticar, número) valem no começo ou no fim; o resto vira o nome.
 */
export function parseQuoteArgs(text: string): QuoteArgs {
  const [first = '', ...args] = text.trim().split(/\s+/);
  let sticker = QUOTE_STICKER_ALIASES.has(first.toLowerCase());
  let fit: FitMode = 'esticar';
  let count = 1;
  const isOption = (token: string): boolean => {
    const word = token.toLowerCase().replace(/^!/, '');
    if (QUOTE_STICKER_WORDS.has(word)) { sticker = true; return true; }
    if (word === 'inteiro') { fit = 'inteiro'; return true; }
    if (['esticar', 'esticado', 'esticada'].includes(word)) { fit = 'esticar'; return true; }
    if (/^\d{1,2}$/.test(word)) { count = Math.min(MAX_QUOTE_COUNT, Math.max(1, parseInt(word, 10))); return true; }
    return false;
  };
  while (args.length && isOption(args[0]!)) args.shift();
  while (args.length && isOption(args.at(-1)!)) args.pop();
  const name = args.join(' ').trim().slice(0, 40);
  return { sticker, fit, name: name || undefined, count };
}

export type FakeQuote = { sticker: boolean; fit: FitMode; name: string; body: string };

/** `!qf Nome | Mensagem` (ou `!qfs`, para figurinha). Devolve `undefined` se faltar o nome, a barra ou a mensagem. */
export function parseFakeQuote(text: string): FakeQuote | undefined {
  const trimmed = text.trim();
  const first = trimmed.split(/\s+/, 1)[0] ?? '';
  const match = /^((?:!?(?:sticker|figurinha|fig|inteiro|esticar|esticado|esticada)\s+)*)([^|]+)\|([\s\S]+)$/i
    .exec(trimmed.slice(first.length).trim());
  if (!match) return undefined;
  const options = (match[1] ?? '').toLowerCase();
  const name = (match[2] ?? '').trim().slice(0, 40), body = (match[3] ?? '').trim();
  if (!name || !body) return undefined;
  return {
    sticker: first.toLowerCase() === '!qfs' || /sticker|figurinha|fig/.test(options),
    fit: /inteiro/.test(options) ? 'inteiro' : 'esticar',
    name, body,
  };
}

export type MediaSource = { kind: 'image' | 'video'; message: WAMessage; fileLength: number; gif: boolean };

function mediaOf(content: proto.IMessage | undefined): Omit<MediaSource, 'message'> | undefined {
  if (content?.videoMessage) return { kind: 'video', fileLength: Number(content.videoMessage.fileLength ?? 0), gif: !!content.videoMessage.gifPlayback };
  if (content?.imageMessage) return { kind: 'image', fileLength: Number(content.imageMessage.fileLength ?? 0), gif: false };
  // Vídeo ou imagem mandados "como documento" (sem compressão do WhatsApp).
  const doc = content?.documentMessage;
  const mime = doc?.mimetype ?? '';
  if (doc && (mime.startsWith('video/') || mime === 'image/gif'))
    return { kind: 'video', fileLength: Number(doc.fileLength ?? 0), gif: mime === 'image/gif' };
  if (doc && mime.startsWith('image/')) return { kind: 'image', fileLength: Number(doc.fileLength ?? 0), gif: false };
  return undefined;
}

/** Mídia da própria mensagem ou, se não houver, da mensagem citada. */
export function findMedia(message: WAMessage): MediaSource | undefined {
  const content = normalizeMessageContent(message.message);
  const own = mediaOf(content);
  if (own) return { ...own, message };
  const context = content?.extendedTextMessage?.contextInfo ?? content?.imageMessage?.contextInfo
    ?? content?.videoMessage?.contextInfo ?? content?.documentMessage?.contextInfo;
  const quotedContent = normalizeMessageContent(context?.quotedMessage);
  const quoted = mediaOf(quotedContent);
  if (!quoted || !context?.stanzaId) return undefined;
  return {
    ...quoted,
    message: {
      key: { remoteJid: message.key.remoteJid, id: context.stanzaId, participant: context.participant ?? undefined },
      message: quotedContent,
    },
  };
}

function contextOf(content: proto.IMessage | undefined): proto.IContextInfo | null | undefined {
  return content?.extendedTextMessage?.contextInfo ?? content?.imageMessage?.contextInfo
    ?? content?.videoMessage?.contextInfo ?? content?.documentMessage?.contextInfo;
}

/** A mensagem que foi respondida: conteúdo, contexto e uma "mensagem" montada para baixar a mídia dela. */
function quotedOf(message: WAMessage): { content: proto.IMessage; context: proto.IContextInfo; ref: WAMessage } | undefined {
  const context = contextOf(normalizeMessageContent(message.message));
  const content = normalizeMessageContent(context?.quotedMessage);
  if (!context || !content || !context.stanzaId) return undefined;
  return {
    content, context,
    ref: { key: { remoteJid: message.key.remoteJid, id: context.stanzaId, participant: context.participant ?? undefined }, message: content },
  };
}

export type QuoteSource = {
  text: string;
  /** jid de quem escreveu a mensagem respondida. */
  author?: string;
  /** id da mensagem respondida (para juntar as mensagens seguidas no `!q 3`). */
  id?: string;
  /** Foto da mensagem respondida, quando ela é uma imagem (com ou sem legenda). */
  image?: MediaSource;
};

/** Texto, autor e foto da mensagem respondida, para o `!quote`. */
export function findQuote(message: WAMessage): QuoteSource | undefined {
  const quoted = quotedOf(message);
  if (!quoted) return undefined;
  const text = messageText(quoted.content);
  const media = mediaOf(quoted.content);
  const image = media?.kind === 'image' ? { ...media, message: quoted.ref } : undefined;
  if (!text && !image) return undefined;
  return { text, author: quoted.context.participant ?? undefined, id: quoted.context.stanzaId ?? undefined, image };
}

/** jid de quem escreveu a mensagem respondida, seja qual for o tipo dela (para pegar a foto de perfil). */
export function findReplyAuthor(message: WAMessage): string | undefined {
  const quoted = quotedOf(message);
  return quoted?.context.participant ?? (quoted ? message.key.remoteJid ?? undefined : undefined);
}

export type FileSource = { message: WAMessage; fileLength: number };

/** Áudio (ou mensagem de voz) respondido. */
export function findQuotedAudio(message: WAMessage): FileSource | undefined {
  const quoted = quotedOf(message);
  const audio = quoted?.content.audioMessage;
  return quoted && audio ? { message: quoted.ref, fileLength: Number(audio.fileLength ?? 0) } : undefined;
}

/** Foto da própria mensagem (ex.: foto com a legenda `!som`). */
export function findOwnImage(message: WAMessage): FileSource | undefined {
  const own = mediaOf(normalizeMessageContent(message.message));
  return own?.kind === 'image' ? { message, fileLength: own.fileLength } : undefined;
}

/** Figurinha respondida. */
export function findQuotedSticker(message: WAMessage): (FileSource & { animated: boolean }) | undefined {
  const quoted = quotedOf(message);
  const sticker = quoted?.content.stickerMessage;
  return quoted && sticker ? { message: quoted.ref, fileLength: Number(sticker.fileLength ?? 0), animated: !!sticker.isAnimated } : undefined;
}

/** Vídeo ou áudio de onde tirar o MP3: o da própria mensagem (legenda) ou o respondido. */
export function findAudioSource(message: WAMessage): FileSource | undefined {
  const isAudioLike = (content: proto.IMessage | undefined): number | undefined => {
    if (content?.videoMessage) return Number(content.videoMessage.fileLength ?? 0);
    if (content?.audioMessage) return Number(content.audioMessage.fileLength ?? 0);
    const doc = content?.documentMessage;
    if (doc && ((doc.mimetype ?? '').startsWith('video/') || (doc.mimetype ?? '').startsWith('audio/'))) return Number(doc.fileLength ?? 0);
    return undefined;
  };
  const ownLength = isAudioLike(normalizeMessageContent(message.message));
  if (ownLength !== undefined) return { message, fileLength: ownLength };
  const quoted = quotedOf(message);
  const length = quoted && isAudioLike(quoted.content);
  return quoted && length !== undefined ? { message: quoted.ref, fileLength: length } : undefined;
}

/** Primeiro link http(s) encontrado no texto (para o `!video` e o `!audio`). */
export function findUrl(text: string): string | undefined {
  return /https?:\/\/[^\s<>"']+/i.exec(text)?.[0];
}
