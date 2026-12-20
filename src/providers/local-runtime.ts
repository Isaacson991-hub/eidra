// EIDRA Local generativo: llama-server (llama.cpp) compatível com OpenAI.
// Inferência real no servidor próprio, sem chave de API obrigatória e sem nuvem.
// O runtime deve escutar somente em loopback/rede privada; a EIDRA só o acessa pelo servidor.

import { ProviderError, redactSecrets } from '../core/errors.ts';
import {
  createDeadline,
  extractErrorMessage,
  httpFetch,
  readJsonSafely,
  readSse,
  toTransportError,
} from '../core/http.ts';
import { LOCAL_MODEL } from '../core/registry.ts';
import type {
  AuthProbeResult,
  CompletionRequest,
  DeltaHandler,
  LocalRuntimeInfo,
  ModelInfo,
  ProviderAdapter,
  ProviderCompletion,
  ToolCall,
  ToolSpec,
  Usage,
} from '../core/types.ts';

export interface LocalRuntimeConfig {
  enabled: boolean;
  baseUrl: string;
  apiKey: string | null;
  modelAlias: string;
  timeoutMs: number;
  maxTokens: number;
  maxConcurrency: number;
}

function envInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function localRuntimeConfigFromEnv(env: NodeJS.ProcessEnv = process.env): LocalRuntimeConfig {
  const enabledRaw = (env.EIDRA_LOCAL_ENABLED ?? '1').trim().toLowerCase();
  const enabled = !['0', 'false', 'off', 'no'].includes(enabledRaw);
  const rawUrl = (env.EIDRA_LOCAL_URL ?? 'http://127.0.0.1:8080').trim();
  const baseUrl = rawUrl.replace(/\/+$/, '');
  return {
    enabled,
    baseUrl,
    apiKey: env.EIDRA_LOCAL_API_KEY?.trim() || null,
    modelAlias: (env.EIDRA_LOCAL_MODEL ?? LOCAL_MODEL.id).trim() || LOCAL_MODEL.id,
    timeoutMs: envInt(env.EIDRA_LOCAL_TIMEOUT_MS, 100_000, 5_000, 240_000),
    maxTokens: envInt(env.EIDRA_LOCAL_MAX_TOKENS, 768, 32, 4096),
    maxConcurrency: envInt(env.EIDRA_LOCAL_MAX_CONCURRENCY, 1, 1, 4),
  };
}

/** Remove credenciais e query string antes de expor a URL no painel. */
export function sanitizeLocalBaseUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.username = '';
    url.password = '';
    url.search = '';
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  } catch {
    return raw.split('?')[0].replace(/\/+$/, '');
  }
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

function mapToolCalls(raw: unknown): ToolCall[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const calls: ToolCall[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const fn = (obj.function ?? {}) as Record<string, unknown>;
    const name = typeof fn.name === 'string' ? fn.name : '';
    if (!name) continue;
    const args =
      typeof fn.arguments === 'string'
        ? fn.arguments
        : fn.arguments !== undefined
          ? JSON.stringify(fn.arguments)
          : '{}';
    calls.push({ ...(typeof obj.id === 'string' ? { id: obj.id } : {}), name, arguments: args });
  }
  return calls.length > 0 ? calls : undefined;
}

function errorFromStreamObject(err: Record<string, unknown>): ProviderError {
  const codeRaw = Number(err.code ?? 0);
  const msg = redactSecrets(String(err.message ?? 'Erro durante o streaming local.'), 300);
  if (codeRaw === 429) return new ProviderError('rate_limit', msg, { provider: 'local', status: 429, retryAfterMs: 2_000 });
  if (codeRaw === 503 || /loading/i.test(msg)) {
    return new ProviderError('unavailable', msg, { provider: 'local', status: codeRaw || 503, retryAfterMs: 3_000 });
  }
  const status = codeRaw >= 400 ? codeRaw : 500;
  return new ProviderError(status === 404 ? 'not_found' : 'server', msg, { provider: 'local', status });
}

interface SlotWaiter {
  resolve: () => void;
  reject: (error: Error) => void;
  cleanup: () => void;
}

interface ParsedProps {
  modelAlias: string | null;
  loadedModel: string | null;
  version: string | null;
  contextSize: number | null;
  totalSlots: number | null;
  temperature: number | null;
}

