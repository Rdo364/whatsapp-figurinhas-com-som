<p align="center">
  <img src="docs/banner.svg" alt="Figurinhas com som: bot de WhatsApp que transforma vídeo em figurinha animada com áudio" width="100%">
</p>

<h1 align="center">Figurinhas com som para WhatsApp 🔊</h1>

<p align="center">
  <b>Bot de WhatsApp que transforma qualquer vídeo em figurinha animada com som.</b><br>
  Mande um vídeo com <code>!som</code> e receba de volta uma figurinha que toca o áudio.<br>
  Também faz figurinhas comuns, quotes (citações), conversões e download por link.<br>
  <i>WhatsApp sound sticker bot: turn any video into an animated sticker with audio. <a href="#english">English below</a>.</i>
</p>

<p align="center">
  <a href="https://github.com/Rdo364/whatsapp-figurinhas-com-som/actions/workflows/test.yml"><img src="https://github.com/Rdo364/whatsapp-figurinhas-com-som/actions/workflows/test.yml/badge.svg" alt="testes"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licen%C3%A7a-MIT-green" alt="Licença MIT"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A522.12-339933?logo=node.js&logoColor=white" alt="Node.js 22.12+">
  <img src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/FFmpeg-007808?logo=ffmpeg&logoColor=white" alt="FFmpeg">
</p>

---

## O que é

O WhatsApp tem **figurinhas com som** (figurinhas animadas que tocam áudio), mas não deixa você criar a sua a partir de um vídeo. Este bot cria:

```
você:  [vídeo do seu gato miando]  !som
bot:   ⏳ … 🔊  [figurinha animada do gato, miando]
```

Ele roda no seu computador ou servidor, conectado a um número de WhatsApp como um "aparelho conectado". Qualquer pessoa (ou só quem você liberar) manda um vídeo para esse número e recebe a figurinha com áudio de volta, no privado ou em grupos.

## Recursos

