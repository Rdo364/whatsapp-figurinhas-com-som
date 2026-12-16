/**
 * Menu do terminal: painel de abertura e menu interativo (teclas) no mesmo terminal em que o bot roda.
 * Sem dependências extras: só cores ANSI e o teclado do Node.
 */
import { emitKeypressEvents } from 'node:readline';

// ---------------------------------------------------------------- cores

const COLOR = !!process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: string) => (text: string): string => (COLOR ? `\x1b[${code}m${text}\x1b[0m` : text);
const bold = paint('1'), dim = paint('2'), red = paint('31'), green = paint('32'), yellow = paint('33');
const magenta = paint('35'), cyan = paint('36'), gray = paint('90');

const strip = (text: string): string => text.replace(/\x1b\[[0-9;]*m/g, '');
const visible = (text: string): number => [...strip(text)].length;

/** Moldura com título. Dentro dela só texto simples (emoji bagunçam o alinhamento). */
function box(title: string, lines: string[], tint: (text: string) => string = cyan): string {
  const width = Math.max(46, visible(title) + 4, ...lines.map(visible));
  const row = (line: string): string => `${tint('│')} ${line}${' '.repeat(width - visible(line))} ${tint('│')}`;
  return [
    `${tint('╭─ ')}${bold(title)}${tint(` ${'─'.repeat(width - visible(title) - 1)}╮`)}`,
    ...lines.map(row),
    tint(`╰${'─'.repeat(width + 2)}╯`),
  ].join('\n');
}

/** Converte a formatação do WhatsApp (*negrito*, _itálico_) para cores no terminal. */
function renderWhatsApp(text: string): string {
  return text
    .replace(/\*([^*\n]+)\*/g, (_, inner: string) => (inner.startsWith('!') ? bold(cyan(inner)) : bold(inner)))
    .replace(/_([^_\n]+)_/g, (_, inner: string) => dim(inner));
}

const print = (text = ''): void => { process.stdout.write(`${text}\n`); };

function heading(title: string): void {
  print();
  print(bold(magenta(`━━━ ${title} ${'━'.repeat(Math.max(4, 56 - visible(title)))}`)));
  print();
}

// ---------------------------------------------------------------- estatísticas

const startedAt = Date.now();
const counts = new Map<string, number>();
let total = 0;

/** Chame uma vez a cada pedido que o bot começa a atender. */
export function countRequest(command: string): void {
  total++;
  counts.set(command, (counts.get(command) ?? 0) + 1);
}

function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / 1440), hours = Math.floor((minutes % 1440) / 60);
  return [days ? `${days} d` : '', hours ? `${hours} h` : '', `${minutes % 60} min`].filter(Boolean).join(' ');
}

// ---------------------------------------------------------------- painel de abertura

export type BannerInfo = { name?: string; number?: string; allowed: number };

export function printBanner(info: BannerInfo): void {
  const account = [info.name, info.number ? `+${info.number}` : ''].filter(Boolean).join('  ');
  print();
  print(box('FIGURINHAS COM SOM', [
    `${green('●')} Conectado${account ? `  ${gray('como')}  ${account}` : ''}`,
    `${gray('Acesso')}   ${info.allowed ? `${info.allowed} número(s) liberado(s)` : 'liberado para todos'}`,
    '',
    `${gray('Figurinhas')}  ${cyan('!som')} ${cyan('!somesticado')} ${cyan('!fig')} ${cyan('!figesticada')}`,
    `${gray('Quote')}       ${cyan('!q')} ${cyan('!qs')} ${cyan('!qf')} ${cyan('!qfs')}`,
    `${gray('Converter')}   ${cyan('!toimg')} ${cyan('!tovid')} ${cyan('!toaudio')}`,
    `${gray('Baixar')}      ${cyan('!video')} ${cyan('!audio')}`,
    `${gray('Ajuda')}       ${cyan('!ajuda')} ${cyan('!oficial')}`,
    '',
    `${yellow('[M]')} menu   ${yellow('[1]')} comandos   ${yellow('[2]')} oficial   ${yellow('[3]')} status   ${yellow('[4]')} config   ${yellow('[Q]')} sair`,
  ], magenta));
  print();
}

