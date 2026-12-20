// Camada HTTP compartilhada: fetch injetável, prazo/cancelamento e leitura de SSE.

import { ProviderError, redactSecrets } from './errors.ts';

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const nativeFetch: FetchLike = (input, init) => fetch(input, init);
let fetchImpl: FetchLike = nativeFetch;

/** Usado apenas por testes para injetar um servidor simulado. */
export function setFetchImpl(fn: FetchLike | null): void {
  fetchImpl = fn ?? nativeFetch;
}

export function httpFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  return fetchImpl(input, init);
}

export interface Deadline {
  signal: AbortSignal;
  timedOut(): boolean;
  cancelled(): boolean;
  cleanup(): void;
}

/**
 * Cria um sinal combinado: prazo máximo + cancelamento externo.
 * O temporizador não mantém o processo vivo.
 */
export function createDeadline(externalSignal?: AbortSignal, timeoutMs = 30_000): Deadline {
  const controller = new AbortController();
  let timedOut = false;
  let cancelled = false;
  const ms = Math.max(1, timeoutMs);
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ms);
  if (typeof timer.unref === 'function') timer.unref();

  const onAbort = () => {
    cancelled = true;
    controller.abort();
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      cancelled = true;
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    cancelled: () => cancelled || Boolean(externalSignal?.aborted),
    cleanup() {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onAbort);
    },
  };
}

/** Converte falhas de fetch/leitura em ProviderError com causa correta. */
export function toTransportError(error: unknown, deadline: Deadline, provider: string): ProviderError {
  if (error instanceof ProviderError) return error;
  if (deadline.cancelled()) {
    return new ProviderError('cancelled', 'Requisição cancelada pelo usuário.', { provider });
  }
  if (deadline.timedOut()) {
    return new ProviderError('timeout', 'Tempo limite da requisição esgotado.', { provider });
  }
  const raw = error instanceof Error ? error.message : String(error);
  return new ProviderError('network', `Falha de rede: ${redactSecrets(raw, 200)}`, { provider, cause: error });
}

/**
 * Lê uma resposta text/event-stream e entrega o conteúdo de cada linha `data:`.
 * Lança erro de transporte se o sinal for abortado.
 */
export async function readSse(res: Response, onData: (data: string) => void): Promise<void> {
  if (!res.body) {
    throw new ProviderError('network', 'Resposta sem corpo para streaming.');
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const processLine = (line: string) => {
    const clean = line.endsWith('\r') ? line.slice(0, -1) : line;
    if (!clean.startsWith('data:')) return;
    const data = clean.slice(5).replace(/^ /, '');
    if (data.length > 0) onData(data);
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        processLine(line);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim().length > 0) {
      for (const line of buffer.split('\n')) processLine(line);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // já liberado
    }
  }
}

export async function readJsonSafely(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Extrai mensagem de erro legível de corpos OpenAI/Gemini. */
export function extractErrorMessage(body: unknown, fallback: string): string {
  if (typeof body === 'string') return redactSecrets(body, 300) || fallback;
  if (body && typeof body === 'object') {
    const obj = body as Record<string, unknown>;
    const err = obj.error;
    if (err && typeof err === 'object') {
      const e = err as Record<string, unknown>;
      const msg = e.message ?? e.status ?? e.type;
      if (typeof msg === 'string' && msg.length > 0) return redactSecrets(msg, 300);
    }
    if (typeof err === 'string') return redactSecrets(err, 300);
    if (typeof obj.message === 'string') return redactSecrets(obj.message, 300);
  }
  return fallback;
}

/** Extrai retryAfterMs de cabeçalhos e detalhes de erro (Gemini/OpenRouter). */
export function extractRetryAfterMs(res: Response, body: unknown): number | undefined {
  const header = res.headers.get('retry-after') ?? res.headers.get('x-ratelimit-reset-requests');
  const parsedHeader = parseRetryAfterFlexible(header);
  if (parsedHeader !== undefined) return parsedHeader;
  if (body && typeof body === 'object') {
    const obj = body as Record<string, unknown>;
    const err = obj.error as Record<string, unknown> | undefined;
    const details = err && Array.isArray(err.details) ? (err.details as Array<Record<string, unknown>>) : [];
    for (const d of details) {
      const retryDelay = d?.retryDelay;
      if (typeof d?.retryDelay === 'string') {
        const m = /^(\d+(?:\.\d+)?)s$/.exec(d.retryDelay);
        if (m) return Math.min(600_000, Math.max(1_000, Math.round(Number(m[1]) * 1000)));
      }
      if (typeof retryDelay === 'string') {
        // já tratado acima
      }
    }
  }
  return undefined;
}

function parseRetryAfterFlexible(value: string | null): number | undefined {
  if (!value) return undefined;
  // Formatos como "7.66s", "1m2.5s", "120ms"
  const msMatch = /^(\d+(?:\.\d+)?)ms$/.exec(value.trim());
  if (msMatch) return Math.max(200, Math.min(600_000, Math.round(Number(msMatch[1]))));
  if (/^\d+(\.\d+)?s$/.test(value.trim())) {
    return Math.min(600_000, Math.max(500, Math.round(Number(value.trim().slice(0, -1)) * 1000)));
  }
  if (/^\d+m/.test(value.trim())) {
    let total = 0;
    const re = /(\d+(?:\.\d+)?)(m|s)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(value))) {
      total += Number(m[1]) * (m[2] === 'm' ? 60_000 : 1000);
    }
    if (total > 0) return Math.min(600_000, Math.max(1_000, Math.round(total)));
  }
  return parseRetryAfterSimple(value);
}

function parseRetryAfterSimple(value: string): number | undefined {
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Math.min(600_000, Math.max(1_000, Math.round(Number(trimmed) * 1000)));
  }
  const date = Date.parse(trimmed);
  if (!Number.isNaN(date)) {
    return Math.min(600_000, Math.max(1_000, date - Date.now()));
  }
  return undefined;
}