- 🔊 **Figurinha com som**: a partir de vídeo de celular, GIF ou vídeo mandado como documento. Também junta uma **foto com um áudio**.
- ✂️ **Edição na hora**: escolha o trecho, mude a velocidade, rode de trás para frente e aplique efeitos no áudio.
- ⚡ **Rápido**: ~3–8 s por figurinha, mesmo com vídeo 1080p pesado ([veja como](#como-ficou-rápido)).
- 🖼️ **Sem bordas pretas**: preenche o quadrado 512×512 cortando o centro (padrão), esticando a imagem, ou mantém a imagem toda com fundo transparente (`inteiro`).
- 💬 **Quote**: transforma uma mensagem em imagem ou figurinha de citação, com a foto de perfil de quem escreveu. Também faz quote falso.
- 🔄 **Conversões**: figurinha → imagem, figurinha animada → vídeo, vídeo ou áudio → MP3.
- ⬇️ **Download por link**: baixa vídeo (até 480p) ou só o áudio, com limite de 10 minutos, para não pesar no PC.
- 🏷️ **Nome do pacote personalizado** ("Criada por …") gravado na figurinha.
- 🛟 **Nunca deixa ninguém sem resposta**: se o som falhar, manda a versão sem som e explica o motivo (vídeo sem áudio, áudio mudo, recusa do WhatsApp…).
- 🧵 **Fila justa**: um pedido por pessoa de cada vez, posição na fila e limite de tempo por pedido.
- 🔒 **Privado**: nenhum vídeo passa por serviço de terceiros; a conversão é local, com FFmpeg. (O `!video` e o `!audio` baixam direto do site do link que você mandar.)

## Comandos

### Figurinhas

| Comando | O que faz |
|---|---|
| `!som` (ou `!fs`, `!figsom`) | Figurinha animada **com som**, cortando as sobras. Mande o vídeo com essa legenda ou responda a um vídeo com `!som`. |
| `!somesticado` (ou `!somesticada`) | Igual ao `!som`, mas **estica** a imagem para preencher o quadrado, sem cortar. |
| `!fig` (ou `!f`, `!s`, `!figurinha`) | Figurinha comum, sem som, de foto, vídeo ou GIF. |
| `!figesticada` (ou `!figesticado`) | Igual ao `!fig`, mas esticando a imagem. |
| `!ajuda` (ou `!help`, `!comandos`) | Lista os comandos. |

- `!som inteiro` / `!fig inteiro`: mantém a imagem toda (bordas transparentes), sem cortar nem esticar.
- **Foto + áudio**: responda a um áudio mandando uma foto com a legenda `!som` para virar uma figurinha que toca aquele áudio.

### Edição (vale para `!som` e `!fig`, e dá para combinar)

| Opção | O que faz |
|---|---|
| `0:05 0:15` (ou `0:05-0:15`) | Usa só esse trecho do vídeo (início e fim). Um tempo só = a partir dele. |
| `2x`, `0.5x`, `1,5x` | Muda a velocidade (`2x` cabe até 20 s de vídeo). |
| `reverso` | Roda de trás para frente. |
| `estourado`, `esquilo`, `grave`, `eco` | Efeitos no áudio. |

Exemplo: `!som 0:30 0:45 2x reverso eco`

### Quote (citação)

Responda a uma mensagem com:

| Comando | O que faz |
|---|---|
| `!q` (ou `!quote`, `!frase`) | Vira uma **imagem** 1200×600, com a foto de perfil de quem escreveu em preto e branco, a frase, o nome e o `@`. |
| `!qs` (ou `!qse`, `!quotesticker`) | Vira **figurinha** (esticada). Use `!qs inteiro` para não esticar. |
| `!q Nome` · `!qs Nome` | Usa o nome que você digitar. |
| `!q 3` | Junta as 3 últimas mensagens seguidas da pessoa (até 8). |

- Se a mensagem respondida for uma foto, ela entra no quote como miniatura.
- O nome vem do nome de perfil visto nas mensagens recebidas; sem ele, aparece "Anônimo". As mensagens juntadas pelo `!q 3` também só valem para o que chegou **depois** que o bot ligou.
- **Quote falso**, sem responder a nada: `!qf Nome | Mensagem` (imagem) ou `!qfs Nome | Mensagem` (figurinha). Se responder a alguém, usa a foto dessa pessoa.

### Converter (responda ao arquivo)

| Comando | O que faz |
|---|---|
| `!toimg` (ou `!img`) | Figurinha → imagem PNG. |
| `!tovid` (ou `!togif`) | Figurinha animada → vídeo. (Figurinhas com som ainda não.) |
| `!toaudio` (ou `!tomp3`, `!mp3`) | Vídeo ou áudio → MP3. |

### Baixar por link

| Comando | O que faz |
|---|---|
| `!video link` (ou `!baixar`) | Baixa o vídeo (até 480p) e manda em MP4. Acima de 30 MB, vai como documento. |
| `!audio link` | Baixa só o áudio, em MP3. |

- Dá para responder a uma mensagem que tenha o link, em vez de colar o link no comando.
- Funciona com os sites que o [yt-dlp](https://github.com/yt-dlp/yt-dlp) suporta.
- Limites padrão: **10 minutos**, **50 MB**, sem transmissão ao vivo. Dá para mudar no `.env`.
- O download roda com prioridade baixa, e o bot baixa um por vez.

### Reações e limites

- Reações do bot: ⏳ processando · 🔊 saiu com som · ✅ pronto · ❌ erro.
- Figurinha de até **10 segundos** do vídeo; arquivo de até **16 MB**.

## Instalação

**Requisitos**

- [Node.js](https://nodejs.org) 22.12 ou mais novo
- [FFmpeg](https://ffmpeg.org) e ffprobe no PATH, com `libwebp`, `libopus` e `libx264` (o bot confere ao iniciar). Para o `!toaudio`, o FFmpeg também precisa do `libmp3lame`.
  - **Windows**: `winget install Gyan.FFmpeg` (ou o build "full" do [gyan.dev](https://www.gyan.dev/ffmpeg/builds/))
  - **Arch Linux**: `sudo pacman -S ffmpeg nodejs npm`
  - **Debian/Ubuntu**: `sudo apt install ffmpeg`
  - **macOS**: `brew install ffmpeg`
- [yt-dlp](https://github.com/yt-dlp/yt-dlp) (só se for usar `!video` e `!audio`):
  - **Windows**: `winget install yt-dlp.yt-dlp`
  - **Arch Linux**: `sudo pacman -S yt-dlp`
  - **macOS**: `brew install yt-dlp`
  - **Outros Linux**: `pipx install yt-dlp` (ou o binário da página do projeto)
- Um número de WhatsApp para o bot (de preferência separado do seu).

**Arch Linux, instalação automática:** na pasta do projeto, `bash instalar-arch.sh` instala os pacotes (git, Node.js, FFmpeg, yt-dlp, fontes), roda o `npm install`, cria o `.env` e compila o bot.

**Rodando**

```bash
git clone https://github.com/Rdo364/whatsapp-figurinhas-com-som.git
cd whatsapp-figurinhas-com-som
npm install
cp .env.example .env      # no Windows: copy .env.example .env
npm run build
npm start
```

Na primeira vez aparece um **QR** no terminal e também como imagem em **http://localhost:3999**. No celular do bot: **Configurações › Aparelhos conectados › Conectar um aparelho** e escaneie. A sessão fica salva em `sessao/`; nas próximas vezes o bot conecta sozinho.

Pronto: mande um vídeo com a legenda `!som` para o número do bot.

## Configuração (`.env`)

| Variável | Padrão | Para quê |
|---|---|---|
| `ALLOWED_NUMBERS` | vazio (todos) | Números que podem usar o bot (só dígitos, com DDI e DDD, separados por vírgula). Ex.: `5511999998888`. |
| `STICKER_PACK_NAME` | `Criada por Dexter` | Nome que aparece ao tocar na figurinha. |
| `STICKER_PUBLISHER` | vazio | Autor mostrado ao lado do nome. |
| `AUTH_DIR` | `./sessao` | Onde a sessão do WhatsApp é salva. |
| `QR_PORT` | `3999` | Porta da página local do QR. |
| `MAX_PENDING` | `5` | Quantos pedidos podem esperar na fila. |
| `FFMPEG_PATH`, `FFPROBE_PATH` | PATH | Caminho do FFmpeg e do ffprobe, se não estiverem no PATH. |
| `YTDLP_PATH` | PATH | Caminho do yt-dlp, se não estiver no PATH. |
| `DOWNLOAD_MAX_MINUTES` | `10` | Duração máxima dos vídeos do `!video` e `!audio`. |
| `DOWNLOAD_MAX_MB` | `50` | Tamanho máximo do arquivo baixado. |
| `DOWNLOAD_MAX_HEIGHT` | `480` | Altura máxima do vídeo baixado (480 = 480p). |
| `DEBUG` | `false` | Mostra cada mensagem recebida e o tempo de cada etapa (sem conteúdo nem números). |
| `LOG_LEVEL` | `silent` | Logs internos do Baileys. |

## Como funciona

```mermaid
flowchart LR
  A[Vídeo + !som] --> B[Baixa a mídia]
  B --> C[Decodifica 1x<br/>512 px · 15 qps]
  B --> D[Extrai o áudio<br/>Ogg/Opus]
  C --> E[Estima o tamanho<br/>com amostras]
  E --> F[Codifica o WebP<br/>≤ 500 KB]
  F --> G[Upload figurinha]
  D --> H[Upload áudio<br/>+ sidecar]
  G --> I[Mensagem de<br/>figurinha com som]
  H --> I
```

### Como ficou rápido

O que mais pesa é codificar o WebP animado (2–5 s por tentativa num vídeo pesado), e vídeo de celular raramente cabe em 500 KB na primeira qualidade. Em vez de tentar qualidade por qualidade, o bot:

1. **Decodifica o vídeo uma única vez** para um intermediário de 512 px a 15 quadros/s (só os primeiros 10 s), enquanto extrai o áudio em paralelo.
2. **Estima o tamanho** de cada degrau de qualidade com amostras de ~1,5 s (começo, meio e fim), em duas rodadas de amostras paralelas.
3. **Codifica uma vez**, direto no melhor degrau que deve caber. Se a estimativa errar, desce um degrau.

| Vídeo de teste | Ingênuo (tentativa por tentativa) | Este bot |
|---|---|---|
| 1080×1920, 12 s, muito movimento | ~22 s | **~7 s** |
| 720×1280, 4 s | — | **~3,5 s** |

Meça no seu computador com `npm run bench -- seu-video.mp4`.

O áudio sai em **Ogg/Opus mono 48 kHz**, o formato das mensagens de voz, que toca em todos os aparelhos. Leva um fade de 20 ms no começo e 120 ms no fim para não estalar quando a figurinha repete. Áudio totalmente mudo é detectado.

### A figurinha com som no protocolo

A figurinha e o áudio sobem como mídias separadas. O áudio recebe um `streamingSidecar` (HMAC-SHA256 de cada bloco de 64 KiB do arquivo cifrado, truncado em 10 bytes). A mensagem vai assim:

```
Message
 └─ 134 FutureProofMessage
      └─ 1 Message
           └─ 26 StickerMessage (WebP animado)
                └─ 26 AudioMessage (Ogg/Opus + streamingSidecar)
```

O campo 134 e o `StickerMessage.26` não existem no protobuf do [Baileys](https://github.com/WhiskeySockets/Baileys). O bot troca `proto.Message.encode` por uma versão que monta esses bytes só nas mensagens marcadas; todas as outras mensagens saem idênticas (há teste para isso). Detalhes em [`src/sound-sticker.ts`](src/sound-sticker.ts).

## Estrutura

| Arquivo | Papel |
|---|---|
| [`src/bot.ts`](src/bot.ts) | Conexão, comandos, fila, mensagens de erro |
| [`src/commands.ts`](src/commands.ts) | Interpreta os comandos e opções, e acha a mídia (inclusive a citada) |
| [`src/convert.ts`](src/convert.ts) | Vídeo → WebP animado + áudio, com a estimativa de tamanho e as edições |
| [`src/sound-sticker.ts`](src/sound-sticker.ts) | Monta e envia a figurinha com som |
| [`src/webp.ts`](src/webp.ts) | Lê o WebP e grava o nome do pacote (EXIF) |
| [`src/quote.ts`](src/quote.ts) | Desenha a imagem do quote (foto em preto e branco + frase) |
| [`src/tools.ts`](src/tools.ts) | Conversões: figurinha → imagem ou vídeo, vídeo/áudio → MP3 |
| [`src/download.ts`](src/download.ts) | `!video` e `!audio`: download por link com o yt-dlp |
| [`src/ffmpeg.ts`](src/ffmpeg.ts) | Roda o FFmpeg e o ffprobe, pastas temporárias e verificação na inicialização |
| [`src/queue.ts`](src/queue.ts) | Fila com limite por pessoa e tempo máximo |
| [`src/qr-page.ts`](src/qr-page.ts) | Página local com o QR de vinculação |
| [`src/cli.ts`](src/cli.ts) | Teste local sem WhatsApp |

```bash
npm run converter -- video.mp4 [--inteiro]   # gera saida/video.webp e saida/video.ogg, sem WhatsApp
npm run bench -- video.mp4                   # mede o tempo de cada etapa
npm run check                                # tipos + testes (os testes usam o FFmpeg)
```

## Perguntas frequentes

**Como fazer figurinha com som no WhatsApp?**
Rode este bot, mande um vídeo para o número dele com a legenda `!som` e use a figurinha que voltar: dá para reencaminhá-la para outras conversas.

**Funciona em grupo?**
Sim. Qualquer participante pode mandar `!som` com um vídeo ou respondendo a um vídeo do grupo (respeitando `ALLOWED_NUMBERS`, se configurado).

**Por que a figurinha chegou sem som?**
O bot responde com o motivo: o vídeo não tinha áudio, o áudio era mudo, ou o WhatsApp recusou a versão com som. Nesse caso ele manda a versão sem som para você não ficar sem nada.

**Como pegar só um pedaço do vídeo?**
Coloque o início e o fim depois do comando: `!som 0:05 0:15`.

**Posso usar no meu número pessoal?**
Pode, mas é mais seguro usar um número separado. Se usar o seu, os comandos que você digitar em qualquer conversa também serão atendidos.

**Precisa deixar o computador ligado?**
Sim, o bot precisa estar rodando para responder. Para ficar 24 h, rode num servidor ou VPS (Node.js + FFmpeg).

## Solução de problemas

| Sintoma | O que fazer |
|---|---|
| "O FFmpeg instalado não tem o encoder…" | Instale um build completo do FFmpeg (veja Requisitos). |
| QR não aparece | Abra http://localhost:3999 no navegador. |
| Bot não responde | Rode com `DEBUG=true` e veja se as mensagens chegam; confira `ALLOWED_NUMBERS`. |
| "Outra cópia do bot abriu esta mesma sessão" | Só pode haver um bot rodando por sessão. Feche o outro. |
| "O celular desconectou o bot" | Apague a pasta `sessao/` e escaneie o QR de novo. |
| "Conexão caiu (código 405)" em loop | O WhatsApp recusou o aparelho. Atualize o Baileys (`npm install @whiskeysockets/baileys@latest`), apague a pasta `sessao/` e tente de novo. |
| "O bot está sem o yt-dlp" | Instale o yt-dlp ou defina `YTDLP_PATH` no `.env`. |
| `!video` parou de funcionar | Atualize o yt-dlp (`yt-dlp -U`, ou `sudo pacman -Syu` no Arch). Se o erro citar "JS runtime", instale também o Deno. |
| `!video` diz que passou do limite | O vídeo tem mais de 10 minutos, mais de 50 MB ou é uma transmissão ao vivo. Ajuste `DOWNLOAD_MAX_MINUTES` e `DOWNLOAD_MAX_MB` se precisar. |
| Texto do quote com fonte diferente (Linux) | O quote usa Georgia e Arial. Instale fontes compatíveis (no Arch: `sudo pacman -S ttf-liberation`). |

## Avisos

- **Formato não oficial.** A estrutura da figurinha com som vem de engenharia reversa do aplicativo; uma atualização do WhatsApp pode fazê-la chegar sem som. O bot então manda a versão sem som.
- **Cliente não oficial.** O [Baileys](https://github.com/WhiskeySockets/Baileys) conecta como "aparelho conectado". Automação no WhatsApp pode levar ao bloqueio do número, principalmente com muitas mensagens ou respostas a desconhecidos. Use com moderação e por sua conta e risco. Este projeto não tem relação com o WhatsApp nem com a Meta.
- **Downloads.** Baixar conteúdo de terceiros pode ir contra os termos de uso dos sites ou envolver direitos autorais. Use o `!video` e o `!audio` com cuidado, principalmente em grupos.
- A pasta `sessao/` equivale a estar logado na conta. Ela está no `.gitignore`: **nunca publique**.

---

<a id="english"></a>

## English

**WhatsApp sound sticker bot.** Send a video with the caption `!som` and get back an **animated sticker that plays the video's audio**. Built with Node.js, TypeScript, [Baileys](https://github.com/WhiskeySockets/Baileys) and FFmpeg.

- Turns phone videos, GIFs and videos sent as documents into WhatsApp **stickers with sound** (audio stickers). A photo plus a voice note also works.
- Fast: ~3–8 s per sticker. The video is decoded once, the WebP quality level is picked by sampling, and the audio is extracted in parallel.
- Fills the 512×512 square (center crop, the default), stretches the frame to fit (`!somesticado`), or keeps the whole frame with transparent borders (`!som inteiro`).
- Edit on the fly: trim (`!som 0:05 0:15`), speed (`2x`), reverse (`reverso`) and audio effects (`estourado`, `esquilo`, `grave`, `eco`).
- Quote images and stickers from any message (`!q`, `!qs`), with the author's profile photo; fake quotes with `!qf Name | Message`.
- Converters: sticker → image (`!toimg`), animated sticker → video (`!tovid`), video or audio → MP3 (`!toaudio`).
- Download by link with yt-dlp (`!video`, `!audio`): 10 minutes, 480p and 50 MB by default, low CPU priority.
- Custom sticker pack name, per-user fair queue, friendly error messages, silent-audio detection, graceful fallback to a regular sticker.
- Everything runs locally; no third-party conversion service.

**Quick start:** install Node.js 22.12+ and FFmpeg (with libwebp, libopus, libx264), plus yt-dlp if you want the download commands, then:

```bash
npm install && cp .env.example .env && npm run build && npm start
```

Scan the QR code (terminal or http://localhost:3999) from **Settings › Linked devices** on the bot's phone. Main commands: `!som` (sticker with sound), `!fig` (regular sticker), `!q` (quote), `!video` / `!audio` (download), `!ajuda` (help).

**How the sound sticker is sent:** the WebP and an Ogg/Opus voice-note-style audio are uploaded separately. The audio gets a `streamingSidecar`, and the message is wrapped as `Message.134 (FutureProofMessage) › Message.26 (StickerMessage) › StickerMessage.26 (AudioMessage)`. These fields are not in Baileys' protobuf, so the bot patches `proto.Message.encode` only for marked messages. The format was reverse engineered and may break with WhatsApp updates; this project is not affiliated with WhatsApp or Meta. Use at your own risk. Downloading third-party content may violate the terms of the sites involved.

## Licença

[MIT](LICENSE) © 2026 Gabriel Fonseca Silva (projeto original) e © 2026 rato3631w (alterações deste fork)