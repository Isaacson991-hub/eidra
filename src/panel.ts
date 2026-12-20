// Painel de provedores: visão sanitizada para o frontend (nunca expõe chaves completas).

import { ProviderError, redactSecrets } from './core/errors.ts';
import type { ProviderHealth, RecentError } from './core/health.ts';
import { defaultModelFor, getModel, listModels } from './core/registry.ts';
import type { LocalRuntimeInfo, ModelCapabilities, ProviderId, RateLimitInfo } from './core/types.ts';
import { PROVIDER_IDS } from './core/types.ts';
import type { Orchestrator } from './orchestrator.ts';

export type ProviderStatus = 'ok' | 'degraded' | 'rate_limited' | 'error' | 'untested' | 'missing_key';

export interface PanelProviderView {
  id: ProviderId;
  name: string;
  configured: boolean;
  keyHint: string | null;
  status: ProviderStatus;
  available: boolean;
  activeModel: string;
  activeModelLabel: string;
  lastTest: { at: string; ok: boolean; latencyMs: number | null; error: string | null } | null;
  avgLatencyMs: number | null;
  lastLatencyMs: number | null;
  recentErrors: RecentError[];
  usage: { calls: number; successes: number; failures: number; promptTokens: number; completionTokens: number; totalTokens: number };
  limits: RateLimitInfo | null;
  cooldownMsRemaining: number;
  freeOnly: true;
  models: Array<{ id: string; label: string; capabilities: ModelCapabilities }>;
  notes: string | null;
  /** Estado do runtime de inferência local (somente provedor local). */
  runtime: LocalRuntimeInfo | null;
}

export interface PanelView {
  generatedAt: string;
  policy: { freeOnly: true; autoPaidModels: false; fallbackToPaid: false };
  providers: PanelProviderView[];
}

function statusFor(configured: boolean, health: ProviderHealth, now: number, cooling: boolean): ProviderStatus {
  if (!configured) return 'missing_key';
  if (cooling) return 'rate_limited';
  if (health.lastTestOk === false) return 'error';
  if (health.lastTestOk === true) {
    if (health.lastError) {
      const age = now - Date.parse(health.lastError.at);
      if (Number.isFinite(age) && age >= 0 && age < 60_000) return 'degraded';
    }
    return 'ok';
  }
  if (health.lastError) return 'error';
  return 'untested';
}

export function buildPanel(orchestrator: Orchestrator, now = Date.now()): PanelView {
  const providers: PanelProviderView[] = PROVIDER_IDS.map((id) => {
    const adapter = orchestrator.adapters[id];
    const health = orchestrator.health.get(id);
    const configured = adapter.configured();
    const cooling = id !== 'local' && orchestrator.health.isCoolingDown(id);
    const runtime = id === 'local' ? (adapter.runtimeInfo?.() ?? null) : null;
    const localDown = runtime !== null && (runtime.state === 'unavailable' || runtime.state === 'loading');
    const models = listModels(id).filter((m) => m.free);
    const activeId =
      health.lastModel && getModel(id, health.lastModel)?.free ? health.lastModel : defaultModelFor(id).id;
    const activeLabel = getModel(id, activeId)?.label ?? activeId;
    let status = statusFor(configured, health, now, cooling);
    if (id === 'local' && runtime !== null) {
      if (!configured) status = 'missing_key';
      else if (runtime.state === 'ok') {
        if (health.lastTestOk === false) status = 'error';
        else if (health.lastError) {
          const age = now - Date.parse(health.lastError.at);
          status = Number.isFinite(age) && age >= 0 && age < 60_000 ? 'degraded' : 'ok';
        } else status = 'ok';
      } else if (runtime.state === 'loading') status = 'error';
      else if (runtime.state === 'unavailable') status = 'error';
      else status = 'untested';
    }
    return {
      id,
      name: adapter.label,
      configured,
      keyHint: adapter.keyHint(),
      status,
      available: configured && !cooling && !localDown,
      activeModel: activeId,
      activeModelLabel: activeLabel,
      lastTest: health.lastTestAt
        ? {
            at: health.lastTestAt,
            ok: health.lastTestOk === true,
            latencyMs: health.lastTestLatencyMs,
            error: health.lastTestError,
          }
        : null,
      avgLatencyMs: health.avgLatencyMs,
      lastLatencyMs: health.lastLatencyMs,
      recentErrors: health.recentErrors.slice(0, 5).map((e) => ({
        at: e.at,
        code: e.code,
        message: redactSecrets(e.message, 160),
        ...(e.status !== undefined ? { status: e.status } : {}),
      })),
      usage: {
        calls: health.calls,
        successes: health.successes,
        failures: health.failures,
        promptTokens: health.tokens.prompt,
        completionTokens: health.tokens.completion,
        totalTokens: health.tokens.total,
      },
      limits: health.rateLimit ? { ...health.rateLimit } : null,
      cooldownMsRemaining: cooling ? orchestrator.health.cooldownRemainingMs(id) : 0,
      freeOnly: true,
      models: models.map((m) => ({
        id: m.id,
        label: m.label,
        capabilities: { ...m.capabilities },
      })),
      notes: models.find((m) => m.id === activeId)?.notes ?? null,
      runtime,
    };
  });

  return {
    generatedAt: new Date(now).toISOString(),
    policy: { freeOnly: true, autoPaidModels: false, fallbackToPaid: false },
    providers,
  };
}

export interface ConnectionTestResult {
  providerId: ProviderId;
  ok: boolean;
  model: string;
  latencyMs: number | null;
  checkedAt: string;
  replyPreview?: string;
  error?: string;
  errorCode?: string;
}

