#!/usr/bin/env bash
# Instala o runtime llama.cpp (llama-server) e o modelo GGUF do EIDRA Local.
# Uso: npm run local:setup
# Pode ser executado de novo com segurança: não baixa o que já existe.
set -euo pipefail
cd "$(dirname "$0")/.."

LLAMA_TAG="${LLAMA_TAG:-b13494}"
MODEL_ID="${EIDRA_LOCAL_GGUF:-Qwen/Qwen2.5-1.5B-Instruct-GGUF}"
MODEL_FILE="${EIDRA_LOCAL_GGUF_FILE:-qwen2.5-1.5b-instruct-q4_k_m.gguf}"
MODEL_URL="https://huggingface.co/${MODEL_ID}/resolve/main/${MODEL_FILE}"
ARCH="$(uname -m)"
OS="$(uname -s)"

if [ "$OS" != "Linux" ]; then
  echo "Este script instala o runtime pré-compilado para Linux x86_64."
  echo "Em outro sistema, instale o llama.cpp e aponte EIDRA_LOCAL_URL para o llama-server."
  exit 1
fi
if [ "$ARCH" != "x86_64" ]; then
  echo "Arquitetura $ARCH: use o binário oficial do llama.cpp para $ARCH e ajuste runtime/llama."
  exit 1
fi

LLAMA_DIR="runtime/llama/llama-${LLAMA_TAG}"
if [ ! -x "${LLAMA_DIR}/llama-server" ]; then
  mkdir -p runtime/llama
  URL="https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_TAG}/llama-${LLAMA_TAG}-bin-ubuntu-x64.tar.gz"
  echo "Baixando llama.cpp ${LLAMA_TAG}..."
  curl -fsSL -o runtime/llama/llama.tar.gz "$URL"
  rm -rf "$LLAMA_DIR"
  tar -xzf runtime/llama/llama.tar.gz -C runtime/llama
  rm -f runtime/llama/llama.tar.gz
fi
if [ ! -x "${LLAMA_DIR}/llama-server" ]; then
  echo "ERRO: llama-server não encontrado em ${LLAMA_DIR}."
  exit 1
fi

mkdir -p runtime/models
if [ ! -s "runtime/models/${MODEL_FILE}" ]; then
  echo "Baixando modelo ${MODEL_FILE} (~1,1 GB)..."
  curl -fSL -o "runtime/models/${MODEL_FILE}.part" "$MODEL_URL"
  mv "runtime/models/${MODEL_FILE}.part" "runtime/models/${MODEL_FILE}"
fi

echo "Runtime e modelo prontos:"
echo "  ${LLAMA_DIR}/llama-server"
echo "  runtime/models/${MODEL_FILE}"
echo "Inicie com: npm run local:start"
