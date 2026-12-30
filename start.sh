#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
if [ ! -e .env ]; then
  (set -C
   a=$(openssl rand -hex 32)
   b=$(openssl rand -hex 32)
   printf 'HMAC_SECRET=%s\nREAD_TOKEN=%s\n' "$a" "$b" > .env)
fi
docker compose up -d --build
docker compose port health-local 8080
echo 'Find HMAC_SECRET in .env and the private setup link in docker compose logs health-local.'
