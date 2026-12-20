// Orquestrador: roteia, aplica instruções do módulo, faz streaming, fallback,
// controle de timeout/cancelamento e telemetria sem armazenar prompts.

import { ProviderError, redactSecrets } from './core/errors.ts';
import type { AttemptSnapshot } from './core/errors.ts';
import { HealthStore } from './core/health.ts';
import { Router } from './core/router.ts';
import type { RouteInput } from './core/router.ts';
import { assertFreeModel, supportsRequirement } from './core/registry.ts';
import type {
  ChatMessage,
  Complexity,
  Modality,
  ModuleId,
  ProviderId,
  RateLimitInfo,
  RoutingMode,
  TaskType,
  Usage,
} from './core/types.ts';
import { PROVIDER_IDS } from './core/types.ts';
import { OpenRouterAdapter } from './providers/openrouter.ts';
import { GroqAdapter } from './providers/groq.ts';
import { GeminiAdapter } from './providers/gemini.ts';
import { LocalRuntimeAdapter } from './providers/local-runtime.ts';
import type { ProviderAdapter } from './core/types.ts';
import { buildModuleSystemPrompt, disclosureFor, getModule } from './modules.ts';

export interface EidraRequest {
  messages: ChatMessage[];
  mode?: RoutingMode;
  model?: string;
  moduleId?: ModuleId;
  taskType?: TaskType;
  complexity?: Complexity;
  requires?: Modality[];
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Quando definido, a resposta é entregue em partes via streaming. */
  onDelta?: (delta: string) => void;
  allowFallback?: boolean;
  maxAttempts?: number;
  accountId?: string;
  intentThreadId?: string;
  json?: boolean;
  /** Esquema JSON opcional para saída estruturada (usado no planejamento local). */
  responseSchema?: Record<string, unknown>;
  /** Ferramentas opcionais repassadas ao runtime local (quando suportado). */
  tools?: import('./core/types.ts').ToolSpec[];
  /** Contexto do app (ex.: anexos, memórias) entregue ao adaptador local. */
  context?: Record<string, unknown>;
}

export interface EidraResponse {
  text: string;
  provider: ProviderId;
  providerLabel: string;
  model: string;
  requestedMode: RoutingMode;
  routedBy: 'manual' | 'auto';
  routingReason: string;
  usedFallback: boolean;
  attempts: AttemptSnapshot[];
  latencyMs: number;
  usage?: Usage;
  finishReason?: string;
  moduleId?: ModuleId;
  moduleName?: string;
  disclosure: string | null;
  free: true;
  taskType: TaskType;
  complexity: Complexity;
  streamed: boolean;
}

export type AdapterMap = Record<ProviderId, ProviderAdapter>;

export function createDefaultAdapters(options: {
  groqApiKey?: string;
  geminiApiKey?: string;
  openrouterApiKey?: string;
} = {}): AdapterMap {
  return {
    local: new LocalRuntimeAdapter(),
    groq: new GroqAdapter({ apiKey: options.groqApiKey }),
    gemini: new GeminiAdapter({ apiKey: options.geminiApiKey }),
    openrouter: new OpenRouterAdapter({ apiKey: options.openrouterApiKey }),
  };
}

export interface OrchestratorDeps {
  adapters?: AdapterMap;
  health?: HealthStore;
  now?: () => number;
}

export class Orchestrator {
  readonly adapters: AdapterMap;
  readonly health: HealthStore;
  readonly router: Router;
  private readonly now: () => number;

  constructor(deps: OrchestratorDeps = {}) {
    this.adapters = deps.adapters ?? createDefaultAdapters();
    this.health = deps.health ?? new HealthStore({ now: deps.now });
    this.now = deps.now ?? Date.now;
    this.router = new Router({
      health: this.health,
      isConfigured: (p) => this.isConfigured(p),
      isAvailable: (p) => this.adapters[p]?.isAvailable?.(),
      now: this.now,
    });
  }

  isConfigured(provider: ProviderId): boolean {
    return Boolean(this.adapters[provider]?.configured());
  }