// ---------------------------------------------------------------- menu interativo

export type TerminalContext = {
  /** Menu completo do bot (o mesmo do `!ajuda`). */
  helpText: string;
  /** Menu simples do projeto original (o mesmo do `!oficial`). */
  officialHelpText: string;
  status: () => { connected: boolean; name?: string; number?: string; queued: number; allowed: number };
  config: () => [string, string][];
  /** Chamado quando você pede para encerrar (a confirmação já foi feita). */
  onExit: (reason: string) => void;
};

function showMenu(): void {
  print();
  print(box('MENU', [
    `${yellow('[1]')}  Comandos do bot  ${gray('(todos)')}`,
    `${yellow('[2]')}  Menu do projeto oficial`,
    `${yellow('[3]')}  Status e estatísticas`,
    `${yellow('[4]')}  Configuração atual`,
    `${yellow('[L]')}  Limpar a tela`,
    `${yellow('[Q]')}  Encerrar o bot`,
  ]));
  print(gray('Aperte a tecla da opção. Os logs do bot continuam aparecendo.'));
}

function showCommands(ctx: TerminalContext): void {
  heading('COMANDOS DO BOT');
  print(renderWhatsApp(ctx.helpText));
  print(gray('\n[M] menu'));
}

function showOfficial(ctx: TerminalContext): void {
  heading('MENU DO PROJETO OFICIAL');
  print(renderWhatsApp(ctx.officialHelpText));
  print(gray('\n[M] menu'));
}

function showStatus(ctx: TerminalContext): void {
  const status = ctx.status();
  const account = [status.name, status.number ? `+${status.number}` : ''].filter(Boolean).join('  ');
  const perCommand = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${cyan(`!${name}`)} ${n}`).join('   ');
  print();
  print(box('STATUS', [
    `${gray('Conexão')}        ${status.connected ? green('● conectado') : red('○ desconectado (reconectando ou aguardando o QR)')}`,
    `${gray('Conta')}          ${account || '—'}`,
    `${gray('Ligado há')}      ${formatDuration(Date.now() - startedAt)}`,
    `${gray('Memória')}        ${Math.round(process.memoryUsage().rss / 1024 / 1024)} MB`,
    `${gray('Fila agora')}     ${status.queued} pedido(s)`,
    `${gray('Pedidos')}        ${total} desde que o bot ligou`,
    ...(perCommand ? [`${gray('Por comando')}    ${perCommand}`] : []),
  ], status.connected ? green : yellow));
  print(gray('[M] menu'));
}

function showConfig(ctx: TerminalContext): void {
  const entries = ctx.config();
  const keyWidth = Math.max(...entries.map(([key]) => visible(key)));
  print();
  print(box('CONFIGURAÇÃO', entries.map(([key, value]) => `${gray(key.padEnd(keyWidth))}   ${value}`)));
  print(gray('Mude no arquivo .env e reinicie o bot. [M] menu'));
}

export function startTerminalMenu(ctx: TerminalContext): void {
  if (!process.stdin.isTTY) return; // rodando em segundo plano (pm2, serviço): sem teclado
  try {
    emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();
  } catch {
    return;
  }
  let confirmingExit = false;
  process.stdin.on('keypress', (_text: string | undefined, key: { name?: string; ctrl?: boolean } | undefined) => {
    if (!key) return;
    if (key.ctrl && key.name === 'c') { ctx.onExit('Ctrl+C'); return; }
    const name = (key.name ?? '').toLowerCase();
    if (confirmingExit) {
      confirmingExit = false;
      if (name === 's' || name === 'y') ctx.onExit('menu do terminal');
      else print(gray('Ok, o bot continua rodando.'));
      return;
    }
    switch (name) {
      case 'm': showMenu(); break;
      case '1': showCommands(ctx); break;
      case '2': showOfficial(ctx); break;
      case '3': showStatus(ctx); break;
      case '4': showConfig(ctx); break;
      case 'l': console.clear(); break;
      case 'q':
        confirmingExit = true;
        print(yellow('\nEncerrar o bot? Aperte S para confirmar ou qualquer outra tecla para cancelar.'));
        break;
      default: break;
    }
  });
}