function parseProps(body: unknown): ParsedProps {
  const empty: ParsedProps = {
    modelAlias: null,
    loadedModel: null,
    version: null,
    contextSize: null,
    totalSlots: null,
    temperature: null,
  };
  if (!body || typeof body !== 'object') return empty;
  const obj = body as Record<string, unknown>;
  const path = typeof obj.model_path === 'string' ? obj.model_path : null;
  const loadedModel = path ? path.split(/[\\/]/).pop() || path : null;
  const generation = (obj.default_generation_settings ?? {}) as Record<string, unknown>;
  const params = (generation.params ?? {}) as Record<string, unknown>;
  const nCtx = typeof generation.n_ctx === 'number' ? generation.n_ctx : null;
  return {
    modelAlias: typeof obj.model_alias === 'string' ? obj.model_alias : null,
    loadedModel,
    version: typeof obj.build_info === 'string' ? obj.build_info : null,
    contextSize: nCtx,
    totalSlots: typeof obj.total_slots === 'number' ? obj.total_slots : null,
    temperature: typeof params.temperature === 'number' ? Math.round(params.temperature * 100) / 100 : null,
  };
}

function buildDefaultInfo(config: LocalRuntimeConfig): LocalRuntimeInfo {
  return {
    runtime: 'llama.cpp',
    state: 'unknown',
    baseUrl: sanitizeLocalBaseUrl(config.baseUrl),
    enabled: config.enabled,
    loadedModel: null,
    modelAlias: config.modelAlias,
    version: null,
    contextSize: null,
    totalSlots: null,
    maxConcurrency: config.maxConcurrency,
    maxTokens: config.maxTokens,
    timeoutMs: config.timeoutMs,
    temperature: null,
    memoryUsedMb: null,
    tokensPerSecond: null,
    promptTokensPerSecond: null,
    lastGeneration: null,
    lastProbeAt: null,
    lastProbeOk: null,
    lastProbeError: null,
    apiKeyConfigured: Boolean(config.apiKey),
  };
}

/**
 * Adaptador do modelo local generativo (llama.cpp / llama-server).
 * Não usa serviços externos. O endpoint deve ser loopback ou rede privada do servidor.
 */
export class LocalRuntimeAdapter implements ProviderAdapter {
  readonly id = 'local' as const;
  readonly label = 'EIDRA Local';
  readonly config: LocalRuntimeConfig;
  private available: boolean | undefined = undefined;
  private snapshot: LocalRuntimeInfo;
  private active = 0;
  private readonly waiters: SlotWaiter[] = [];

  constructor(options: { config?: Partial<LocalRuntimeConfig> } = {}) {
    const base = localRuntimeConfigFromEnv();
    this.config = {
      ...base,
      ...(options.config ?? {}),
      baseUrl: (options.config?.baseUrl ?? base.baseUrl).replace(/\/+$/, ''),
    };
    this.snapshot = buildDefaultInfo(this.config);
  }

  configured(): boolean {
    return this.config.enabled;
  }

  keyHint(): string | null {
    return null;
  }

  isAvailable(): boolean | undefined {
    return this.available;
  }

  runtimeInfo(): LocalRuntimeInfo {
    return {
      ...this.snapshot,
      enabled: this.config.enabled,
      maxConcurrency: this.config.maxConcurrency,
      maxTokens: this.config.maxTokens,
      timeoutMs: this.config.timeoutMs,
      lastGeneration: this.snapshot.lastGeneration ? { ...this.snapshot.lastGeneration } : null,
    };
  }

  async listModels(): Promise<ModelInfo[]> {
    return [LOCAL_MODEL];
  }

