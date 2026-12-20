#!/usr/bin/env bash
# Para o llama-server iniciado por scripts/local-start.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
PID_FILE="runtime/llama.pid"
if [ -f "$PID_FILE" ]; then
  PID="$(cat "$PID_FILE")"
  if kill -0 "$PID" 2>/dev/null; then
    kill "$PID" 2>/dev/null || true
    for _ in $(seq 1 20); do
      kill -0 "$PID" 2>/dev/null || break
      sleep 0.25
    done
  fi
  rm -f "$PID_FILE"
  echo "llama-server encerrado."
else
  echo "Nenhum PID de llama-server registrado."
fi
