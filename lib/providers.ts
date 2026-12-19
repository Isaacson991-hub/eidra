import type { SettingsRow } from './store';

export type ProfileId = 'eidra-local' | 'openai' | 'groq' | 'openrouter' | 'anthropic';

export interface ProfileInfo {
  id: ProfileId;
  name: string;
  description: string;
  configured: boolean;
  kind: 'local' | 'openai' | 'anthropic';
  defaultModel: string;
  keyEnv: string | null;
  baseUrl: string | null;
}

export function listProfiles(): ProfileInfo[] {
  const env = process.env;
  return [
    {
      id: 'eidra-local',
      name: 'EIDRA Local',
      description: 'Motor próprio, determinístico e privado. Funciona sem chave e sem custo de tokens.',
      configured: true,
      kind: 'local',
      defaultModel: 'eidra-local-1',
      keyEnv: null,
      baseUrl: null,
    },
    {
      id: 'openai',
      name: 'OpenAI',
      description: 'Modelos GPT via API oficial ou endpoint compatível.',
      configured: Boolean(env.OPENAI_API_KEY),
      kind: 'openai',
      defaultModel: env.OPENAI_MODEL || 'gpt-4.1-mini',
      keyEnv: 'OPENAI_API_KEY',
      baseUrl: env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    },
    {
      id: 'anthropic',
      name: 'Anthropic',
      description: 'Modelos Claude com suporte a texto e imagem.',
      configured: Boolean(env.ANTHROPIC_API_KEY),
      kind: 'anthropic',
      defaultModel: env.ANTHROPIC_MODEL || 'claude-sonnet-4-5',
      keyEnv: 'ANTHROPIC_API_KEY',
      baseUrl: 'https://api.anthropic.com/v1',
    },
    {
      id: 'groq',
      name: 'Groq',
      description: 'Inferência rápida em modelos abertos, via API compatível com OpenAI.',
      configured: Boolean(env.GROQ_API_KEY),
      kind: 'openai',
      defaultModel: env.GROQ_MODEL || 'llama-3.3-70b-versatile',
      keyEnv: 'GROQ_API_KEY',
      baseUrl: 'https://api.groq.com/openai/v1',
    },
    {
      id: 'openrouter',
      name: 'OpenRouter',
      description: 'Acesso a muitos modelos por um único endpoint compatível com OpenAI.',
      configured: Boolean(env.OPENROUTER_API_KEY),
      kind: 'openai',
      defaultModel: env.OPENROUTER_MODEL || 'openai/gpt-4.1-mini',
      keyEnv: 'OPENROUTER_API_KEY',
      baseUrl: 'https://openrouter.ai/api/v1',
    },
  ];
}

export function resolveProfile(settings: Pick<SettingsRow, 'default_profile' | 'default_model'>): {
  profile: ProfileInfo;
  model: string;
  fallbackFrom?: string;
} {
  const profiles = listProfiles();
  const external = profiles.filter((p) => p.id !== 'eidra-local');
  const requested = profiles.find((p) => p.id === settings.default_profile);

  let chosen: ProfileInfo;
  let fallbackFrom: string | undefined;

  if (settings.default_profile === 'auto' || !requested) {
    chosen = external.find((p) => p.configured) ?? profiles[0];
  } else if (requested.configured) {
    chosen = requested;
  } else {
    chosen = external.find((p) => p.configured) ?? profiles[0];
    fallbackFrom = requested.name;
  }

  const customModel = settings.default_model.trim();
  const model = chosen.kind === 'local' ? chosen.defaultModel : customModel || chosen.defaultModel;
  return { profile: chosen, model, fallbackFrom };
}

// ---------- Tipos de mensagem para provedores ----------

export type ProviderPart =
  | { type: 'text'; text: string }
  | { type: 'image'; mime: string; dataBase64: string };

export interface ProviderMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ProviderPart[];
}

