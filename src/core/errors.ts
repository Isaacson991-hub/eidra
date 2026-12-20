// Erros tipados e sanitização de mensagens. Nunca inclui prompts nem chaves.

export type ProviderErrorCode =
  | 'auth'
  | 'rate_limit'
  | 'timeout'
  | 'cancelled'
  | 'unavailable'
  | 'bad_request'
  | 'not_found'
  | 'server'
  | 'network'
  | 'paid_model'
  | 'unsupported'
  | 'config'
  | 'empty_response';

export interface AttemptSnapshot {
  provider: string;
  model: string;
  ok: boolean;
  latencyMs: number;
  errorCode?: ProviderErrorCode;
  errorMessage?: string;
}

export interface ProviderErrorOptions {
  provider?: string;
  status?: number;
  retryAfterMs?: number;
  partialText?: string;
  attempts?: AttemptSnapshot[];
  cause?: unknown;
}

export class ProviderError extends Error {
  code: ProviderErrorCode;
  provider?: string;
  status?: number;
  retryAfterMs?: number;
  partialText?: string;
  attempts?: AttemptSnapshot[];

  constructor(code: ProviderErrorCode, message: string, opts: ProviderErrorOptions = {}) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = 'ProviderError';
    this.code = code;
    this.provider = opts.provider;
    this.status = opts.status;
    this.retryAfterMs = opts.retryAfterMs;
    this.partialText = opts.partialText;
    this.attempts = opts.attempts;
  }

  /** Erros que permitem tentar outro provedor gratuito. */
  get canFallback(): boolean {
    return (
      this.code === 'rate_limit' ||
      this.code === 'timeout' ||
      this.code === 'network' ||
      this.code === 'server' ||
      this.code === 'auth' ||
      this.code === 'not_found' ||
      this.code === 'unavailable' ||
      this.code === 'config' ||
      this.code === 'empty_response'
    );
  }

  toSafeJSON(): Record<string, unknown> {
    return {
      code: this.code,
      provider: this.provider,
      status: this.status,
      retryAfterMs: this.retryAfterMs,
      message: redactSecrets(this.message, 240),
      attempts: this.attempts,
    };
  }
}

export function redactSecrets(text: string, maxLength = 500): string {
  let out = String(text ?? '');
  // Remove valores reais de chaves de ambiente, se presentes.
  for (const name of ['GROQ_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'TAVILY_API_KEY', 'EIDRA_LOCAL_API_KEY']) {
    const value = process.env[name];
    if (value && value.length >= 8) {
      out = out.split(value).join('***');
    }
  }
  out = out.replace(/sk-[A-Za-z0-9_\-]{6,}/g, 'sk-***');
  out = out.replace(/gsk_[A-Za-z0-9_\-]{6,}/g, 'gsk_***');
  out = out.replace(/AIza[0-9A-Za-z_\-]{8,}/g, 'AIza***');
  out = out.replace(/(Bearer\s+)[A-Za-z0-9_\-.]{6,}/gi, '$1***');
  out = out.replace(/([?&](?:key|api_key)=)[^&\s"']+/gi, '$1***');
  out = out.replace(/("(?:api_?key|authorization)"\s*:\s*")[^"]+"/gi, '$1***"');
  out = out.replace(/\s+/g, ' ').trim();
  return out.length > maxLength ? `${out.slice(0, maxLength - 1)}…` : out;
}

/** Mostra somente os 4 últimos caracteres. Nunca devolve a chave completa. */
export function maskSecret(secret: string | null | undefined): string | null {
  if (!secret) return null;
  const clean = secret.trim();
  if (clean.length === 0) return null;
  if (clean.length <= 4) return '••••';
  return `••••${clean.slice(-4)}`;
}

export function classifyHttpStatus(status: number): ProviderErrorCode {
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'not_found';
  if (status === 408) return 'timeout';
  if (status === 429) return 'rate_limit';
  if (status >= 500) return 'server';
  return 'bad_request';
}

/** Interpreta Retry-After (segundos ou data HTTP). Limita entre 1s e 10min. */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  let ms: number | undefined;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    ms = Math.round(Number(trimmed) * 1000);
  } else {
    const date = Date.parse(trimmed);
    if (!Number.isNaN(date)) ms = date - now;
  }
  if (ms === undefined || Number.isNaN(ms)) return undefined;
  return Math.min(600_000, Math.max(1_000, ms));
}

export function isAbortLike(error: unknown): boolean {
  return (
    error instanceof ProviderError
      ? error.code === 'cancelled'
      : error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
  );
}
