// Tipos centrais da infraestrutura de inteligência da EIDRA.

export type ProviderId = 'local' | 'groq' | 'gemini' | 'openrouter';
export type RoutingMode = 'auto' | ProviderId;

export const PROVIDER_IDS: ProviderId[] = ['local', 'groq', 'gemini', 'openrouter'];

export type ModuleId =
  | 'nucleo'
  | 'forja'
  | 'musa'
  | 'lente'
  | 'tear'
  | 'enviado'
  | 'mnemo'
  | 'mirada'
  | 'voz';

export type TaskType =
  | 'conversa'
  | 'simples'
  | 'codigo'
  | 'analise'
  | 'criativo'
  | 'resumo'
  | 'extracao'
  | 'traducao'
  | 'plano'
  | 'calculo';

export type Complexity = 1 | 2 | 3;

export type Modality = 'vision' | 'audio' | 'tools' | 'json' | 'long_context';

export interface ModelCapabilities {
  streaming: boolean;
  tools: boolean;
  json: boolean;
  vision: boolean;
  audio: boolean;
  maxContext: number;
  maxOutput: number;
}

export interface ModelInfo {
  id: string;
  provider: ProviderId;
  label: string;
  /** true somente para modelos de camada gratuita. Modelos pagos são recusados. */
  free: boolean;
  qualityTier: 1 | 2 | 3;
  latencyHint: 'low' | 'medium' | 'high';
  capabilities: ModelCapabilities;
  strengths?: TaskType[];
  default?: boolean;
  /** true somente quando o modelo foi verificado com chamada real. */
  verified?: boolean;
  notes?: string;
}

export interface ChatImage {
  mime: string;
  dataBase64: string;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  /** Imagens anexadas (data URL em base64). Somente provedores com visão recebem imagens. */
  images?: ChatImage[];
}

/** Especificação de ferramenta no formato OpenAI (usada pelo runtime local quando suportado). */
export interface ToolSpec {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
}

export interface ToolCall {
  id?: string;
  name: string;
  arguments: string;
}

/** Estado sanitizado do runtime de inferência local (nunca inclui chaves). */
export interface LocalRuntimeInfo {
  runtime: string;
  state: 'ok' | 'loading' | 'unavailable' | 'unknown';
  baseUrl: string;
  enabled: boolean;
  loadedModel: string | null;
  modelAlias: string | null;
  version: string | null;
  contextSize: number | null;
  totalSlots: number | null;
  maxConcurrency: number;
  maxTokens: number;
  timeoutMs: number;
  temperature: number | null;
  /** Memória física informada pelo runtime, quando disponível. */
  memoryUsedMb: number | null;
  tokensPerSecond: number | null;
  promptTokensPerSecond: number | null;
  lastGeneration: {
    at: string;
    latencyMs: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    tokensPerSecond: number | null;
    promptTokensPerSecond: number | null;
    finishReason: string | null;
  } | null;
  lastProbeAt: string | null;
  lastProbeOk: boolean | null;
  lastProbeError: string | null;
  apiKeyConfigured: boolean;
}

export interface Usage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface CompletionRequest {
  messages: ChatMessage[];
  model: string;
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  json?: boolean;
  /** Esquema JSON opcional (saída estruturada garantida por gramática no runtime local). */
  responseSchema?: Record<string, unknown>;
  /** Ferramentas opcionais; o runtime local as repassa ao modelo quando configurado com --jinja. */
  tools?: ToolSpec[];
  meta?: {
    taskType?: TaskType;
    moduleId?: ModuleId;
    complexity?: Complexity;
    /** Contexto opcional do host (ex.: anexos do app). Não é enviado ao provedor. */
    context?: Record<string, unknown>;
  };
}

export interface ProviderCompletion {
  text: string;
  provider: ProviderId;
  /** Modelo efetivamente respondido quando o provedor informa. */
  model: string;
  requestedModel: string;
  usage?: Usage;
  finishReason?: string;
  latencyMs: number;
  rateLimit?: RateLimitInfo;
  streamEvents?: number;
  deltas?: number;
  /** Chamadas de ferramenta pedidas pelo modelo (quando o runtime suporta). */
  toolCalls?: ToolCall[];
}

export type DeltaHandler = (delta: string) => void;

export interface AuthProbeResult {
  ok: boolean;
  detail: string;
  modelsFound?: number;
  latencyMs?: number;
  rateLimit?: RateLimitInfo;
}

export interface RateLimitInfo {
  limitRequests?: number;
  remainingRequests?: number;
  resetRequests?: string;
  limitTokens?: number;
  remainingTokens?: number;
  resetTokens?: string;
  /** OpenRouter: cota diária de requisições gratuitas. */
  dailyFreeRemaining?: number;
  dailyFreeLimit?: number;
  note?: string;
}

export interface ProviderAdapter {
  id: ProviderId;
  label: string;
  configured(): boolean;
  keyHint(): string | null;
  listModels(): Promise<ModelInfo[]>;
  /** Verifica autenticação/disponibilidade sem gerar tokens de chat. */
  probeAuth(): Promise<AuthProbeResult>;
  complete(req: CompletionRequest, onDelta?: DeltaHandler): Promise<ProviderCompletion>;
  /** Última disponibilidade conhecida (undefined = ainda não verificada). */
  isAvailable?(): boolean | undefined;
  /** Estado do runtime local para o painel (somente provedor local). */
  runtimeInfo?(): LocalRuntimeInfo | null;
  /** Atualiza o estado do runtime local (health + props). */
  refreshRuntime?(): Promise<void>;
}
