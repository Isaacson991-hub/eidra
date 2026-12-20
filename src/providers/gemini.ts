// Adaptador Google Gemini API (REST nativo). Usa cabeçalho x-goog-api-key.

import {
  ProviderError,
  classifyHttpStatus,
  maskSecret,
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
  Usage,
} from '../core/types.ts';

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
// Apenas família flash estável. Exclui pro, preview, imagem, áudio, TTS e experimentais.
const FREE_GEMINI_RE = /^models\/gemini-(?:\d+(?:\.\d+)?-)?flash(?:-lite)?(?:-latest)?$/;

function toGeminiModelName(id: string): string {
  return id.startsWith('models/') ? id : `models/${id}`;
}

function mapGeminiUsage(raw: unknown): Usage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const u = raw as Record<string, unknown>;
  const prompt = typeof u.promptTokenCount === 'number' ? u.promptTokenCount : undefined;
  const completion = typeof u.candidatesTokenCount === 'number' ? u.candidatesTokenCount : undefined;
  const total = typeof u.totalTokenCount === 'number' ? u.totalTokenCount : undefined;
  return { promptTokens: prompt, completionTokens: completion, totalTokens: total };
}

function extractGeminiText(json: Record<string, unknown>): { text: string; finishReason?: string } {
  const candidates = Array.isArray(json.candidates) ? (json.candidates as Array<Record<string, unknown>>) : [];
  const first = candidates[0];
  if (!first) return { text: '' };
  const content = (first.content ?? {}) as Record<string, unknown>;
  const parts = Array.isArray(content.parts) ? (content.parts as Array<Record<string, unknown>>) : [];
  let text = '';
  for (const part of parts) {
    if (part.thought === true) continue;
    if (typeof part.text === 'string') text += part.text;
  }
  const finish = typeof first.finishReason === 'string' ? first.finishReason : undefined;
  return { text, finishReason: finish };
}

export class GeminiAdapter implements ProviderAdapter {
  readonly id = 'gemini' as const;
  readonly label = 'Google Gemini API';
  private readonly apiKeyOverride?: string;
  private readonly baseUrl: string;

  constructor(options: { apiKey?: string; baseUrl?: string } = {}) {
    this.apiKeyOverride = options.apiKey;
    this.baseUrl = options.baseUrl ?? BASE_URL;
  }

  private get apiKey(): string | undefined {
    return this.apiKeyOverride ?? process.env.GEMINI_API_KEY;
  }

  configured(): boolean {
    return Boolean(this.apiKey);
  }

  keyHint(): string | null {
    return maskSecret(this.apiKey);
  }

