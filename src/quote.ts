import { createCanvas, loadImage, type Image, type SKRSContext2D } from '@napi-rs/canvas';

/** Imagem final do quote: 1200×600, foto em preto e branco à esquerda (some no preto) e a frase à direita. */
const W = 1200;
const H = 600;

/** Largura da foto, que ocupa a altura toda à esquerda. */
const PHOTO_WIDTH = 720;
/** Onde o degradê preto começa, como fração da largura da foto (0 = borda esquerda, 1 = borda direita). Menor = escurece mais cedo. */
const FADE_FROM = 0.2;

/** Área do texto (lado direito). */
const TEXT_CENTER_X = 890;
const TEXT_MAX_WIDTH = 440;
const TEXT_MAX_HEIGHT = 330;

const QUOTE_FONT = (size: number) => `${size}px Georgia, "Times New Roman", serif`;
const SANS = 'Arial, sans-serif';

export type QuoteInput = {
  text: string;
  name: string;
  /** Foto de perfil (qualquer formato de imagem). Sem ela, desenha uma silhueta. */
  avatar?: Buffer;
  /** Foto da mensagem citada: entra como miniatura acima do texto. */
  photo?: Buffer;
};

/** Miniatura da foto citada, na coluna do texto. */
const PHOTO_THUMB_WIDTH = 400;
const PHOTO_THUMB_HEIGHT_WITH_TEXT = 140;
const PHOTO_THUMB_HEIGHT_ALONE = 270;
const PHOTO_THUMB_GAP = 20;

/** Quebra o texto em linhas que cabem em `maxWidth` (usa a fonte já definida no contexto). Respeita as quebras de linha. */
function wrap(ctx: SKRSContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const test = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(test).width > maxWidth) {
        lines.push(line);
        line = word;
      } else line = test;
    }
    if (line) lines.push(line);
  }
  return lines;
}

/** Desenha a imagem preenchendo o retângulo (corta o excesso) com cantos arredondados. */
function drawThumbnail(ctx: SKRSContext2D, image: Image, x: number, y: number, w: number, h: number): void {
  const r = 14;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.clip();
  const scale = Math.max(w / image.width, h / image.height);
  const dw = image.width * scale, dh = image.height * scale;
  ctx.drawImage(image, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  ctx.restore();
}

/** Foto em preto e branco cobrindo o lado esquerdo, com degradê preto na direita para se misturar ao fundo. */
function drawPhoto(ctx: SKRSContext2D, avatar?: Image): void {
  const photo = createCanvas(PHOTO_WIDTH, H);
  const pctx = photo.getContext('2d');
  pctx.fillStyle = '#000';
  pctx.fillRect(0, 0, PHOTO_WIDTH, H);

  if (avatar) {
    // Cobre a área toda sem esticar; o excesso é cortado, mais por baixo do que por cima (para manter o rosto).
    const scale = Math.max(PHOTO_WIDTH / avatar.width, H / avatar.height);
    const w = avatar.width * scale;
    const h = avatar.height * scale;
    pctx.drawImage(avatar, (PHOTO_WIDTH - w) / 2, -(h - H) * 0.25, w, h);
  } else {
    // Silhueta simples quando a pessoa não tem foto (ou a foto é privada).
    pctx.fillStyle = '#bbb';
    pctx.beginPath();
    pctx.arc(PHOTO_WIDTH * 0.5, H * 0.36, H * 0.2, 0, Math.PI * 2);
    pctx.fill();
    pctx.beginPath();
    pctx.ellipse(PHOTO_WIDTH * 0.5, H, PHOTO_WIDTH * 0.3, H * 0.36, 0, 0, Math.PI * 2);
    pctx.fill();
  }

  // Preto e branco: troca cada pixel pelo seu nível de cinza.
  const frame = pctx.getImageData(0, 0, PHOTO_WIDTH, H);
  const d = frame.data;
  for (let i = 0; i < d.length; i += 4) {
    const gray = Math.round(0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!);
    d[i] = d[i + 1] = d[i + 2] = gray;
  }
  pctx.putImageData(frame, 0, 0);
  ctx.drawImage(photo, 0, 0);

  // Degradê: transparente no começo, preto total na borda direita da foto.
  const fadeStart = PHOTO_WIDTH * FADE_FROM;
  const gradient = ctx.createLinearGradient(fadeStart, 0, PHOTO_WIDTH, 0);
  gradient.addColorStop(0, 'rgba(0,0,0,0)');
  gradient.addColorStop(0.35, 'rgba(0,0,0,0.1)');
  gradient.addColorStop(0.65, 'rgba(0,0,0,0.4)');
  gradient.addColorStop(0.85, 'rgba(0,0,0,0.75)');
  gradient.addColorStop(1, 'rgba(0,0,0,1)');
  ctx.fillStyle = gradient;
  ctx.fillRect(fadeStart, 0, PHOTO_WIDTH - fadeStart, H);
}

function handleOf(name: string): string {
  const slug = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9._]/g, '');
  return slug.slice(0, 24) || 'usuario';
}

