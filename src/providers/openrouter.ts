// Adaptador OpenRouter API. Aceita somente modelos :free com preço zero.

import { maskSecret, ProviderError } from '../core/errors.ts';
import {
  createDeadline,
  extractErrorMessage,
  httpFetch,
  readJsonSafely,
  toTransportError,
} from '../core/http.ts';
import {
  assertFreeModel,
  listModels as catalogList,
  syncRemoteModels,
} from '../core/registry.ts';
import type {
  AuthProbeResult,
  CompletionRequest,
  DeltaHandler,
  ModelInfo,
  ProviderAdapter,
  ProviderCompletion,
  RateLimitInfo,
  TaskType,
} from '../core/types.ts';
import { openAiCompatibleComplete } from './openai-compat.ts';

const BASE_URL = 'https://openrouter.ai/api/v1';
const EXTRA_HEADERS = {
  'HTTP-Referer': 'https://eidra.local',
  'X-Title': 'EIDRA',
};

function tierFromId(id: string): 1 | 2 | 3 {
  const lower = id.toLowerCase();
  if (/(ultra|550b|671b|405b|253b|123b|120b|70b)/.test(lower)) return 3;
  if (/(27b|30b|31b|26b|32b|20b|flint|lightning|super|qwq)/.test(lower)) return 2;
  return 1;
}

function latencyFromId(id: string): 'low' | 'medium' | 'high' {
  const lower = id.toLowerCase();
  if (/(1\.7b|lfm|lightning|flash|mini|small|flint)/.test(lower)) return 'low';
  if (/(ultra|550b|70b|120b|405b)/.test(lower)) return 'medium';
  return 'medium';
}

function strengthsFromId(id: string): TaskType[] {
  const lower = id.toLowerCase();
  if (/(flint|toolcall|code|coder|devstral|qwen.*coder)/.test(lower)) return ['codigo', 'analise', 'plano'];
  if (/(vl|omni|vision)/.test(lower)) return ['analise'];
  if (/(ultra|550b|405b|120b|70b)/.test(lower)) return ['analise', 'plano', 'criativo', 'codigo'];
  if (/(lightning|super|nemotron|glm)/.test(lower)) return ['resumo', 'extracao', 'traducao', 'analise'];
  return ['conversa', 'simples'];
}

/** Converte um item de GET /api/v1/models em ModelInfo, somente se gratuito. */
export function mapOpenRouterModel(raw: Record<string, unknown>): ModelInfo | null {
  const id = typeof raw.id === 'string' ? raw.id : '';
  if (!id) return null;
  if (!id.endsWith(':free')) return null;
  if (/toolcall/i.test(id)) return null; // exige array de tools; não é chat geral
  const pricing = (raw.pricing ?? {}) as Record<string, unknown>;
  const promptPrice = pricing.prompt !== undefined ? Number(pricing.prompt) : 0;
  const completionPrice = pricing.completion !== undefined ? Number(pricing.completion) : 0;
  if ((Number.isFinite(promptPrice) && promptPrice > 0) || (Number.isFinite(completionPrice) && completionPrice > 0)) {
    return null;
  }
  const arch = (raw.architecture ?? {}) as Record<string, unknown>;
  const inputMods = Array.isArray(arch.input_modalities) ? (arch.input_modalities as string[]) : ['text'];
  const outputMods = Array.isArray(arch.output_modalities) ? (arch.output_modalities as string[]) : ['text'];
  if (!outputMods.includes('text')) return null;
  if (outputMods.some((m) => m !== 'text')) return null;
  const params = Array.isArray(raw.supported_parameters) ? (raw.supported_parameters as string[]) : [];
  const context = typeof raw.context_length === 'number' ? raw.context_length : 8_192;
  return {
    id,
    provider: 'openrouter',
    label: typeof raw.name === 'string' && raw.name.length > 0 ? `${raw.name} (grátis)` : id,
    free: true,
    qualityTier: tierFromId(id),
    latencyHint: latencyFromId(id),
    capabilities: {
      streaming: true,
      tools: params.includes('tools'),
      json: params.includes('response_format') || params.includes('structured_outputs'),
      vision: inputMods.includes('image'),
      audio: inputMods.includes('audio'),
      maxContext: context,
      maxOutput: 4_096,
    },
    strengths: strengthsFromId(id),
  };
}

export class OpenRouterAdapter implements ProviderAdapter {
  readonly id = 'openrouter' as const;
  readonly label = 'OpenRouter API';
  private readonly apiKeyOverride?: string;
  private lastDailyFree: { remaining?: number; limit?: number } = {};

  constructor(options: { apiKey?: string } = {}) {
    this.apiKeyOverride = options.apiKey;
  }

  private get apiKey(): string | undefined {
    return this.apiKeyOverride ?? process.env.OPENROUTER_API_KEY;
  }