  /** Rota sem executar. Útil para painel e depuração. */
  plan(input: RouteInput) {
    return this.router.route(input);
  }

  async complete(req: EidraRequest): Promise<EidraResponse> {
    const startedAt = this.now();
    const decision = this.router.route({
      mode: req.mode,
      model: req.model,
      taskType: req.taskType,
      complexity: req.complexity,
      requires: req.requires,
      messages: req.messages,
      moduleId: req.moduleId,
    });
    const moduleDef = req.moduleId ? getModule(req.moduleId) : undefined;
    // Modo Local e allowFallback=false nunca saem do primeiro candidato.
    const queue = req.allowFallback === false || decision.mode === 'local'
      ? decision.candidates.slice(0, 1)
      : decision.candidates;
    const maxAttempts = Math.max(1, Math.min(queue.length, req.maxAttempts ?? 4));
    const attempts: AttemptSnapshot[] = [];
    let tried = 0;
    let lastError: ProviderError | null = null;

    for (const candidate of queue) {
      if (tried >= maxAttempts) break;
      const adapter = this.adapters[candidate.provider];
      if (!adapter || !adapter.configured()) continue;

      // Evita repetir o mesmo par provedor/modelo na mesma requisição.
      if (attempts.some((a) => a.provider === candidate.provider && a.model === candidate.model)) continue;

      if (candidate.provider !== 'local' && this.health.isCoolingDown(candidate.provider)) {
        const err = new ProviderError('rate_limit', 'Provedor em espera após limite 429.', {
          provider: candidate.provider,
          retryAfterMs: this.health.cooldownRemainingMs(candidate.provider),
        });
        attempts.push({
          provider: candidate.provider,
          model: candidate.model,
          ok: false,
          latencyMs: 0,
          errorCode: 'rate_limit',
          errorMessage: err.message,
        });
        lastError = err;
        continue;
      }

      // Defesa em profundidade: o modelo precisa ser gratuito e compatível.
      try {
        const modelInfo = assertFreeModel(candidate.provider, candidate.model);
        const missing = decision.requires.filter((r) => !supportsRequirement(modelInfo, r));
        if (missing.length > 0) {
          throw new ProviderError('unsupported', `Modelo ${modelInfo.id} não suporta: ${missing.join(', ')}.`, {
            provider: candidate.provider,
          });
        }
      } catch (error) {
        const pe = error instanceof ProviderError ? error : new ProviderError('unsupported', String(error), { provider: candidate.provider });
        attempts.push({
          provider: candidate.provider,
          model: candidate.model,
          ok: false,
          latencyMs: 0,
          errorCode: pe.code,
          errorMessage: redactSecrets(pe.message, 200),
        });
        lastError = pe;
        continue;
      }

      const messages = this.buildMessages(req.messages, moduleDef, adapter.label, candidate.model);
      const attemptStart = this.now();
      let emittedInAttempt = false;
      const onDelta = req.onDelta
        ? (delta: string) => {
            emittedInAttempt = true;
            req.onDelta!(delta);
          }
        : undefined;

      tried++;
      try {
        const result = await adapter.complete(
          {
            messages,
            model: candidate.model,
            maxTokens: req.maxTokens,
            temperature: req.temperature,
            signal: req.signal,
            timeoutMs: req.timeoutMs,
            json: req.json,
            ...(req.responseSchema ? { responseSchema: req.responseSchema } : {}),
            ...(req.tools ? { tools: req.tools } : {}),
            meta: {
              taskType: decision.taskType,
              moduleId: req.moduleId,
              complexity: decision.complexity,
              ...(req.context ? { context: req.context } : {}),
            },
          },
          onDelta,
        );
        this.health.recordSuccess(candidate.provider, {
          latencyMs: result.latencyMs,
          model: result.model,
          usage: result.usage,
          rateLimit: result.rateLimit,
        });
        if (candidate.provider === 'openrouter' && result.rateLimit) {
          // Mantém a cota diária atualizada no painel quando disponível.
          this.rememberRateLimit(candidate.provider, result.rateLimit);
        }
        attempts.push({
          provider: candidate.provider,
          model: result.model,
          ok: true,
          latencyMs: result.latencyMs,
        });
        return {
          text: result.text,
          provider: candidate.provider,
          providerLabel: adapter.label,
          model: result.model,
          requestedMode: decision.mode,
          routedBy: decision.mode === 'auto' ? 'auto' : 'manual',
          routingReason: decision.reason,
          usedFallback: attempts.length > 1,
          attempts,
          latencyMs: Math.max(0, this.now() - startedAt),
          usage: result.usage,
          finishReason: result.finishReason,
          moduleId: req.moduleId,
          moduleName: moduleDef?.name,
          disclosure: moduleDef ? disclosureFor(moduleDef.id, adapter.label, result.model) : null,
          free: true,
          taskType: decision.taskType,
          complexity: decision.complexity,
          streamed: Boolean(onDelta),
        };
      } catch (error) {
        const pe =
          error instanceof ProviderError
            ? error
            : new ProviderError('network', redactSecrets(error instanceof Error ? error.message : String(error), 200), {
                provider: candidate.provider,
              });
        const latencyMs = Math.max(0, this.now() - attemptStart);
        this.health.recordFailure(candidate.provider, pe, candidate.model);
        attempts.push({
          provider: candidate.provider,
          model: candidate.model,
          ok: false,
          latencyMs,
          errorCode: pe.code,
          errorMessage: redactSecrets(pe.message, 200),
        });
        lastError = pe;

        if (pe.code === 'cancelled') {
          throw new ProviderError('cancelled', pe.message, {
            provider: candidate.provider,
            attempts,
            partialText: pe.partialText,
          });
        }
        // Modelo pago ou recurso inválido é erro do pedido: não faz fallback.
        if (pe.code === 'paid_model') {
          throw new ProviderError(pe.code, pe.message, { provider: candidate.provider, attempts });
        }
        // Fallback só é seguro antes do primeiro pedaço do streaming.
        if (emittedInAttempt) {
          throw new ProviderError(pe.code, `Streaming interrompido após início da resposta: ${pe.message}`, {
            provider: candidate.provider,
            status: pe.status,
            attempts,
            partialText: pe.partialText,
          });
        }
        if (req.allowFallback === false) break;
      }
    }

    const code = lastError?.code ?? (decision.candidates.length === 0 ? 'unsupported' : 'unavailable');
    const message =
      lastError?.message ??
      (decision.candidates.length === 0
        ? decision.reason
        : 'Nenhum provedor gratuito conseguiu responder.');
    throw new ProviderError(code, message, {
      provider: lastError?.provider,
      status: lastError?.status,
      retryAfterMs: lastError?.retryAfterMs,
      attempts,
    });
  }

  private rememberRateLimit(provider: ProviderId, info: RateLimitInfo): void {
    if (info.dailyFreeRemaining !== undefined || info.dailyFreeLimit !== undefined) {
      this.health.recordRateLimit(provider, {
        ...(info.dailyFreeRemaining !== undefined ? { dailyFreeRemaining: info.dailyFreeRemaining } : {}),
        ...(info.dailyFreeLimit !== undefined ? { dailyFreeLimit: info.dailyFreeLimit } : {}),
      });
    }
  }

  private buildMessages(
    base: ChatMessage[],
    moduleDef: { id: ModuleId } | undefined,
    providerLabel: string,
    model: string,
  ): ChatMessage[] {
    if (!moduleDef) return base.map((m) => ({ ...m }));
    const modulePrompt = buildModuleSystemPrompt(moduleDef.id, providerLabel, model);
    const existingSystem = base.filter((m) => m.role === 'system').map((m) => m.content);
    const rest = base.filter((m) => m.role !== 'system').map((m) => ({ ...m }));
    return [
      { role: 'system', content: [modulePrompt, ...existingSystem].join('\n\n') },
      ...rest,
    ];
  }
}

export { PROVIDER_IDS };
