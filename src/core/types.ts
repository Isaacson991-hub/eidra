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
  | 'plano';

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
  free: boolean;
  qualityTier: 1 | 2 | 3;
  latencyHint: 'low' | 'medium' | 'high';
  capabilities: ModelCapabilities;
  strengths?: TaskType[];
  default?: boolean;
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
  images?: ChatImage[];
}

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
  responseSchema?: Record<string, unknown>;
  tools?: ToolSpec[];
  meta?: {
    taskType?: TaskType;
    moduleId?: ModuleId;
    complexity?: Complexity;
    context?: Record<string, unknown>;
  };
}

export interface ProviderCompletion {
  text: string;
  provider: ProviderId;
  model: string;
  requestedModel: string;
  usage?: Usage;
  finishReason?: string;
  latencyMs: number;
  rateLimit?: RateLimitInfo;
  streamEvents?: number;
  deltas?: number;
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
  probeAuth(): Promise<AuthProbeResult>;
  complete(req: CompletionRequest, onDelta?: DeltaHandler): Promise<ProviderCompletion>;
  isAvailable?(): boolean | undefined;
  runtimeInfo?(): LocalRuntimeInfo | null;
  refreshRuntime?(): Promise<void>;
}
