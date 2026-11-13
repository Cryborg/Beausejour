#!/usr/bin/env bash
# Lance un petit serveur statique local (les modules ES ne se chargent pas en file://)
# puis ouvre le jeu dans le navigateur par défaut.
set -euo pipefail
cd "$(dirname "$0")"
PORT="${PORT:-8765}"
( sleep 1 && xdg-open "http://localhost:${PORT}/" >/dev/null 2>&1 ) &
exec python3 -m http.server "$PORT" --bind 127.0.0.1
