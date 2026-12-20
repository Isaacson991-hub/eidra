// Catálogo de modelos gratuitos e regras de elegibilidade.
// Regra fixa: nenhum modelo pago pode ser selecionado, nem em fallback.

import { ProviderError } from './errors.ts';
import type { ModelInfo, ProviderId, TaskType } from './types.ts';
import { PROVIDER_IDS } from './types.ts';

const cap = (over: Partial<ModelInfo['capabilities']> = {}) => ({
  streaming: true,
  tools: false,
  json: false,
  vision: false,
  audio: false,
  maxContext: 8192,
  maxOutput: 4096,
  ...over,
});

export const LOCAL_MODEL: ModelInfo = {
  id: 'eidra-local-1',
  provider: 'local',
  label: 'EIDRA Local 1 · Qwen2.5 1.5B',
  free: true,
  qualityTier: 1,
  latencyHint: 'medium',
  capabilities: cap({ maxContext: 4_096, maxOutput: 768, tools: true, json: true }),
  strengths: ['conversa', 'simples', 'extracao', 'resumo', 'calculo'],
  default: true,
  verified: true,
  notes: 'Modelo generativo local servido por llama.cpp (sem API externa). Tarefas mecânicas usam ferramentas determinísticas auxiliares.',
};

// Metadados de contexto/recursos vindos de GET /openai/v1/models da Groq.
export const GROQ_SEED_MODELS: ModelInfo[] = [
  {
    id: 'openai/gpt-oss-20b',
    provider: 'groq',
    label: 'GPT OSS 20B (Groq)',
    free: true,
    qualityTier: 2,
    latencyHint: 'low',
    capabilities: cap({ maxContext: 131_072, maxOutput: 32_768, tools: true, json: true }),
    strengths: ['conversa', 'simples', 'resumo', 'extracao', 'traducao'],
    default: true,
    verified: true,
    notes: 'Modelo de raciocínio: consome tokens de reasoning. A EIDRA envia reasoning_effort=low.',
  },
  {
    id: 'openai/gpt-oss-120b',
    provider: 'groq',
    label: 'GPT OSS 120B (Groq)',
    free: true,
    qualityTier: 3,
    latencyHint: 'low',
    capabilities: cap({ maxContext: 131_072, maxOutput: 65_536, tools: true, json: true }),
    strengths: ['analise', 'plano', 'codigo', 'criativo', 'resumo'],
    verified: true,
    notes: 'Modelo de raciocínio de maior porte. Consome tokens de reasoning.',
  },
  {
    id: 'qwen/qwen3.8-27b',
    provider: 'groq',
    label: 'Qwen 3.8 27B (Groq)',
    free: true,
    qualityTier: 2,
    latencyHint: 'low',
    capabilities: cap({ maxContext: 131_072, maxOutput: 16_384, tools: true, json: true, vision: true }),
    strengths: ['codigo', 'analise', 'traducao', 'plano'],
    notes: 'Aceita texto e imagem segundo os metadados da API Groq.',
  },
  {
    id: 'allam-2-7b',
    provider: 'groq',
    label: 'ALLaM 2 7B (Groq)',
    free: true,
    qualityTier: 1,
    latencyHint: 'low',
    capabilities: cap({ maxContext: 4_096, maxOutput: 4_096, json: true }),
    strengths: ['conversa', 'simples'],
  },
];

// Somente a família flash estável é tratada como gratuita. Modelos pro, preview,
// imagem, áudio, TTS e experimentais não entram no catálogo automático.
export const GEMINI_SEED_MODELS: ModelInfo[] = [
  {
    id: 'gemini-3.5-flash-lite',
    provider: 'gemini',
    label: 'Gemini 3.5 Flash Lite',
    free: true,
    qualityTier: 2,
    latencyHint: 'medium',
    capabilities: cap({ maxContext: 1_048_576, maxOutput: 65_536, vision: true, json: true }),
    strengths: ['conversa', 'simples', 'resumo', 'extracao', 'traducao'],
    default: true,
    verified: true,
    notes: 'Modelo padrão verificado. Recebe imagens; recursos de áudio não são usados.',
  },
  {
    id: 'gemini-3.5-flash',
    provider: 'gemini',
    label: 'Gemini 3.5 Flash',
    free: true,
    qualityTier: 2,
    latencyHint: 'medium',
    capabilities: cap({ maxContext: 1_048_576, maxOutput: 65_536, vision: true, json: true }),
    verified: false,
    notes: 'Não verificado como disponível durante os testes reais (HTTP 503 por alta demanda). Continua selecionável manualmente.',
  },
  {
    id: 'gemini-3.8-flash',
    provider: 'gemini',
    label: 'Gemini 3.8 Flash',
    free: true,
    qualityTier: 2,
    latencyHint: 'medium',
    capabilities: cap({ maxContext: 1_048_576, maxOutput: 65_536, vision: true, json: true }),
    verified: false,
    notes: 'Não verificado como disponível durante os testes reais (HTTP 503 por alta demanda). Continua selecionável manualmente.',
  },
  {
    id: 'gemini-3.7-flash',
    provider: 'gemini',
    label: 'Gemini 3.7 Flash',
    free: true,
    qualityTier: 2,
    latencyHint: 'medium',
    capabilities: cap({ maxContext: 1_048_576, maxOutput: 65_536, vision: true, json: true }),
    verified: false,
    notes: 'Não verificado como disponível durante os testes reais (HTTP 503 por alta demanda). Continua selecionável manualmente.',
  },
  {
    id: 'gemini-3.6-flash',
    provider: 'gemini',
    label: 'Gemini 3.6 Flash',
    free: true,
    qualityTier: 2,
    latencyHint: 'medium',
    capabilities: cap({ maxContext: 1_048_576, maxOutput: 65_536, vision: true, json: true }),
    verified: false,
    notes: 'Não verificado como disponível durante os testes reais (HTTP 503 por alta demanda). Continua selecionável manualmente.',
  },
  {
    id: 'gemini-3.1-flash-lite',
    provider: 'gemini',
    label: 'Gemini 3.1 Flash Lite',
    free: true,
    qualityTier: 2,
    latencyHint: 'medium',
    capabilities: cap({ maxContext: 1_048_576, maxOutput: 65_536, vision: true, json: true }),
    strengths: ['conversa', 'simples', 'resumo'],
    verified: true,
  },
];

