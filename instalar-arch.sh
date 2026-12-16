#!/usr/bin/env bash
# Instala tudo o que o bot precisa no Arch Linux (e derivados: Manjaro, EndeavourOS, CachyOS...).
# Uso, dentro da pasta do projeto:   bash instalar-arch.sh
set -euo pipefail

cd "$(dirname "$(readlink -f "$0")")"

if [ -t 1 ]; then B=$'\e[1m'; G=$'\e[32m'; R=$'\e[31m'; Y=$'\e[33m'; C=$'\e[36m'; N=$'\e[0m'; else B=; G=; R=; Y=; C=; N=; fi
step() { echo; echo "${B}${C}==> $*${N}"; }
ok()   { echo "  ${G}✓${N} $*"; }
warn() { echo "  ${Y}!${N} $*"; }
fail() { echo "  ${R}✗${N} $*"; }

if [ "$(id -u)" -eq 0 ]; then
  echo "Não rode como root. O script pede a senha (sudo) só quando precisa."; exit 1
fi
if ! command -v pacman >/dev/null 2>&1; then
  echo "Este script é para Arch Linux (usa o pacman)."; exit 1
fi
if [ ! -f package.json ]; then
  echo "Não achei o package.json. Deixe este arquivo na pasta do projeto."; exit 1
fi

# ------------------------------------------------------------------ 1. pacotes do sistema
# git: o Baileys baixa uma dependência pelo git · ttf-liberation: fontes (Arial/Times) para a imagem do quote
PACOTES=(git nodejs npm ffmpeg yt-dlp ttf-liberation)
step "Instalando os pacotes do sistema (pacman)"
echo "  ${PACOTES[*]}"
if ! sudo pacman -S --needed "${PACOTES[@]}"; then
  fail "O pacman falhou. Se for erro 404, atualize o sistema com 'sudo pacman -Syu' e rode este script de novo."
  exit 1
fi

if ! command -v deno >/dev/null 2>&1 && [ -t 0 ]; then
  echo
  read -r -p "  Instalar o Deno também? (ajuda o yt-dlp com o YouTube) [s/N] " resposta || resposta=n
  case "${resposta:-n}" in
    [sSyY]*) sudo pacman -S --needed deno ;;
  esac
fi

# ------------------------------------------------------------------ 2. Node.js novo o bastante?
step "Conferindo o Node.js"
if node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 12) ? 0 : 1)'; then
  ok "Node.js $(node -v)"
else
  fail "O bot precisa do Node.js 22.12 ou mais novo (você tem $(node -v)). Atualize com 'sudo pacman -Syu'."
  exit 1
fi

# ------------------------------------------------------------------ 3. dependências do projeto
step "Instalando as dependências do projeto (npm install)"
npm install

# ------------------------------------------------------------------ 4. arquivo .env
step "Configurando o .env"
if [ ! -f .env ]; then
  if [ -f .env.example ]; then
    cp .env.example .env
    ok ".env criado a partir do .env.example"
  else
    touch .env
    warn "Não achei o .env.example; criei um .env vazio."
  fi
else
  ok ".env já existe (não apaguei nada)"
fi
if grep -Eq '^(FFMPEG_PATH|FFPROBE_PATH|YTDLP_PATH)=.*[\\]' .env; then
  sed -i -E '/^(FFMPEG_PATH|FFPROBE_PATH|YTDLP_PATH)=.*[\\]/ s/^/# (caminho do Windows) /' .env
  warn "Comentei no .env os caminhos do Windows. No Arch o bot acha o FFmpeg e o yt-dlp pelo PATH."
fi

# ------------------------------------------------------------------ 5. compilar
step "Compilando o bot (npm run build)"
npm run build

# ------------------------------------------------------------------ 6. conferência final
step "Conferindo se está tudo certo"
PROBLEMAS=0
ENCODERS="$(ffmpeg -hide_banner -encoders 2>/dev/null || true)"
for encoder in libwebp_anim libwebp libopus libx264 libmp3lame; do
  if grep -Eq "[[:space:]]${encoder}[[:space:]]" <<<"$ENCODERS"; then
    ok "FFmpeg com $encoder"
  else
    fail "O FFmpeg não tem o encoder $encoder"; PROBLEMAS=1
  fi
done
if command -v ffprobe >/dev/null 2>&1; then ok "ffprobe"; else fail "ffprobe não encontrado"; PROBLEMAS=1; fi
if command -v yt-dlp >/dev/null 2>&1; then ok "yt-dlp $(yt-dlp --version)"; else fail "yt-dlp não encontrado"; PROBLEMAS=1; fi
if command -v deno >/dev/null 2>&1; then ok "Deno $(deno --version | head -n1 | cut -d' ' -f2)"; else warn "Deno não instalado (só é preciso se o YouTube der erro de 'JS runtime')"; fi

echo
if [ "$PROBLEMAS" -eq 0 ]; then
  echo "${B}${G}Pronto!${N} Para ligar o bot:  ${B}npm start${N}"
  echo "Na primeira vez, escaneie o QR no terminal (ou abra http://localhost:3999)."
else
  echo "${B}${Y}Terminou, mas com avisos acima.${N} Resolva e rode o script de novo."
  exit 1
fi
