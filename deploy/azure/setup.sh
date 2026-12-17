#!/usr/bin/env bash
# One-time setup on a fresh Ubuntu server. Run from this folder:  bash setup.sh
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v docker >/dev/null 2>&1; then
  echo ">> Installing Docker..."
  curl -fsSL https://get.docker.com | sudo sh
fi

if [ ! -f .env ]; then
  cp .env.example .env
  echo ">> Created .env. Fill it in with:  nano .env   then run this script again."
  exit 0
fi

if grep -qE '^DOMAIN=$' .env; then
  echo ">> DOMAIN is empty in .env. Fill it in (nano .env) and run again."
  exit 1
fi

echo ">> Building and starting (first build takes 5-10 minutes)..."
sudo docker compose up -d --build
echo ">> Done. Watch the logs with:  sudo docker compose logs -f backend"