export interface CompletionOptions {
  model: string;
  messages: ProviderMessage[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface CompletionResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function combineSignals(signal?: AbortSignal, timeoutMs = 90_000): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!signal) return timeout;
  return AbortSignal.any([signal, timeout]);
}

function contentToText(content: string | ProviderPart[]): string {
  if (typeof content === 'string') return content;
  return content.filter((p) => p.type === 'text').map((p) => (p.type === 'text' ? p.text : '')).join('\n');
}

function toOpenAIMessages(messages: ProviderMessage[]): unknown[] {
  return messages.map((m) => {
    if (typeof m.content === 'string') return { role: m.role, content: m.content };
    return {
      role: m.role,
      content: m.content.map((p) =>
        p.type === 'text'
          ? { type: 'text', text: p.text }
          : { type: 'image_url', image_url: { url: `data:${p.mime};base64,${p.dataBase64}` } },
      ),
    };
  });
}

function toAnthropicBody(opts: CompletionOptions, stream: boolean): Record<string, unknown> {
  const system = opts.messages.filter((m) => m.role === 'system').map((m) => contentToText(m.content)).join('\n\n');
  const messages = opts.messages
    .filter((m) => m.role !== 'system')
    .map((m) => {
      if (typeof m.content === 'string') return { role: m.role, content: m.content };
      return {
        role: m.role,
        content: m.content.map((p) =>
          p.type === 'text'
            ? { type: 'text', text: p.text }
            : { type: 'image', source: { type: 'base64', media_type: p.mime, data: p.dataBase64 } },
        ),
      };
    });
  return {
    model: opts.model,
    system,
    messages,
    temperature: opts.temperature ?? 0.7,
    max_tokens: opts.maxTokens ?? 1400,
    stream,
  };
}

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{8,}/g,
  /\bgsk_[A-Za-z0-9_-]{8,}/g,
  /\btvly-[A-Za-z0-9_-]{8,}/g,
  /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
];

/** Resumo seguro de erro de provedor para exibir ao usuário, sem credenciais. */
export function providerErrorSummary(error: unknown, max = 240): string {
  const raw = error instanceof Error ? error.message : 'erro desconhecido';
  let clean = raw;
  for (const pattern of SECRET_PATTERNS) clean = clean.replace(pattern, '[chave]');
  clean = clean.replace(/(authorization|x-api-key|api[_-]?key)["']?\s*[:=]\s*["']?[^\s"',}]+/gi, '$1: [oculto]');
  return clean.replace(/\s+/g, ' ').trim().slice(0, max);
}

async function providerError(response: Response, label: string): Promise<Error> {
  let detail = '';
  try {
    detail = (await response.text()).slice(0, 300);
  } catch {
    // ignore
  }
  return new Error(`${label} respondeu ${response.status}. ${detail ? `Detalhe: ${detail}` : 'Tente novamente.'}`);
}

export async function completeProvider(profile: ProfileInfo, opts: CompletionOptions): Promise<CompletionResult> {
  const signal = combineSignals(opts.signal);
  if (profile.kind === 'openai') {
    const key = profile.keyEnv ? process.env[profile.keyEnv] : '';
    const res = await fetch(`${profile.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        ...(profile.id === 'openrouter' ? { 'HTTP-Referer': 'https://eidra.local', 'X-Title': 'EIDRA' } : {}),
      },
      body: JSON.stringify({
        model: opts.model,
        messages: toOpenAIMessages(opts.messages),
        temperature: opts.temperature ?? 0.7,
        max_tokens: opts.maxTokens ?? 1400,
        stream: false,
      }),
      signal,
    });
    if (!res.ok) throw await providerError(res, profile.name);
    const data = (await res.json()) as {
      choices?: { message?: { content?: string | { type?: string; text?: string }[] } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const raw = data.choices?.[0]?.message?.content;
    const text = typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.map((p) => p.text ?? '').join('') : '';
    return {
      text: text.trim(),
      inputTokens: data.usage?.prompt_tokens ?? estimateTokens(opts.messages.map((m) => contentToText(m.content)).join('\n')),
      outputTokens: data.usage?.completion_tokens ?? estimateTokens(text),
    };
  }

  const key = profile.keyEnv ? process.env[profile.keyEnv] : '';
  const res = await fetch(`${profile.baseUrl}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': key ?? '',
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(toAnthropicBody(opts, false)),
    signal,
  });
  if (!res.ok) throw await providerError(res, profile.name);
  const data = (await res.json()) as {
    content?: { type?: string; text?: string }[];
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  const text = (data.content ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('').trim();
  return {
    text,
    inputTokens: data.usage?.input_tokens ?? 0,
    outputTokens: data.usage?.output_tokens ?? estimateTokens(text),
  };
}

export type StreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'usage'; inputTokens: number; outputTokens: number };

async function* readLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, '');
        buffer = buffer.slice(newline + 1);
        yield line;
        newline = buffer.indexOf('\n');
      }
    }
    if (buffer.trim()) yield buffer;
  } finally {
    reader.releaseLock();
  }
}