  configured(): boolean {
    return Boolean(this.apiKey);
  }

  keyHint(): string | null {
    return maskSecret(this.apiKey);
  }

  async listModels(): Promise<ModelInfo[]> {
    const deadline = createDeadline(undefined, 20_000);
    try {
      const headers: Record<string, string> = {};
      if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;
      const res = await httpFetch(`${BASE_URL}/models`, { headers, signal: deadline.signal });
      if (!res.ok) return catalogList('openrouter');
      const json = await readJsonSafely(res);
      const data = json && typeof json === 'object' && Array.isArray((json as Record<string, unknown>).data)
        ? ((json as Record<string, unknown>).data as Array<Record<string, unknown>>)
        : [];
      const mapped: ModelInfo[] = [];
      for (const raw of data) {
        const m = mapOpenRouterModel(raw);
        if (m) mapped.push(m);
      }
      if (mapped.length > 0) syncRemoteModels('openrouter', mapped);
    } catch {
      // mantém catálogo semente
    } finally {
      deadline.cleanup();
    }
    return catalogList('openrouter');
  }

  private async fetchKeyInfo(deadlineSignal: AbortSignal): Promise<RateLimitInfo | undefined> {
    const key = this.apiKey;
    if (!key) return undefined;
    try {
      const res = await httpFetch(`${BASE_URL}/key`, {
        headers: { authorization: `Bearer ${key}` },
        signal: deadlineSignal,
      });
      if (!res.ok) return undefined;
      const json = await readJsonSafely(res);
      const data = json && typeof json === 'object' && (json as Record<string, unknown>).data
        ? ((json as Record<string, unknown>).data as Record<string, unknown>)
        : undefined;
      if (!data) return undefined;
      const daily = (data.free_model_daily_requests ?? {}) as Record<string, unknown>;
      const limit = typeof daily.limit === 'number' ? daily.limit : undefined;
      const remaining = typeof daily.remaining === 'number' ? daily.remaining : undefined;
      const info: RateLimitInfo = {
        dailyFreeRemaining: remaining,
        dailyFreeLimit: limit,
        note: data.is_free_tier === true
          ? `Camada gratuita. Cota diária de modelos grátis: ${remaining ?? '?'}/${limit ?? '?'}.`
          : `Cota diária de modelos grátis: ${remaining ?? '?'}/${limit ?? '?'}.`,
      };
      this.lastDailyFree = { remaining, limit };
      return info;
    } catch {
      return undefined;
    }
  }

  async probeAuth(): Promise<AuthProbeResult> {
    const key = this.apiKey;
    if (!key) return { ok: false, detail: 'Chave OPENROUTER_API_KEY ausente.' };
    const started = Date.now();
    const deadline = createDeadline(undefined, 20_000);
    try {
      const res = await httpFetch(`${BASE_URL}/key`, {
        headers: { authorization: `Bearer ${key}` },
        signal: deadline.signal,
      });
      const latencyMs = Date.now() - started;
      if (!res.ok) {
        const body = await readJsonSafely(res);
        return { ok: false, detail: `HTTP ${res.status}: ${extractErrorMessage(body, 'falha na autenticação')}`, latencyMs };
      }
      const rateLimit = await this.fetchKeyInfo(deadline.signal);
      const models = await this.listModels();
      return {
        ok: models.length > 0,
        detail: `Autenticação aceita. ${models.length} modelo(s) gratuito(s) no catálogo. ${rateLimit?.note ?? ''}`.trim(),
        modelsFound: models.length,
        latencyMs,
        rateLimit,
      };
    } catch (error) {
      return { ok: false, detail: toTransportError(error, deadline, 'openrouter').message };
    } finally {
      deadline.cleanup();
    }
  }

  async complete(req: CompletionRequest, onDelta?: DeltaHandler): Promise<ProviderCompletion> {
    const key = this.apiKey;
    if (!key) {
      throw new ProviderError('config', 'Chave OPENROUTER_API_KEY ausente.', { provider: 'openrouter' });
    }
    if (!req.model.endsWith(':free')) {
      throw new ProviderError('paid_model', `O modelo "${req.model}" não é gratuito e não pode ser usado.`, {
        provider: 'openrouter',
      });
    }
    assertFreeModel('openrouter', req.model);
    const result = await openAiCompatibleComplete({
      provider: 'openrouter',
      baseUrl: BASE_URL,
      apiKey: key,
      req,
      onDelta,
      extraHeaders: EXTRA_HEADERS,
      defaultMaxTokens: 1024,
    });
    if (!result.rateLimit && (this.lastDailyFree.limit !== undefined || this.lastDailyFree.remaining !== undefined)) {
      result.rateLimit = {
        dailyFreeLimit: this.lastDailyFree.limit,
        dailyFreeRemaining: this.lastDailyFree.remaining,
      };
    }
    return result;
  }
}