  /** Consulta /health e /props do runtime para atualizar o estado do painel e do roteador. */
  async refreshRuntime(markProbe = false): Promise<void> {
    const started = Date.now();
    const probeAt = new Date().toISOString();
    if (!this.config.enabled) {
      this.available = false;
      this.snapshot = { ...this.snapshot, state: 'unavailable' };
      if (markProbe) {
        this.snapshot = {
          ...this.snapshot,
          lastProbeAt: probeAt,
          lastProbeOk: false,
          lastProbeError: 'EIDRA Local desativado no servidor (EIDRA_LOCAL_ENABLED=0).',
        };
      }
      return;
    }
    const headers: Record<string, string> = {};
    if (this.config.apiKey) headers.authorization = `Bearer ${this.config.apiKey}`;
    let state: LocalRuntimeInfo['state'] = 'unavailable';
    let probeError: string | null = null;
    let parsed: ParsedProps | null = null;
    try {
      const [healthRes, propsRes] = await Promise.all([
        httpFetch(`${this.config.baseUrl}/health`, { headers, signal: AbortSignal.timeout(3_000) }),
        httpFetch(`${this.config.baseUrl}/props`, { headers, signal: AbortSignal.timeout(3_000) }),
      ]);
      const propsBody = propsRes.ok ? await readJsonSafely(propsRes) : null;
      if (propsRes.ok) parsed = parseProps(propsBody);
      if (healthRes.ok) state = 'ok';
      else if (healthRes.status === 503) {
        state = 'loading';
        probeError = 'O runtime local ainda está carregando o modelo.';
      } else {
        probeError = `Runtime local respondeu HTTP ${healthRes.status}.`;
      }
      if (state === 'ok' && !propsRes.ok) {
        probeError = `Runtime local sem /props (HTTP ${propsRes.status}).`;
        state = 'unavailable';
      }
      if (state === 'ok' && !this.config.apiKey) {
        // ok
      }
    } catch (error) {
      probeError = `Runtime local indisponível em ${sanitizeLocalBaseUrl(this.config.baseUrl)}.`;
      state = 'unavailable';
      void error;
    }
    this.available = state === 'ok';
    const current = this.snapshot;
    this.snapshot = {
      ...current,
      state,
      baseUrl: sanitizeLocalBaseUrl(this.config.baseUrl),
      modelAlias: parsed?.modelAlias ?? this.config.modelAlias ?? current.modelAlias,
      loadedModel: parsed?.loadedModel ?? current.loadedModel,
      version: parsed?.version ?? current.version,
      contextSize: parsed?.contextSize ?? current.contextSize,
      totalSlots: parsed?.totalSlots ?? current.totalSlots,
      temperature: parsed?.temperature ?? current.temperature,
      apiKeyConfigured: Boolean(this.config.apiKey),
      ...(markProbe
        ? {
            lastProbeAt: probeAt,
            lastProbeOk: state === 'ok',
            lastProbeError: state === 'ok' ? null : redactSecrets(probeError ?? 'Runtime local indisponível.', 200),
          }
        : {}),
    };
    void started;
  }

  async probeAuth(): Promise<AuthProbeResult> {
    const started = Date.now();
    await this.refreshRuntime(true);
    const info = this.snapshot;
    if (info.state === 'ok') {
      return {
        ok: true,
        detail: `Runtime llama.cpp ativo em ${info.baseUrl} com ${info.loadedModel ?? info.modelAlias ?? 'modelo local'}.`,
        modelsFound: 1,
        latencyMs: Date.now() - started,
        rateLimit: { note: 'Modelo local próprio: não usa cota nem chave de API externa.' },
      };
    }
    return {
      ok: false,
      detail:
        info.state === 'loading'
          ? 'O modelo local está carregando. Aguarde alguns segundos.'
          : `Runtime local indisponível em ${info.baseUrl}. Inicie com "npm run local:start".`,
      modelsFound: 0,
      latencyMs: Date.now() - started,
    };
  }

  private async acquireSlot(signal: AbortSignal | undefined, timeoutMs: number): Promise<() => void> {
    if (signal?.aborted) {
      throw new ProviderError('cancelled', 'Requisição cancelada pelo usuário.', { provider: 'local' });
    }
    if (this.active < this.config.maxConcurrency) {
      this.active += 1;
      return () => this.releaseSlot();
    }
    return new Promise<() => void>((resolve, reject) => {
      const waiter: SlotWaiter = {
        resolve: () => {
          waiter.cleanup();
          resolve(() => this.releaseSlot());
        },
        reject: (error) => {
          waiter.cleanup();
          reject(error);
        },
        cleanup: () => undefined,
      };
      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(waiter);
        if (idx >= 0) this.waiters.splice(idx, 1);
        waiter.reject(new ProviderError('timeout', 'Todos os espaços de inferência local estão ocupados. Tente novamente.', { provider: 'local' }));
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
      const onAbort = () => {
        const idx = this.waiters.indexOf(waiter);
        if (idx >= 0) this.waiters.splice(idx, 1);
        waiter.reject(new ProviderError('cancelled', 'Requisição cancelada pelo usuário.', { provider: 'local' }));
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      waiter.cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      };
      this.waiters.push(waiter);
    });
  }

