// Cliente compartilhado para APIs no formato OpenAI chat/completions.

import {
  ProviderError,
  classifyHttpStatus,
  redactSecrets,
} from '../core/errors.ts';
import {
  createDeadline,
  extractErrorMessage,
  extractRetryAfterMs,
  httpFetch,
  readJsonSafely,
  readSse,
  toTransportError,
} from '../core/http.ts';
import type {
  CompletionRequest,
  DeltaHandler,
  ProviderCompletion,
  ProviderId,
  RateLimitInfo,
  Usage,
} from '../core/types.ts';

function num(header: string | null): number | undefined {
  if (!header) return undefined;
  const n = Number(header);
  return Number.isFinite(n) ? n : undefined;
}

/** Lê cabeçalhos de limite (Groq/OpenAI-compatíveis). */
export function extractRateLimitFromHeaders(headers: Headers): RateLimitInfo | undefined {
  const info: RateLimitInfo = {};
  const limitRequests = num(headers.get('x-ratelimit-limit-requests'));
  const remainingRequests = num(headers.get('x-ratelimit-remaining-requests'));
  const resetRequests = headers.get('x-ratelimit-reset-requests') ?? undefined;
  const limitTokens = num(headers.get('x-ratelimit-limit-tokens'));
  const remainingTokens = num(headers.get('x-ratelimit-remaining-tokens'));
  const resetTokens = headers.get('x-ratelimit-reset-tokens') ?? undefined;
  if (limitRequests !== undefined) info.limitRequests = limitRequests;
  if (remainingRequests !== undefined) info.remainingRequests = remainingRequests;
  if (resetRequests) info.resetRequests = resetRequests;
  if (limitTokens !== undefined) info.limitTokens = limitTokens;
  if (remainingTokens !== undefined) info.remainingTokens = remainingTokens;
  if (resetTokens) info.resetTokens = resetTokens;
  return Object.keys(info).length > 0 ? info : undefined;
}

function mapUsage(raw: unknown): Usage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const u = raw as Record<string, unknown>;
  const prompt = typeof u.prompt_tokens === 'number' ? u.prompt_tokens : undefined;
  const completion = typeof u.completion_tokens === 'number' ? u.completion_tokens : undefined;
  const total = typeof u.total_tokens === 'number' ? u.total_tokens : undefined;
  if (prompt === undefined && completion === undefined && total === undefined) return undefined;
  return { promptTokens: prompt, completionTokens: completion, totalTokens: total };
}

export interface OpenAiCompatOptions {
  provider: ProviderId;
  baseUrl: string;
  apiKey: string;
  req: CompletionRequest;
  onDelta?: DeltaHandler;
  extraHeaders?: Record<string, string>;
  extraBody?: Record<string, unknown>;
  defaultMaxTokens?: number;
}

function errorFromStreamObject(err: Record<string, unknown>, provider: ProviderId): ProviderError {
  const codeRaw = Number(err.code ?? 0);
  const msg = redactSecrets(String(err.message ?? 'Erro durante o streaming.'), 300);
  if (codeRaw === 429) {
    return new ProviderError('rate_limit', msg, { provider, status: 429, retryAfterMs: 15_000 });
  }
  const code = codeRaw >= 400 ? classifyHttpStatus(codeRaw) : 'server';
  return new ProviderError(code, msg, { provider, status: codeRaw || undefined });
}

/**
 * Executa chat/completions (com ou sem streaming) contra um endpoint compatível com OpenAI.
 * Trata 429, erros HTTP, timeout, cancelamento e streaming SSE.
 */
