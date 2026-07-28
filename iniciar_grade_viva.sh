#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22 ou superior é necessário."
  exit 1
fi

MAJOR="$(node -p "Number(process.versions.node.split('.')[0])")"
if [ "$MAJOR" -lt 22 ]; then
  echo "Node.js 22 ou superior é necessário. Versão atual: $(node --version)"
  exit 1
fi

if [ ! -f .env ]; then
  SECRET="$(node -e "console.log(require('node:crypto').randomBytes(48).toString('base64'))")"
  cat > .env <<ENV
PORT=3333
HOST=127.0.0.1
DATABASE_PATH=./data/grade-viva.sqlite
JWT_SECRET=$SECRET
ACCESS_TOKEN_MINUTES=15
REFRESH_TOKEN_DAYS=7
COOKIE_SECURE=false
ENV
  echo "Configuração segura criada em .env"
fi

mkdir -p data
node --no-warnings src/server.js
