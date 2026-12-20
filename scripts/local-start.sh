#!/usr/bin/env bash
# Inicia o llama-server do EIDRA Local em segundo plano (somente loopback por padrão).
# Uso: npm run local:start
set -euo pipefail
cd "$(dirname "$0")/.."

LLAMA_TAG="${LLAMA_TAG:-b13494}"
MODEL_FILE="${EIDRA_LOCAL_GGUF_FILE:-qwen2.5-1.5b-instruct-q4_k_m.gguf}"
BIN="runtime/llama/llama-${LLAMA_TAG}/llama-server"
MODEL="runtime/models/${MODEL_FILE}"
HOST="${EIDRA_LOCAL_HOST:-127.0.0.1}"
PORT="${EIDRA_LOCAL_PORT:-8080}"
ALIAS="${EIDRA_LOCAL_MODEL:-eidra-local-1}"
CTX="${EIDRA_LOCAL_CTX:-4096}"
THREADS="${EIDRA_LOCAL_THREADS:-$(nproc 2>/dev/null || echo 2)}"
PID_FILE="runtime/llama.pid"
LOG_FILE="runtime/llama.log"

if [ ! -x "$BIN" ] || [ ! -s "$MODEL" ]; then
  echo "Runtime ou modelo ausente. Execute primeiro: npm run local:setup"
  exit 1
fi

if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
  echo "llama-server já está rodando (PID $(cat "$PID_FILE"))."
else
  ARGS=(-m "$MODEL" --alias "$ALIAS" --host "$HOST" --port "$PORT" -c "$CTX" -t "$THREADS" --parallel 1 --metrics --jinja)
  if [ -n "${EIDRA_LOCAL_API_KEY:-}" ]; then
    ARGS+=(--api-key "$EIDRA_LOCAL_API_KEY")
  fi
  nohup "$BIN" "${ARGS[@]}" > "$LOG_FILE" 2>&1 &
  echo $! > "$PID_FILE"
  echo "Iniciando llama-server (PID $(cat "$PID_FILE")) em http://${HOST}:${PORT}..."
fi

for _ in $(seq 1 40); do
  if curl -fsS -m 1 "http://${HOST}:${PORT}/health" >/dev/null 2>&1; then
    echo "EIDRA Local pronto: alias ${ALIAS}, contexto ${CTX}, threads ${THREADS}."
    exit 0
  fi
  sleep 1
done
echo "ERRO: llama-server não ficou pronto em 40 s. Veja ${LOG_FILE}."
exit 1