export async function openAiCompatibleComplete(opts: OpenAiCompatOptions): Promise<ProviderCompletion> {
  const { provider, baseUrl, apiKey, req, onDelta } = opts;
  const started = Date.now();
  if (!apiKey) {
    throw new ProviderError('config', `Chave de API ausente para ${provider}.`, { provider });
  }
  const deadline = createDeadline(req.signal, req.timeoutMs ?? 30_000);
  const streaming = typeof onDelta === 'function';
  const body: Record<string, unknown> = {
    model: req.model,
    messages: req.messages.map((m) => {
      if (Array.isArray(m.images) && m.images.length > 0) {
        return {
          role: m.role,
          content: [
            { type: 'text', text: m.content },
            ...m.images.map((img) => ({
              type: 'image_url',
              image_url: { url: `data:${img.mime};base64,${img.dataBase64}` },
            })),
          ],
        };
      }
      return { role: m.role, content: m.content };
    }),
    stream: streaming,
    max_tokens: req.maxTokens ?? opts.defaultMaxTokens ?? 1024,
  };
  if (req.temperature !== undefined) body.temperature = req.temperature;
  if (req.json) body.response_format = { type: 'json_object' };
  if (opts.extraBody) Object.assign(body, opts.extraBody);

  try {
    const res = await httpFetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
        ...(opts.extraHeaders ?? {}),
      },
      body: JSON.stringify(body),
      signal: deadline.signal,
    });

    const rateLimit = extractRateLimitFromHeaders(res.headers);

    if (!res.ok) {
      const errBody = await readJsonSafely(res);
      const code = classifyHttpStatus(res.status);
      const message = extractErrorMessage(errBody, `HTTP ${res.status}`);
      const retryAfterMs = code === 'rate_limit'
        ? extractRetryAfterMs(res, errBody) ?? 15_000
        : extractRetryAfterMs(res, errBody);
      throw new ProviderError(code, message, {
        provider,
        status: res.status,
        retryAfterMs,
      });
    }

    if (streaming && res.body) {
      let text = '';
      let actualModel = req.model;
      let finishReason: string | undefined;
      let usage: Usage | undefined;
      let events = 0;
      let deltas = 0;
      await readSse(res, (data) => {
        if (data.trim() === '[DONE]') return;
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(data) as Record<string, unknown>;
        } catch {
          return;
        }
        if (parsed.error && typeof parsed.error === 'object') {
          throw errorFromStreamObject(parsed.error as Record<string, unknown>, provider);
        }
        events++;
        if (typeof parsed.model === 'string' && parsed.model.length > 0) actualModel = parsed.model;
        const choices = Array.isArray(parsed.choices) ? (parsed.choices as Array<Record<string, unknown>>) : [];
        const choice = choices[0];
        if (choice) {
          const delta = choice.delta as Record<string, unknown> | undefined;
          const content = delta?.content;
          if (typeof content === 'string' && content.length > 0) {
            text += content;
            deltas++;
            onDelta!(content);
          }
          if (typeof choice.finish_reason === 'string') finishReason = choice.finish_reason;
        }
        const u = mapUsage(parsed.usage);
        if (u) usage = u;
      });
      if (text.length === 0) {
        throw new ProviderError('empty_response', 'O provedor encerrou o streaming sem conteúdo.', {
          provider,
          status: 200,
        });
      }
      return {
        text,
        provider,
        model: actualModel,
        requestedModel: req.model,
        usage,
        finishReason,
        latencyMs: Date.now() - started,
        rateLimit,
        streamEvents: events,
        deltas,
      };
    }

    const json = await readJsonSafely(res);
    if (json && typeof json === 'object' && !Array.isArray(json)) {
      const obj = json as Record<string, unknown>;
      if (obj.error && typeof obj.error === 'object') {
        throw errorFromStreamObject(obj.error as Record<string, unknown>, provider);
      }
      const choices = Array.isArray(obj.choices) ? (obj.choices as Array<Record<string, unknown>>) : [];
      const choice = choices[0];
      const message = choice?.message as Record<string, unknown> | undefined;
      const content = typeof message?.content === 'string' ? message.content : '';
      if (content.length === 0) {
        throw new ProviderError('empty_response', 'O provedor respondeu sem conteúdo de texto.', {
          provider,
          status: res.status,
        });
      }
      const actualModel = typeof obj.model === 'string' && obj.model.length > 0 ? obj.model : req.model;
      return {
        text: content,
        provider,
        model: actualModel,
        requestedModel: req.model,
        usage: mapUsage(obj.usage),
        finishReason: typeof choice?.finish_reason === 'string' ? choice.finish_reason : undefined,
        latencyMs: Date.now() - started,
        rateLimit,
      };
    }
    throw new ProviderError('server', 'Resposta inválida do provedor.', { provider, status: res.status });
  } catch (error) {
    throw toTransportError(error, deadline, provider);
  } finally {
    deadline.cleanup();
  }
}