export async function* streamProvider(profile: ProfileInfo, opts: CompletionOptions): AsyncGenerator<StreamEvent> {
  const signal = combineSignals(opts.signal);
  let inputTokens = 0;
  let outputTokens = 0;
  let outputText = '';

  if (profile.kind === 'openai') {
    const key = profile.keyEnv ? process.env[profile.keyEnv] : '';
    const res = await fetch(`${profile.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        ...(profile.id === 'openrouter' ? { 'HTTP-Referer': 'https://eidra.local', 'X-Title': 'EIDRA' } : {}),
      },
      body: JSON.stringify({
        model: opts.model,
        messages: toOpenAIMessages(opts.messages),
        temperature: opts.temperature ?? 0.7,
        max_tokens: opts.maxTokens ?? 1600,
        stream: true,
        stream_options: { include_usage: true },
      }),
      signal,
    });
    if (!res.ok || !res.body) throw await providerError(res, profile.name);

    for await (const line of readLines(res.body)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      let json: {
        choices?: { delta?: { content?: string | null } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
      };
      try {
        json = JSON.parse(payload);
      } catch {
        continue;
      }
      const delta = json.choices?.[0]?.delta?.content;
      if (delta) {
        outputText += delta;
        yield { type: 'delta', text: delta };
      }
      if (json.usage) {
        inputTokens = json.usage.prompt_tokens ?? inputTokens;
        outputTokens = json.usage.completion_tokens ?? outputTokens;
      }
    }
    yield {
      type: 'usage',
      inputTokens: inputTokens || estimateTokens(opts.messages.map((m) => contentToText(m.content)).join('\n')),
      outputTokens: outputTokens || estimateTokens(outputText),
    };
    return;
  }

  const key = profile.keyEnv ? process.env[profile.keyEnv] : '';
  const res = await fetch(`${profile.baseUrl}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': key ?? '',
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(toAnthropicBody(opts, true)),
    signal,
  });
  if (!res.ok || !res.body) throw await providerError(res, profile.name);

  for await (const line of readLines(res.body)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload) continue;
    let json: {
      type?: string;
      delta?: { type?: string; text?: string };
      message?: { usage?: { input_tokens?: number } };
      usage?: { output_tokens?: number };
    };
    try {
      json = JSON.parse(payload);
    } catch {
      continue;
    }
    if (json.type === 'content_block_delta' && json.delta?.type === 'text_delta' && json.delta.text) {
      outputText += json.delta.text;
      yield { type: 'delta', text: json.delta.text };
    } else if (json.type === 'message_start') {
      inputTokens = json.message?.usage?.input_tokens ?? inputTokens;
    } else if (json.type === 'message_delta') {
      outputTokens = json.usage?.output_tokens ?? outputTokens;
    }
  }
  yield {
    type: 'usage',
    inputTokens: inputTokens || estimateTokens(opts.messages.map((m) => contentToText(m.content)).join('\n')),
    outputTokens: outputTokens || estimateTokens(outputText),
  };
}
