// Utilitários de teste: adaptadores simulados e respostas SSE.

import { maskSecret } from '../src/core/errors.ts';
import { listModels } from '../src/core/registry.ts';
import type {
  CompletionRequest,
  DeltaHandler,
  ProviderAdapter,
  ProviderCompletion,
  ProviderId,
} from '../src/core/types.ts';

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  local: 'EIDRA Local',
  groq: 'Groq API',
  gemini: 'Google Gemini API',
  openrouter: 'OpenRouter API',
};

export type StubBehavior = (
  req: CompletionRequest,
  onDelta?: DeltaHandler,
) => Promise<ProviderCompletion> | ProviderCompletion;

export interface StubAdapter extends ProviderAdapter {
  calls: CompletionRequest[];
  setBehavior(fn: StubBehavior): void;
}

export function stubAdapter(
  id: ProviderId,
  behavior: StubBehavior,
  options: { configured?: boolean; key?: string | null } = {},
): StubAdapter {
  const calls: CompletionRequest[] = [];
  let current = behavior;
  return {
    id,
    label: PROVIDER_LABELS[id],
    calls,
    setBehavior(fn: StubBehavior) {
      current = fn;
    },
    configured: () => options.configured ?? true,
    keyHint: () => maskSecret(options.key),
    async listModels() {
      return listModels(id);
    },
    async probeAuth() {
      return { ok: true, detail: 'stub' };
    },
    async complete(req, onDelta) {
      calls.push(req);
      return current(req, onDelta);
    },
  };
}

export function okCompletion(
  provider: ProviderId,
  model: string,
  text: string,
  extra: Partial<ProviderCompletion> = {},
): ProviderCompletion {
  return {
    text,
    provider,
    model,
    requestedModel: model,
    latencyMs: 10,
    finishReason: 'stop',
    ...extra,
  };
}

export function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

export function abortedError(): Error {
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  return err;
}

/** Fetch simulado que rejeita quando o sinal é abortado. */
export function hangingFetch(_input: unknown, init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    const signal = init?.signal;
    if (signal?.aborted) {
      reject(abortedError());
      return;
    }
    signal?.addEventListener('abort', () => reject(abortedError()), { once: true });
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