  async listModels(): Promise<ModelInfo[]> {
    const key = this.apiKey;
    if (!key) return catalogList('gemini');
    const deadline = createDeadline(undefined, 15_000);
    try {
      const res = await httpFetch(`${this.baseUrl}/models?pageSize=200`, {
        headers: { 'x-goog-api-key': key },
        signal: deadline.signal,
      });
      if (!res.ok) return catalogList('gemini');
      const json = await readJsonSafely(res);
      const models = json && typeof json === 'object' && Array.isArray((json as Record<string, unknown>).models)
        ? ((json as Record<string, unknown>).models as Array<Record<string, unknown>>)
        : [];
      const incoming: ModelInfo[] = [];
      for (const raw of models) {
        const name = typeof raw.name === 'string' ? raw.name : '';
        if (!FREE_GEMINI_RE.test(name)) continue;
        const methods = Array.isArray(raw.supportedGenerationMethods)
          ? (raw.supportedGenerationMethods as string[])
          : [];
        if (!methods.includes('generateContent')) continue;
        const id = name.replace(/^models\//, '');
        const known = catalogList('gemini').find((m) => m.id === id);
        const inputLimit = typeof raw.inputTokenLimit === 'number' ? raw.inputTokenLimit : 1_048_576;
        const outputLimit = typeof raw.outputTokenLimit === 'number' ? raw.outputTokenLimit : 65_536;
        incoming.push({
          id,
          provider: 'gemini',
          label: typeof raw.displayName === 'string' && raw.displayName.length > 0 ? raw.displayName : id,
          free: true,
          qualityTier: known?.qualityTier ?? (/-lite/.test(id) ? 2 : 3),
          latencyHint: 'medium',
          capabilities: {
            streaming: true,
            tools: false,
            json: true,
            vision: true,
            audio: false,
            maxContext: inputLimit,
            maxOutput: outputLimit,
          },
          strengths: known?.strengths,
        });
      }
      if (incoming.length > 0) syncRemoteModels('gemini', incoming);
    } catch {
      // mantém catálogo local
    } finally {
      deadline.cleanup();
    }
    return catalogList('gemini');
  }

  async probeAuth(): Promise<AuthProbeResult> {
    const key = this.apiKey;
    if (!key) return { ok: false, detail: 'Chave GEMINI_API_KEY ausente.' };
    const started = Date.now();
    const deadline = createDeadline(undefined, 15_000);
    try {
      const res = await httpFetch(`${this.baseUrl}/models?pageSize=200`, {
        headers: { 'x-goog-api-key': key },
        signal: deadline.signal,
      });
      const latencyMs = Date.now() - started;
      if (!res.ok) {
        const body = await readJsonSafely(res);
        return { ok: false, detail: `HTTP ${res.status}: ${extractErrorMessage(body, 'falha ao listar modelos')}`, latencyMs };
      }
      const json = await readJsonSafely(res);
      const models = json && typeof json === 'object' && Array.isArray((json as Record<string, unknown>).models)
        ? ((json as Record<string, unknown>).models as Array<Record<string, unknown>>)
        : [];
      const free = models.filter((m) => typeof m.name === 'string' && FREE_GEMINI_RE.test(m.name));
      return {
        ok: free.length > 0,
        detail: free.length > 0
          ? `Autenticação aceita. ${free.length} modelo(s) flash gratuito(s) no catálogo. A API não informa cabeçalhos de limite de cota.`
          : 'Autenticação aceita, mas nenhum modelo flash gratuito do catálogo foi encontrado.',
        modelsFound: free.length,
        latencyMs,
        rateLimit: { note: 'Gemini não expõe cabeçalhos de cota nesta chamada. Limites gratuitos não são conhecidos pela API.' },
      };
    } catch (error) {
      return { ok: false, detail: toTransportError(error, deadline, 'gemini').message };
    } finally {
      deadline.cleanup();
    }
  }

  async complete(req: CompletionRequest, onDelta?: DeltaHandler): Promise<ProviderCompletion> {
    const key = this.apiKey;
    if (!key) {
      throw new ProviderError('config', 'Chave GEMINI_API_KEY ausente.', { provider: 'gemini' });
    }
    assertFreeModel('gemini', req.model);
    const deadline = createDeadline(req.signal, req.timeoutMs ?? 30_000);
    const started = Date.now();
    const streaming = typeof onDelta === 'function';
    const systemParts = req.messages.filter((m) => m.role === 'system').map((m) => ({ text: m.content }));
    const contents = req.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [
          { text: m.content },
          ...(Array.isArray(m.images) ? m.images : []).map((img) => ({
            inlineData: { mimeType: img.mime, data: img.dataBase64 },
          })),
        ],
      }));
    const generationConfig: Record<string, unknown> = {
      maxOutputTokens: req.maxTokens ?? 1024,
    };
    if (req.temperature !== undefined) generationConfig.temperature = req.temperature;
    if (req.json) generationConfig.responseMimeType = 'application/json';
    const body: Record<string, unknown> = { contents, generationConfig };
    if (systemParts.length > 0) body.systemInstruction = { parts: systemParts };

    const modelName = toGeminiModelName(req.model);
    const method = streaming ? 'streamGenerateContent?alt=sse' : 'generateContent';
    const url = `${this.baseUrl}/${modelName}:${method}`;

    try {
      const res = await httpFetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': key,
        },
        body: JSON.stringify(body),
        signal: deadline.signal,
      });

      if (!res.ok) {
        const errBody = await readJsonSafely(res);
        const code = classifyHttpStatus(res.status);
        throw new ProviderError(code, extractErrorMessage(errBody, `HTTP ${res.status}`), {
          provider: 'gemini',
          status: res.status,
          retryAfterMs: code === 'rate_limit'
            ? extractRetryAfterMs(res, errBody) ?? 15_000
            : extractRetryAfterMs(res, errBody),
        });
      }

      if (streaming && res.body) {
        let text = '';
        let actualModel = req.model;
        let finishReason: string | undefined;
        let usage: Usage | undefined;
        await readSse(res, (data) => {
          let parsed: Record<string, unknown>;
          try {
            parsed = JSON.parse(data) as Record<string, unknown>;
          } catch {
            return;
          }
          if (parsed.error && typeof parsed.error === 'object') {
            const e = parsed.error as Record<string, unknown>;
            throw new ProviderError('server', redactSecrets(String(e.message ?? 'Erro no streaming Gemini.'), 300), {
              provider: 'gemini',
            });
          }
          if (typeof parsed.modelVersion === 'string') actualModel = parsed.modelVersion;
          const { text: piece, finishReason: fr } = extractGeminiText(parsed);
          if (piece.length > 0) {
            text += piece;
            onDelta!(piece);
          }
          if (fr) finishReason = fr;
          const u = mapGeminiUsage(parsed.usageMetadata);
          if (u) usage = u;
        });
        if (text.length === 0) {
          throw new ProviderError('empty_response', 'Gemini encerrou o streaming sem conteúdo.', {
            provider: 'gemini',
            status: 200,
          });
        }
        return {
          text,
          provider: 'gemini',
          model: actualModel,
          requestedModel: req.model,
          usage,
          finishReason,
          latencyMs: Date.now() - started,
        };
      }

      const json = await readJsonSafely(res);
      if (!json || typeof json !== 'object') {
        throw new ProviderError('server', 'Resposta inválida do Gemini.', { provider: 'gemini', status: res.status });
      }
      const obj = json as Record<string, unknown>;
      if (obj.error && typeof obj.error === 'object') {
        throw new ProviderError('server', extractErrorMessage(obj, 'Erro do Gemini.'), { provider: 'gemini' });
      }
      const { text, finishReason } = extractGeminiText(obj);
      if (text.length === 0) {
        throw new ProviderError(
          'empty_response',
          finishReason === 'SAFETY'
            ? 'Gemini bloqueou a resposta por política de segurança.'
            : 'Gemini respondeu sem conteúdo de texto.',
          { provider: 'gemini', status: res.status },
        );
      }
      return {
        text,
        provider: 'gemini',
        model: typeof obj.modelVersion === 'string' && obj.modelVersion.length > 0 ? obj.modelVersion : req.model,
        requestedModel: req.model,
        usage: mapGeminiUsage(obj.usageMetadata),
        finishReason,
        latencyMs: Date.now() - started,
      };
    } catch (error) {
      throw toTransportError(error, deadline, 'gemini');
    } finally {
      deadline.cleanup();
    }
  }
}