export async function createQuoteImage({ text, name, avatar, photo }: QuoteInput): Promise<Buffer> {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);

  const image = avatar ? await loadImage(avatar).catch(() => undefined) : undefined;
  drawPhoto(ctx, image);
  const thumbnail = photo ? await loadImage(photo).catch(() => undefined) : undefined;

  // Com foto, a miniatura ocupa o topo da coluna e o texto ganha menos altura.
  const hasText = text.trim().length > 0;
  const thumbHeight = thumbnail ? (hasText ? PHOTO_THUMB_HEIGHT_WITH_TEXT : PHOTO_THUMB_HEIGHT_ALONE) : 0;
  const thumbBlock = thumbnail ? thumbHeight + PHOTO_THUMB_GAP : 0;
  const maxTextHeight = TEXT_MAX_HEIGHT - thumbBlock;

  // Frase entre aspas: começa grande e encolhe até caber na área de texto.
  let size = 44;
  let lines: string[] = [];
  if (hasText) {
    const body = text.length > 400 ? `${text.slice(0, 397)}…` : text;
    const quote = `“${body}”`;
    for (;;) {
      ctx.font = QUOTE_FONT(size);
      lines = wrap(ctx, quote, TEXT_MAX_WIDTH);
      const fits = lines.length * size * 1.3 <= maxTextHeight && lines.every(l => ctx.measureText(l).width <= TEXT_MAX_WIDTH);
      if (fits || size <= 20) break;
      size -= 2;
    }
    const maxLines = Math.max(1, Math.floor(maxTextHeight / (size * 1.3)));
    if (lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      lines[maxLines - 1] = `${lines[maxLines - 1]!.replace(/\s*\S*$/, '')}…”`;
    }
  }

  const lineHeight = size * 1.3;
  const authorName = name.length > 30 ? `${name.slice(0, 29)}…` : name;
  const blockHeight = thumbBlock + lines.length * lineHeight + (lines.length ? 34 : 0) + 34 + 28;
  let y = (H - blockHeight) / 2;

  if (thumbnail) {
    drawThumbnail(ctx, thumbnail, TEXT_CENTER_X - PHOTO_THUMB_WIDTH / 2, y, PHOTO_THUMB_WIDTH, thumbHeight);
    y += thumbBlock;
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#fff';
  ctx.font = QUOTE_FONT(size);
  for (const line of lines) {
    ctx.fillText(line, TEXT_CENTER_X, y);
    y += lineHeight;
  }

  if (lines.length) y += 34;
  ctx.font = `bold 28px ${SANS}`;
  ctx.fillText(`- ${authorName}`, TEXT_CENTER_X, y);

  y += 34;
  ctx.fillStyle = '#888';
  ctx.font = `22px ${SANS}`;
  ctx.fillText(`@${handleOf(name)}`, TEXT_CENTER_X, y);

  return canvas.toBuffer('image/png');
}