  private releaseSlot(): void {
    const next = this.waiters.shift();
    if (next) {
      next.resolve();
      return;
    }
    this.active = Math.max(0, this.active - 1);
  }

  async complete(req: CompletionRequest, onDelta?: DeltaHandler): Promise<ProviderCompletion> {
    try {
      return await this.completeOnce(req, onDelta);
    } catch (error) {
      // O modelo pequeno pode encerrar sem conteúdo em prompts conflitantes; tenta uma vez de novo.
      if (error instanceof ProviderError && error.code === 'empty_response' && !req.signal?.aborted) {
        const temperature = typeof req.temperature === 'number' ? Math.min(1.2, req.temperature + 0.1) : 0.8;
        return this.completeOnce({ ...req, temperature }, onDelta);
      }
      throw error;
    }
  }

  private async completeOnce(req: CompletionRequest, onDelta?: DeltaHandler): Promise<ProviderCompletion> {
    if (!this.config.enabled) {
      throw new ProviderError('config', 'O EIDRA Local está desativado no servidor (EIDRA_LOCAL_ENABLED=0).', { provider: 'local' });
    }
    if (req.signal?.aborted) {
      throw new ProviderError('cancelled', 'Requisição cancelada pelo usuário.', { provider: 'local' });
    }
    const allowedModels = new Set([LOCAL_MODEL.id, this.config.modelAlias].filter(Boolean));
    if (!allowedModels.has(req.model) && req.model !== 'local') {
      throw new ProviderError('not_found', `Modelo "${req.model}" não está no catálogo de local.`, { provider: 'local' });
    }
    if (req.messages.some((m) => Array.isArray(m.images) && m.images.length > 0)) {
      throw new ProviderError('unsupported', 'O modelo local desta instalação não processa imagens. Use um provedor com visão para isso.', {
        provider: 'local',
      });
    }

    const timeoutMs = req.timeoutMs ?? this.config.timeoutMs;
    const started = Date.now();
    let text = '';
    let release: (() => void) | null = null;
    let deadline: ReturnType<typeof createDeadline> | null = null;
    try {
      release = await this.acquireSlot(req.signal, timeoutMs);
      deadline = createDeadline(req.signal, timeoutMs);
      const streaming = typeof onDelta === 'function';
      const maxTokens = Math.max(1, Math.min(req.maxTokens ?? this.config.maxTokens, this.config.maxTokens));
      const temperature =
        typeof req.temperature === 'number' && Number.isFinite(req.temperature)
          ? Math.min(1.5, Math.max(0, req.temperature))
          : 0.7;
      const body: Record<string, unknown> = {
        model: this.config.modelAlias || 'local',
        messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
        stream: streaming,
        max_tokens: maxTokens,
        temperature,
      };
      if (streaming) body.stream_options = { include_usage: true };
      if (req.json) {
        body.response_format = req.responseSchema
          ? { type: 'json_schema', json_schema: { name: 'eidra_response', strict: true, schema: req.responseSchema } }
          : { type: 'json_object' };
      }
      if (req.tools && req.tools.length > 0) {
        body.tools = req.tools as ToolSpec[];
        body.tool_choice = 'auto';
      }
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (this.config.apiKey) headers.authorization = `Bearer ${this.config.apiKey}`;

      let res: Response;
      try {
        res = await httpFetch(`${this.config.baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: deadline.signal,
        });
      } catch (error) {
        if (deadline.cancelled()) {
          throw new ProviderError('cancelled', 'Requisição cancelada pelo usuário.', { provider: 'local' });
        }
        if (deadline.timedOut()) {
          throw new ProviderError('timeout', 'O modelo local excedeu o tempo limite.', { provider: 'local' });
        }
        this.available = false;
        this.snapshot = {
          ...this.snapshot,
          state: 'unavailable',
          baseUrl: sanitizeLocalBaseUrl(this.config.baseUrl),
          lastProbeAt: new Date().toISOString(),
          lastProbeOk: false,
          lastProbeError: `Runtime local indisponível em ${sanitizeLocalBaseUrl(this.config.baseUrl)}.`,
        };
        throw new ProviderError(
          'unavailable',
          `EIDRA Local indisponível em ${sanitizeLocalBaseUrl(this.config.baseUrl)}. Inicie o runtime local (npm run local:start) e tente novamente.`,
          { provider: 'local', cause: error },
        );
      }

      if (!res.ok) {
        const errBody = await readJsonSafely(res);
        const rawMessage = extractErrorMessage(errBody, `HTTP ${res.status}`);
        const message =
          res.status === 503 || /loading/i.test(rawMessage)
            ? 'O runtime local está carregando o modelo ou sem espaço livre. Aguarde e tente novamente.'
            : res.status === 401 || res.status === 403
              ? 'O runtime local recusou a autenticação configurada (verifique EIDRA_LOCAL_API_KEY).'
              : res.status === 404
                ? 'Modelo não encontrado no runtime local. Verifique EIDRA_LOCAL_MODEL.'
                : rawMessage;
        const code =
          res.status === 503 || /loading/i.test(rawMessage)
            ? 'unavailable'
            : res.status === 401 || res.status === 403
              ? 'auth'
              : res.status === 404
                ? 'not_found'
                : res.status === 429
                  ? 'rate_limit'
                  : res.status >= 500
                    ? 'server'
                    : 'bad_request';
        if (code === 'unavailable') {
          this.available = false;
          this.snapshot = { ...this.snapshot, state: 'loading' };
        }
        throw new ProviderError(code, redactSecrets(message, 240), {
          provider: 'local',
          status: res.status,
          ...(code === 'unavailable' ? { retryAfterMs: 3_000 } : {}),
        });
      }

      let usage: Usage | undefined;
      let finishReason: string | undefined;
      let toolCalls: ToolCall[] | undefined;
      let timings: Record<string, unknown> | undefined;
      let streamEvents = 0;
      let deltas = 0;
      let actualModel = this.config.modelAlias || LOCAL_MODEL.id;

      if (streaming && res.body) {
        const pendingCalls = new Map<number, { id?: string; name: string; arguments: string }>();
        await readSse(res, (data) => {
          if (data.trim() === '[DONE]') return;
          let parsed: Record<string, unknown>;
          try {
            parsed = JSON.parse(data) as Record<string, unknown>;
          } catch {
            return;
          }
          if (parsed.error && typeof parsed.error === 'object') {
            throw errorFromStreamObject(parsed.error as Record<string, unknown>);
          }
          streamEvents += 1;
          if (typeof parsed.model === 'string' && parsed.model) actualModel = parsed.model;
          const choices = Array.isArray(parsed.choices) ? (parsed.choices as Array<Record<string, unknown>>) : [];
          const choice = choices[0];
          if (choice) {
            const delta = (choice.delta ?? {}) as Record<string, unknown>;
            const content = delta.content;
            if (typeof content === 'string' && content.length > 0) {
              text += content;
              deltas += 1;
              onDelta?.(content);
            }
            if (Array.isArray(delta.tool_calls)) {
              for (const rawCall of delta.tool_calls as Array<Record<string, unknown>>) {
                const idx = typeof rawCall.index === 'number' ? rawCall.index : 0;
                const current = pendingCalls.get(idx) ?? { name: '', arguments: '' };
                const fn = (rawCall.function ?? {}) as Record<string, unknown>;
                if (typeof rawCall.id === 'string' && rawCall.id) current.id = rawCall.id;
                if (typeof fn.name === 'string' && fn.name) current.name += fn.name;
                if (typeof fn.arguments === 'string') current.arguments += fn.arguments;
                pendingCalls.set(idx, current);
              }
            }
            if (typeof choice.finish_reason === 'string') finishReason = choice.finish_reason;
          }
          const u = mapUsage(parsed.usage);
          if (u) usage = u;
          if (parsed.timings && typeof parsed.timings === 'object') timings = parsed.timings as Record<string, unknown>;
        });
        if (pendingCalls.size > 0) {
          toolCalls = [...pendingCalls.entries()]
            .sort((a, b) => a[0] - b[0])
            .filter(([, c]) => c.name)
            .map(([idx, c]) => ({ id: c.id ?? `call_${idx}`, name: c.name, arguments: c.arguments || '{}' }));
          if (toolCalls.length === 0) toolCalls = undefined;
        }
      } else {
        const json = await readJsonSafely(res);
        if (!json || typeof json !== 'object' || Array.isArray(json)) {
          throw new ProviderError('server', 'Resposta inválida do runtime local.', { provider: 'local', status: res.status });
        }
        const obj = json as Record<string, unknown>;
        if (obj.error && typeof obj.error === 'object') {
          throw errorFromStreamObject(obj.error as Record<string, unknown>);
        }
        const choices = Array.isArray(obj.choices) ? (obj.choices as Array<Record<string, unknown>>) : [];
        const choice = choices[0];
        const message = (choice?.message ?? {}) as Record<string, unknown>;
        if (typeof message.content === 'string') text = message.content;
        toolCalls = mapToolCalls(message.tool_calls);
        if (typeof choice?.finish_reason === 'string') finishReason = choice.finish_reason;
        if (typeof obj.model === 'string' && obj.model) actualModel = obj.model;
        usage = mapUsage(obj.usage);
        if (obj.timings && typeof obj.timings === 'object') timings = obj.timings as Record<string, unknown>;
        streamEvents = 1;
      }

      if (text.length === 0 && !(toolCalls && toolCalls.length > 0)) {
        throw new ProviderError('empty_response', 'O modelo local encerrou sem conteúdo.', { provider: 'local', status: 200 });
      }

      const latencyMs = Math.max(0, Date.now() - started);
      const completionTokens = usage?.completionTokens ?? 0;
      const promptTokens = usage?.promptTokens ?? 0;
      const predictedPerSecond = typeof timings?.predicted_per_second === 'number' ? timings.predicted_per_second : null;
      const promptPerSecond = typeof timings?.prompt_per_second === 'number' ? timings.prompt_per_second : null;
      const tps =
        predictedPerSecond !== null
          ? Math.round(predictedPerSecond * 100) / 100
          : completionTokens > 0 && latencyMs > 0
            ? Math.round((completionTokens / (latencyMs / 1000)) * 100) / 100
            : null;
      const pps =
        promptPerSecond !== null
          ? Math.round(promptPerSecond * 100) / 100
          : promptTokens > 0 && latencyMs > 0
            ? Math.round((promptTokens / (latencyMs / 1000)) * 100) / 100
            : null;

      this.available = true;
      this.snapshot = {
        ...this.snapshot,
        state: 'ok',
        loadedModel: this.snapshot.loadedModel ?? actualModel,
        modelAlias: this.snapshot.modelAlias ?? actualModel,
        tokensPerSecond: tps,
        promptTokensPerSecond: pps,
        lastGeneration: {
          at: new Date().toISOString(),
          latencyMs,
          promptTokens,
          completionTokens,
          totalTokens: usage?.totalTokens ?? promptTokens + completionTokens,
          tokensPerSecond: tps,
          promptTokensPerSecond: pps,
          finishReason: finishReason ?? null,
        },
      };

      return {
        text,
        provider: 'local',
        model: LOCAL_MODEL.id,
        requestedModel: req.model,
        ...(usage ? { usage } : {}),
        ...(finishReason ? { finishReason } : {}),
        ...(toolCalls ? { toolCalls } : {}),
        latencyMs,
        rateLimit: { note: 'Modelo local próprio: sem cota externa.' },
        streamEvents,
        deltas,
      };
    } catch (error) {
      if (error instanceof ProviderError) {
        if (error.code === 'cancelled' && text) {
          throw new ProviderError('cancelled', error.message, { provider: 'local', partialText: text });
        }
        throw error;
      }
      if (deadline) throw toTransportError(error, deadline, 'local');
      throw new ProviderError('unavailable', redactSecrets(error instanceof Error ? error.message : String(error), 200), {
        provider: 'local',
      });
    } finally {
      deadline?.cleanup();
      release?.();
    }
  }
}