// Sementes verificadas por sondagem real no OpenRouter (todas :free).
// O catálogo é atualizado por GET /api/v1/models (apenas modelos :free com preço zero).
export const OPENROUTER_SEED_MODELS: ModelInfo[] = [
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    provider: 'openrouter',
    label: 'Nemotron 3 Ultra 550B (OpenRouter grátis)',
    free: true,
    qualityTier: 3,
    latencyHint: 'medium',
    capabilities: cap({ maxContext: 1_000_000, maxOutput: 4_096, tools: true }),
    strengths: ['analise', 'plano', 'codigo', 'criativo'],
    default: true,
    verified: true,
    notes: 'Modelo de raciocínio verificado em resposta simples e complexa (campo reasoning separado do conteúdo).',
  },
  {
    id: 'liquid/lfm-3-1.7b:free',
    provider: 'openrouter',
    label: 'Liquid LFM 3 1.7B (OpenRouter grátis)',
    free: true,
    qualityTier: 1,
    latencyHint: 'low',
    capabilities: cap({ maxContext: 262_144, maxOutput: 4_096, tools: true }),
    strengths: ['conversa', 'simples'],
    verified: true,
    notes: 'Modelo pequeno (1.7B): bom para tarefas curtas. Em tarefa complexa real retornou conteúdo vazio; o roteador prefere modelos de maior porte para tarefas complexas.',
  },
  {
    id: 'nvidia/nemotron-3.5-lightning:free',
    provider: 'openrouter',
    label: 'Nemotron 3.5 Lightning (OpenRouter grátis)',
    free: true,
    qualityTier: 2,
    latencyHint: 'low',
    capabilities: cap({ maxContext: 1_000_000, maxOutput: 4_096, tools: true }),
    strengths: ['resumo', 'extracao', 'traducao', 'conversa'],
    verified: false,
    notes: 'Modelo de raciocínio: em testes reais retornou conteúdo vazio quando o orçamento de tokens de reasoning foi consumido. Selecionável manualmente.',
  },
  {
    id: 'nvidia/nemotron-3.5-super-vl:free',
    provider: 'openrouter',
    label: 'Nemotron 3.5 Super VL (OpenRouter grátis)',
    free: true,
    qualityTier: 2,
    latencyHint: 'medium',
    capabilities: cap({ maxContext: 1_000_000, maxOutput: 4_096, tools: true, vision: true }),
    strengths: ['analise'],
    verified: true,
    notes: 'Suporta texto e imagem. Resposta complexa levou cerca de 6,5 s nos testes reais.',
  },
  {
    id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    provider: 'openrouter',
    label: 'Nemotron 3 Nano Omni 30B (OpenRouter grátis)',
    free: true,
    qualityTier: 2,
    latencyHint: 'low',
    capabilities: cap({ maxContext: 256_000, maxOutput: 4_096, tools: true, vision: true, audio: true }),
    strengths: ['conversa', 'simples', 'analise', 'traducao'],
    verified: true,
    notes: 'Recebe texto, imagem, vídeo e áudio segundo os metadados do OpenRouter. Resposta complexa em cerca de 1 s.',
  },
];

const catalogs: Record<ProviderId, ModelInfo[]> = {
  local: [LOCAL_MODEL],
  groq: [...GROQ_SEED_MODELS],
  gemini: [...GEMINI_SEED_MODELS],
  openrouter: [...OPENROUTER_SEED_MODELS],
};

/** Modelos ativos no catálogo, na ordem do provedor. */
export function listModels(provider: ProviderId): ModelInfo[] {
  return [...catalogs[provider]];
}

export function getAllModels(): ModelInfo[] {
  return PROVIDER_IDS.flatMap((p) => catalogs[p]);
}