/**
 * Testa conexão, autenticação e geração mínima com o modelo gratuito ativo.
 * Usa uma única requisição curta (baixo consumo de tokens).
 */
export async function testProviderConnection(
  orchestrator: Orchestrator,
  providerId: ProviderId,
  options: { model?: string; timeoutMs?: number } = {},
): Promise<ConnectionTestResult> {
  const adapter = orchestrator.adapters[providerId];
  const checkedAt = new Date().toISOString();
  const targetModel = options.model ?? defaultModelFor(providerId).id;
  if (!adapter.configured()) {
    const error = 'Chave de API ausente no ambiente do servidor.';
    orchestrator.health.recordTest(providerId, { ok: false, latencyMs: null, error });
    return { providerId, ok: false, model: targetModel, latencyMs: null, checkedAt, error, errorCode: 'config' };
  }
  const started = Date.now();
  try {
    // Coleta limites conhecidos sem gerar tokens de chat (listagem de modelos / chave).
    try {
      const probe = await adapter.probeAuth();
      if (probe.rateLimit) orchestrator.health.recordRateLimit(providerId, probe.rateLimit);
    } catch {
      // segue para o teste de geração
    }
    const modelInfo = getModel(providerId, targetModel);
    if (!modelInfo || !modelInfo.free) {
      throw new ProviderError('paid_model', 'Somente modelos gratuitos do catálogo podem ser testados.', {
        provider: providerId,
      });
    }
    const res = await adapter.complete({
      messages: [{ role: 'user', content: 'Responda apenas: ok' }],
      model: modelInfo.id,
      maxTokens: providerId === 'local' ? 24 : 256,
      timeoutMs: options.timeoutMs ?? (providerId === 'local' ? 60_000 : 20_000),
    });
    const latencyMs = Math.max(0, Date.now() - started);
    orchestrator.health.recordSuccess(providerId, {
      latencyMs: res.latencyMs,
      model: res.model,
      usage: res.usage,
      rateLimit: res.rateLimit,
    });
    orchestrator.health.recordTest(providerId, { ok: true, latencyMs: res.latencyMs, model: res.model });
    return {
      providerId,
      ok: true,
      model: res.model,
      latencyMs: res.latencyMs,
      checkedAt,
      replyPreview: redactSecrets(res.text, 60),
    };
  } catch (error) {
    const pe =
      error instanceof ProviderError
        ? error
        : new ProviderError('network', error instanceof Error ? error.message : String(error), { provider: providerId });
    const latencyMs = Math.max(0, Date.now() - started);
    orchestrator.health.recordFailure(providerId, pe, targetModel);
    const safeError = redactSecrets(pe.message, 200);
    orchestrator.health.recordTest(providerId, {
      ok: false,
      latencyMs: pe.code === 'config' ? null : latencyMs,
      error: safeError,
    });
    return {
      providerId,
      ok: false,
      model: targetModel,
      latencyMs: pe.code === 'config' ? null : latencyMs,
      checkedAt,
      error: safeError,
      errorCode: pe.code,
    };
  }
}

/**
 * Teste de geração real no modelo local: pede uma resposta curta e mede tokens/s.
 * Também usado pelo botão "Testar geração" do painel.
 */
export async function testLocalGeneration(
  orchestrator: Orchestrator,
  options: { prompt?: string; maxTokens?: number; timeoutMs?: number } = {},
): Promise<ConnectionTestResult> {
  const adapter = orchestrator.adapters.local;
  const checkedAt = new Date().toISOString();
  const targetModel = defaultModelFor('local').id;
  if (!adapter.configured()) {
    const error = 'EIDRA Local desativado no servidor (EIDRA_LOCAL_ENABLED=0).';
    orchestrator.health.recordTest('local', { ok: false, latencyMs: null, error });
    return { providerId: 'local', ok: false, model: targetModel, latencyMs: null, checkedAt, error, errorCode: 'config' };
  }
  const prompt = (options.prompt ?? 'Explique em uma frase o que é a EIDRA e para que ela serve.').slice(0, 800);
  const started = Date.now();
  try {
    const res = await adapter.complete({
      messages: [
        { role: 'system', content: 'Você é a EIDRA. Responda em português do Brasil, de forma curta e direta.' },
        { role: 'user', content: prompt },
      ],
      model: targetModel,
      maxTokens: Math.min(160, Math.max(16, options.maxTokens ?? 96)),
      temperature: 0.3,
      timeoutMs: options.timeoutMs ?? 90_000,
    });
    const latencyMs = Math.max(0, Date.now() - started);
    orchestrator.health.recordSuccess('local', {
      latencyMs: res.latencyMs,
      model: res.model,
      usage: res.usage,
      rateLimit: res.rateLimit,
    });
    return {
      providerId: 'local',
      ok: true,
      model: res.model,
      latencyMs: res.latencyMs,
      checkedAt,
      replyPreview: redactSecrets(res.text.replace(/\s+/g, ' '), 220),
    };
  } catch (error) {
    const pe =
      error instanceof ProviderError
        ? error
        : new ProviderError('network', error instanceof Error ? error.message : String(error), { provider: 'local' });
    const latencyMs = Math.max(0, Date.now() - started);
    orchestrator.health.recordFailure('local', pe, targetModel);
    const safeError = redactSecrets(pe.message, 200);
    return {
      providerId: 'local',
      ok: false,
      model: targetModel,
      latencyMs,
      checkedAt,
      error: safeError,
      errorCode: pe.code,
    };
  }
}
