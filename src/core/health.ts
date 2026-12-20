// Telemetria de provedores. Armazena somente metadados; nunca prompts ou respostas.

import { ProviderError, redactSecrets } from './errors.ts';
import type { ProviderId, RateLimitInfo, Usage } from './types.ts';
import { PROVIDER_IDS } from './types.ts';

export interface RecentError {
  at: string;
  code: string;
  message: string;
  status?: number;
}

export interface ProviderHealth {
  calls: number;
  successes: number;
  failures: number;
  avgLatencyMs: number | null;
  lastLatencyMs: number | null;
  lastModel: string | null;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestLatencyMs: number | null;
  lastTestError: string | null;
  lastError: RecentError | null;
  recentErrors: RecentError[];
  cooldownUntil: number;
  rateLimit: RateLimitInfo | null;
  tokens: { prompt: number; completion: number; total: number };
  updatedAt: string | null;
}

function emptyHealth(): ProviderHealth {
  return {
    calls: 0,
    successes: 0,
    failures: 0,
    avgLatencyMs: null,
    lastLatencyMs: null,
    lastModel: null,
    lastTestAt: null,
    lastTestOk: null,
    lastTestLatencyMs: null,
    lastTestError: null,
    lastError: null,
    recentErrors: [],
    cooldownUntil: 0,
    rateLimit: null,
    tokens: { prompt: 0, completion: 0, total: 0 },
    updatedAt: null,
  };
}

const MAX_RECENT_ERRORS = 8;

export class HealthStore {
  private state = new Map<ProviderId, ProviderHealth>();
  private readonly now: () => number;

  constructor(options: { now?: () => number } = {}) {
    this.now = options.now ?? Date.now;
    for (const id of PROVIDER_IDS) this.state.set(id, emptyHealth());
  }

  private ensure(provider: ProviderId): ProviderHealth {
    let h = this.state.get(provider);
    if (!h) {
      h = emptyHealth();
      this.state.set(provider, h);
    }
    return h;
  }

  recordSuccess(
    provider: ProviderId,
    info: { latencyMs: number; model: string; usage?: Usage; rateLimit?: RateLimitInfo },
  ): void {
    const h = this.ensure(provider);
    h.calls++;
    h.successes++;
    h.lastLatencyMs = info.latencyMs;
    h.avgLatencyMs =
      h.avgLatencyMs === null ? info.latencyMs : Math.round(h.avgLatencyMs * 0.7 + info.latencyMs * 0.3);
    h.lastModel = info.model;
    h.cooldownUntil = 0;
    if (info.rateLimit) this.mergeRateLimit(h, info.rateLimit);
    if (info.usage) {
      h.tokens.prompt += info.usage.promptTokens ?? 0;
      h.tokens.completion += info.usage.completionTokens ?? 0;
      h.tokens.total +=
        info.usage.totalTokens ?? (info.usage.promptTokens ?? 0) + (info.usage.completionTokens ?? 0);
    }
    h.updatedAt = new Date(this.now()).toISOString();
  }

  recordFailure(provider: ProviderId, error: ProviderError, model?: string): void {
    const h = this.ensure(provider);
    h.calls++;
    h.failures++;
    const at = this.now();
    const message = redactSecrets(error.message, 200);
    const entry: RecentError = {
      at: new Date(at).toISOString(),
      code: error.code,
      message,
      ...(error.status !== undefined ? { status: error.status } : {}),
    };
    h.lastError = entry;
    h.recentErrors = [entry, ...h.recentErrors].slice(0, MAX_RECENT_ERRORS);
    if (model) h.lastModel = model;
    if (error.code === 'rate_limit') {
      const wait = Math.min(600_000, Math.max(1_000, error.retryAfterMs ?? 15_000));
      h.cooldownUntil = at + wait;
      const rl: RateLimitInfo = { ...(h.rateLimit ?? {}) };
      if (rl.remainingRequests !== undefined) rl.remainingRequests = 0;
      if (rl.dailyFreeRemaining !== undefined && rl.dailyFreeRemaining > 0) rl.dailyFreeRemaining = 0;
      rl.note = `Limite 429 detectado. Próxima tentativa após ${new Date(h.cooldownUntil).toISOString()}.`;
      h.rateLimit = rl;
    }
    h.updatedAt = new Date(at).toISOString();
  }

  recordTest(
    provider: ProviderId,
    result: { ok: boolean; latencyMs: number | null; model?: string; error?: string | null },
  ): void {
    const h = this.ensure(provider);
    h.lastTestAt = new Date(this.now()).toISOString();
    h.lastTestOk = result.ok;
    h.lastTestLatencyMs = result.latencyMs;
    h.lastTestError = result.error ? redactSecrets(result.error, 200) : null;
    if (result.ok && result.model) h.lastModel = result.model;
    h.updatedAt = h.lastTestAt;
  }

  recordRateLimit(provider: ProviderId, info: RateLimitInfo): void {
    const h = this.ensure(provider);
    this.mergeRateLimit(h, info);
    h.updatedAt = new Date(this.now()).toISOString();
  }

  private mergeRateLimit(h: ProviderHealth, info: RateLimitInfo): void {
    const merged: RateLimitInfo = { ...(h.rateLimit ?? {}), ...info };
    // Não apaga a cota diária conhecida quando a resposta não a informa.
    if (info.dailyFreeRemaining === undefined && h.rateLimit?.dailyFreeRemaining !== undefined) {
      merged.dailyFreeRemaining = h.rateLimit.dailyFreeRemaining;
    }
    if (info.dailyFreeLimit === undefined && h.rateLimit?.dailyFreeLimit !== undefined) {
      merged.dailyFreeLimit = h.rateLimit.dailyFreeLimit;
    }
    h.rateLimit = merged;
  }

  isCoolingDown(provider: ProviderId): boolean {
    return this.ensure(provider).cooldownUntil > this.now();
  }

  cooldownRemainingMs(provider: ProviderId): number {
    return Math.max(0, this.ensure(provider).cooldownUntil - this.now());
  }

  get(provider: ProviderId): ProviderHealth {
    const h = this.ensure(provider);
    return {
      ...h,
      recentErrors: [...h.recentErrors],
      tokens: { ...h.tokens },
      rateLimit: h.rateLimit ? { ...h.rateLimit } : null,
      lastError: h.lastError ? { ...h.lastError } : null,
    };
  }

  reset(): void {
    for (const id of PROVIDER_IDS) this.state.set(id, emptyHealth());
  }
}