export function getModel(provider: ProviderId, modelId: string): ModelInfo | undefined {
  return catalogs[provider].find((m) => m.id === modelId);
}

export function defaultModelFor(provider: ProviderId): ModelInfo {
  const models = catalogs[provider].filter((m) => m.free);
  return models.find((m) => m.default) ?? models[0] ?? (() => {
    throw new ProviderError('unsupported', `Nenhum modelo gratuito disponível para ${provider}.`, { provider });
  })();
}

/** Regra de gratuidade independente do catálogo (defesa em profundidade). */
export function isFreeModelId(provider: ProviderId, modelId: string): boolean {
  if (provider === 'local') return modelId === LOCAL_MODEL.id;
  const known = getModel(provider, modelId);
  if (known) return known.free === true;
  if (provider === 'openrouter') return modelId.endsWith(':free');
  return false;
}

/** Lança erro se o modelo não for gratuito. Usado antes de qualquer chamada. */
export function assertFreeModel(provider: ProviderId, modelId: string): ModelInfo {
  const model = getModel(provider, modelId);
  if (!model) {
    throw new ProviderError('not_found', `Modelo "${modelId}" não está no catálogo de ${provider}.`, { provider });
  }
  if (!model.free || !isFreeModelId(provider, modelId)) {
    throw new ProviderError('paid_model', `O modelo "${modelId}" não é gratuito e não pode ser usado.`, { provider });
  }
  return model;
}

/** Atualiza modelos remotos, mantendo apenas os marcados como gratuitos. */
export function mergeRemoteModels(provider: ProviderId, incoming: ModelInfo[]): ModelInfo[] {
  if (provider === 'local') return listModels('local');
  const current = catalogs[provider];
  const byId = new Map(current.map((m) => [m.id, m]));
  for (const model of incoming) {
    if (!model.free) continue;
    if (provider === 'openrouter' && !model.id.endsWith(':free')) continue;
    const existing = byId.get(model.id);
    // Preserva curadoria local (verificado, padrão, força de tarefa) ao atualizar metadados remotos.
    const merged: ModelInfo = existing
      ? {
          ...model,
          provider,
          free: true,
          qualityTier: existing.qualityTier,
          latencyHint: existing.latencyHint,
          strengths: existing.strengths ?? model.strengths,
          default: existing.default,
          verified: existing.verified,
          notes: existing.notes ?? model.notes,
        }
      : { ...model, provider, free: true };
    byId.set(model.id, merged);
  }
  catalogs[provider] = [...byId.values()];
  return listModels(provider);
}

/**
 * Sincroniza o catálogo com a listagem remota: remove modelos do provedor que
 * deixaram de existir e preserva a curadoria local dos que continuam.
 * Usa somente modelos gratuitos.
 */
export function syncRemoteModels(provider: ProviderId, incoming: ModelInfo[]): ModelInfo[] {
  if (provider === 'local') return listModels('local');
  const current = catalogs[provider];
  const byId = new Map(current.map((m) => [m.id, m]));
  const next = new Map<string, ModelInfo>();
  for (const model of incoming) {
    if (!model.free) continue;
    if (provider === 'openrouter' && !model.id.endsWith(':free')) continue;
    const existing = byId.get(model.id);
    const merged: ModelInfo = existing
      ? {
          ...model,
          provider,
          free: true,
          qualityTier: existing.qualityTier,
          latencyHint: existing.latencyHint,
          strengths: existing.strengths ?? model.strengths,
          default: existing.default,
          verified: existing.verified,
          notes: existing.notes ?? model.notes,
        }
      : { ...model, provider, free: true };
    next.set(model.id, merged);
  }
  if (next.size === 0) return listModels(provider);
  // Garante que existe um modelo padrão gratuito.
  if (![...next.values()].some((m) => m.default)) {
    const fallback = [...next.values()].find((m) => m.verified) ?? [...next.values()][0];
    if (fallback) fallback.default = true;
  }
  catalogs[provider] = [...next.values()];
  return listModels(provider);
}

/** Restaura o catálogo inicial (usado por testes). */
export function resetRegistry(): void {
  catalogs.local = [LOCAL_MODEL];
  catalogs.groq = [...GROQ_SEED_MODELS];
  catalogs.gemini = [...GEMINI_SEED_MODELS];
  catalogs.openrouter = [...OPENROUTER_SEED_MODELS];
}

export function supportsRequirement(model: ModelInfo, requirement: string): boolean {
  switch (requirement) {
    case 'vision':
      return model.capabilities.vision;
    case 'audio':
      return model.capabilities.audio;
    case 'tools':
      return model.capabilities.tools;
    case 'json':
      return model.capabilities.json;
    case 'long_context':
      return model.capabilities.maxContext >= 200_000;
    default:
      return true;
  }
}

export function strengthScore(model: ModelInfo, taskType: TaskType): number {
  if (!model.strengths) return 0;
  const idx = model.strengths.indexOf(taskType);
  return idx >= 0 ? 3 - Math.min(2, idx) : 0;
}
