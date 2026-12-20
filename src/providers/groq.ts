// Adaptador Groq API (compatível com OpenAI).

import { maskSecret, ProviderError } from '../core/errors.ts';
import {
  createDeadline,
  extractErrorMessage,
  httpFetch,
  readJsonSafely,
  toTransportError,
} from '../core/http.ts';
import {
  GROQ_SEED_MODELS,
  assertFreeModel,
  listModels as catalogList,
  mergeRemoteModels,
} from '../core/registry.ts';
import type {
  AuthProbeResult,
  CompletionRequest,
  DeltaHandler,
  ModelInfo,
  ProviderAdapter,
  ProviderCompletion,
} from '../core/types.ts';
import { extractRateLimitFromHeaders, openAiCompatibleComplete } from './openai-compat.ts';

const BASE_URL = 'https://api.groq.com/openai/v1';
// Modelos de chat gratuitos da Groq realmente disponíveis (vistos em GET /models).
const CHAT_MODEL_IDS = new Set(GROQ_SEED_MODELS.map((m) => m.id));

export class GroqAdapter implements ProviderAdapter {
  readonly id = 'groq' as const;
  readonly label = 'Groq API';
  private readonly apiKeyOverride?: string;

  constructor(options: { apiKey?: string } = {}) {
    this.apiKeyOverride = options.apiKey;
  }

  private get apiKey(): string | undefined {
    return this.apiKeyOverride ?? process.env.GROQ_API_KEY;
  }

  configured(): boolean {
    return Boolean(this.apiKey);
  }

  keyHint(): string | null {
    return maskSecret(this.apiKey);
  }

  async listModels(): Promise<ModelInfo[]> {
    const key = this.apiKey;
    if (!key) return catalogList('groq');
    const deadline = createDeadline(undefined, 15_000);
    try {
      const res = await httpFetch(`${BASE_URL}/models`, {
        headers: { authorization: `Bearer ${key}` },
        signal: deadline.signal,
      });
      if (!res.ok) return catalogList('groq');
      const json = await readJsonSafely(res);
      const data = json && typeof json === 'object' && Array.isArray((json as Record<string, unknown>).data)
        ? ((json as Record<string, unknown>).data as Array<Record<string, unknown>>)
        : [];
      const enriched: ModelInfo[] = [];
      for (const raw of data) {
        const id = typeof raw.id === 'string' ? raw.id : '';
        if (!CHAT_MODEL_IDS.has(id)) continue;
        const seed = GROQ_SEED_MODELS.find((m) => m.id === id)!;
        const ctx = typeof raw.context_length === 'number' ? raw.context_length : seed.capabilities.maxContext;
        const maxOut = typeof raw.max_output_length === 'number' ? raw.max_output_length : seed.capabilities.maxOutput;
        const features = Array.isArray(raw.supported_features) ? (raw.supported_features as string[]) : [];
        const inputMods = Array.isArray(raw.input_modalities) ? (raw.input_modalities as string[]) : [];
        enriched.push({
          ...seed,
          capabilities: {
            ...seed.capabilities,
            maxContext: ctx,
            maxOutput: maxOut,
            tools: features.includes('tools'),
            json: features.includes('json_mode') || features.includes('structured_outputs'),
            vision: inputMods.includes('image'),
          },
        });
      }
      if (enriched.length > 0) mergeRemoteModels('groq', enriched);
    } catch {
      // Mantém o catálogo local em caso de falha de rede.
    } finally {
      deadline.cleanup();
    }
    return catalogList('groq');
  }

  async probeAuth(): Promise<AuthProbeResult> {
    const key = this.apiKey;
    if (!key) return { ok: false, detail: 'Chave GROQ_API_KEY ausente.' };
    const started = Date.now();
    const deadline = createDeadline(undefined, 15_000);
    try {
      const res = await httpFetch(`${BASE_URL}/models`, {
        headers: { authorization: `Bearer ${key}` },
        signal: deadline.signal,
      });
      const latencyMs = Date.now() - started;
      const rateLimit = extractRateLimitFromHeaders(res.headers);
      if (!res.ok) {
        const body = await readJsonSafely(res);
        return {
          ok: false,
          detail: `HTTP ${res.status}: ${extractErrorMessage(body, 'falha ao listar modelos')}`,
          latencyMs,
          rateLimit,
        };
      }
      const json = await readJsonSafely(res);
      const data = json && typeof json === 'object' && Array.isArray((json as Record<string, unknown>).data)
        ? ((json as Record<string, unknown>).data as Array<Record<string, unknown>>)
        : [];
      const chatCount = data.filter((m) => typeof m.id === 'string' && CHAT_MODEL_IDS.has(m.id)).length;
      return {
        ok: chatCount > 0,
        detail: chatCount > 0
          ? `Autenticação aceita. ${chatCount} modelo(s) de chat gratuito disponíveis.`
          : 'Autenticação aceita, mas nenhum modelo de chat do catálogo foi encontrado.',
        modelsFound: chatCount,
        latencyMs,
        rateLimit,
      };
    } catch (error) {
      return { ok: false, detail: toTransportError(error, deadline, 'groq').message };
    } finally {
      deadline.cleanup();
    }
  }

  async complete(req: CompletionRequest, onDelta?: DeltaHandler): Promise<ProviderCompletion> {
    const key = this.apiKey;
    if (!key) {
      throw new ProviderError('config', 'Chave GROQ_API_KEY ausente.', { provider: 'groq' });
    }
    const model = assertFreeModel('groq', req.model);
    const isReasoning = model.id.startsWith('openai/gpt-oss');
    return openAiCompatibleComplete({
      provider: 'groq',
      baseUrl: BASE_URL,
      apiKey: key,
      req,
      onDelta,
      extraBody: isReasoning ? { reasoning_effort: 'low' } : undefined,
      defaultMaxTokens: 1024,
    });
  }
}
