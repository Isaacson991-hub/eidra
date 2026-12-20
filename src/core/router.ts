// Roteamento inteligente: tarefa, complexidade, disponibilidade, limites gratuitos,
// recursos necessários e tempo de resposta. Nunca escolhe modelo pago.

import { ProviderError } from './errors.ts';
import type { HealthStore } from './health.ts';
import { MODULES } from '../modules.ts';
import {
  getModel,
  listModels,
  strengthScore,
  supportsRequirement,
} from './registry.ts';
import type {
  ChatMessage,
  Complexity,
  Modality,
  ModelInfo,
  ModuleId,
  ProviderId,
  RoutingMode,
  TaskType,
} from './types.ts';
import { PROVIDER_IDS } from './types.ts';

export interface RouteInput {
  mode?: RoutingMode;
  model?: string;
  taskType?: TaskType;
  complexity?: Complexity;
  requires?: Modality[];
  messages: ChatMessage[];
  moduleId?: ModuleId;
}

export interface Candidate {
  provider: ProviderId;
  model: string;
  score: number;
  reason: string;
  manual: boolean;
}

export interface RoutingDecision {
  mode: RoutingMode;
  taskType: TaskType;
  complexity: Complexity;
  requires: Modality[];
  candidates: Candidate[];
  selected: Candidate | null;
  reason: string;
  inferred: { taskType: boolean; complexity: boolean };
}

const LOCAL_TASKS: TaskType[] = ['conversa', 'simples', 'extracao', 'resumo', 'calculo'];
const HIGH_COMPLEXITY_TASKS: TaskType[] = ['codigo', 'plano', 'analise', 'criativo'];

function lastUserText(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') return messages[i].content.trim();
  }
  return '';
}

function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function inferTaskType(messages: ChatMessage[], moduleId?: ModuleId): TaskType {
  const text = stripAccents(lastUserText(messages).toLowerCase());
  if (text.length === 0) return moduleId ? MODULES[moduleId].defaultTaskType : 'conversa';
  if (/^(oi|ola|bom dia|boa tarde|boa noite|ok|ping|teste|hello|hey)[\s!.,?]*$/.test(text)) return 'simples';
  if (/```|\b(codigo|funcao|function|bug|refator|typescript|javascript|python|sql|classe|compilar|algoritmo)\b/.test(text)) {
    return 'codigo';
  }
  if (/\b(plano|roadmap|etapas|passos|checklist|planeje|cronograma)\b/.test(text)) return 'plano';
  if (/\b(analise|compare|avalie|avaliacao|riscos|critique|revise|pros e contras)\b/.test(text)) return 'analise';
  if (/\b(poema|historia|roteiro|slogan|brainstorm|ideias criativas|conte uma)\b/.test(text)) return 'criativo';
  if (/\b(resuma|resumo|sumarize|sintetize)\b/.test(text)) return 'resumo';
  if (/\b(extraia|extrair|palavras-chave|palavras chave|liste os itens|em json)\b/.test(text)) return 'extracao';
  if (/\b(traduza|traduzir|translate|em ingles|em espanhol)\b/.test(text)) return 'traducao';
  if (/\b(calcule|quanto e|some|soma|multiplique|multiplicacao)\b/.test(text)) return 'calculo';
  if (text.length <= 80) return 'conversa';
  return moduleId ? MODULES[moduleId].defaultTaskType : 'conversa';
}

export function inferComplexity(text: string, taskType: TaskType): Complexity {
  const clean = text.trim();
  const markers =
    Number(/detalhad|profund|arquitetura|passo a passo completo|justifique/.test(clean)) +
    Number(clean.split('?').length > 2);
  if (clean.length > 600 || markers >= 2) return 3;
  if (clean.length > 140 || HIGH_COMPLEXITY_TASKS.includes(taskType)) return 2;
  return 1;
}

function pickModelFor(
  provider: ProviderId,
  input: { taskType: TaskType; complexity: Complexity; requires: Modality[]; explicitModel?: string },
  allowExplicit: boolean,
): { model: ModelInfo; score: number } | { error: ProviderError } | null {
  if (allowExplicit && input.explicitModel) {
    const model = getModel(provider, input.explicitModel);
    if (!model) {
      return { error: new ProviderError('not_found', `Modelo "${input.explicitModel}" não está no catálogo de ${provider}.`, { provider }) };
    }
    if (!model.free) {
      return { error: new ProviderError('paid_model', `O modelo "${model.id}" não é gratuito e não pode ser usado.`, { provider }) };
    }
    if (!input.requires.every((r) => supportsRequirement(model, r))) {
      return {
        error: new ProviderError('unsupported', `O modelo "${model.id}" não atende aos recursos exigidos (${input.requires.join(', ')}).`, { provider }),
      };
    }
    return { model, score: 0 };
  }
  const models = listModels(provider).filter(
    (m) => m.free && input.requires.every((r) => supportsRequirement(m, r)),
  );
  if (models.length === 0) return null;
  let best: ModelInfo | null = null;
  let bestScore = -Infinity;
  for (const m of models) {
    let score = 0;
    score += strengthScore(m, input.taskType) * 2;
    if (input.complexity === 3) score += m.qualityTier * 4;
    else if (input.complexity === 2) score += m.qualityTier * 3;
    else score += m.qualityTier === 3 ? 2 : 4;
    if (m.latencyHint === 'low') score += 2;
    if (m.latencyHint === 'high') score -= 2;
    if (m.default) score += 1;
    if (m.verified) score += 2;
    if (score > bestScore) {
      best = m;
      bestScore = score;
    }
  }
  return best ? { model: best, score: bestScore } : null;
}

function providerBaseScore(provider: ProviderId): number {
  switch (provider) {
    case 'local':
      return 80;
    case 'groq':
      return 70;
    case 'gemini':
      return 68;
    case 'openrouter':
      return 66;
  }
}

export interface RouterDeps {
  health: HealthStore;
  isConfigured: (provider: ProviderId) => boolean;
  /** Disponibilidade conhecida do provedor (undefined = ainda não verificada). */
  isAvailable?: (provider: ProviderId) => boolean | undefined;
  now?: () => number;
}

export class Router {
  private readonly health: HealthStore;
  private readonly isConfigured: (provider: ProviderId) => boolean;
  private readonly isAvailable: (provider: ProviderId) => boolean | undefined;
  private readonly now: () => number;

  constructor(deps: RouterDeps) {
    this.health = deps.health;
    this.isConfigured = deps.isConfigured;
    this.isAvailable = deps.isAvailable ?? (() => undefined);
    this.now = deps.now ?? Date.now;
  }

  route(input: RouteInput): RoutingDecision {
    const mode: RoutingMode = input.mode ?? 'auto';
    const moduleDef = input.moduleId ? MODULES[input.moduleId] : undefined;
    const inferredTask = input.taskType === undefined;
    const taskType: TaskType = input.taskType ?? inferTaskType(input.messages, input.moduleId);
    const text = lastUserText(input.messages);
    const inferredComplexity = input.complexity === undefined;
    let complexity: Complexity = input.complexity ?? inferComplexity(text, taskType);
    if (inferredComplexity && moduleDef?.complexityFloor && complexity < moduleDef.complexityFloor) {
      complexity = moduleDef.complexityFloor;
    }
    const hasImages = input.messages.some((m) => Array.isArray(m.images) && m.images.length > 0);
    const requires = [
      ...new Set<Modality>([
        ...(moduleDef?.requires ?? []).filter(
          // No modo Local, a Mirada pode responder texto sem imagem; visão só é exigida com imagem real.
          (r) => !(mode === 'local' && r === 'vision' && !hasImages),
        ),
        ...(input.requires ?? []),
        ...(hasImages ? (['vision'] as Modality[]) : []),
      ]),
    ];

    const autoCandidates: Candidate[] = [];
    const notes: string[] = [];

    for (const provider of PROVIDER_IDS) {
      if (!this.isConfigured(provider)) {
        notes.push(`${provider}: chave/configuração ausente`);
        continue;
      }
      const health = this.health.get(provider);
      const cooling = provider !== 'local' && this.health.isCoolingDown(provider);
      if (cooling) {
        notes.push(`${provider}: em espera por limite 429`);
        continue;
      }
      // EIDRA Local é provedor de primeira classe: só sai do automático se o runtime
      // estiver comprovadamente indisponível ou se a tarefa exigir recurso que ele não tem.
      if (provider === 'local' && this.isAvailable(provider) === false) {
        notes.push('local: runtime local indisponível');
        continue;
      }
      // Cota diária gratuita do OpenRouter conhecida: evita esgotar.
      if (provider === 'openrouter' && health.rateLimit?.dailyFreeRemaining !== undefined && health.rateLimit.dailyFreeRemaining <= 0) {
        notes.push('openrouter: cota diária gratuita esgotada');
        continue;
      }

      const picked = pickModelFor(provider, { taskType, complexity, requires }, false);
      if (picked === null) {
        if (requires.length > 0) notes.push(`${provider}: sem modelo gratuito com ${requires.join(', ')}`);
        continue;
      }
      if ('error' in picked) {
        notes.push(`${provider}: ${picked.error.message}`);
        continue;
      }

      let score = providerBaseScore(provider);
      const model = picked.model;
      score += strengthScore(model, taskType) * 1.5;

      // O modelo local (1,5B em CPU) é prioridade em tarefas simples e continua
      // candidato em todas as tarefas. Em tarefas complexas, provedores externos
      // disponíveis pontuam mais; sem chaves, o local continua sendo escolhido.
      if (provider === 'local') {
        if (complexity >= 3) score -= 28;
        else if (complexity === 2 && HIGH_COMPLEXITY_TASKS.includes(taskType)) score -= 18;
        else if (!LOCAL_TASKS.includes(taskType)) score -= 8;
      }

      if (complexity === 3 && model.qualityTier >= 3) score += 6;
      if (complexity === 1 && model.latencyHint === 'low') score += 3;
      if (requires.includes('vision')) {
        if (provider === 'gemini') score += 10;
        if (provider === 'openrouter') score += 2;
      }
      if (requires.includes('long_context') && provider === 'gemini') score += 6;

      // Tempo de resposta medido tem prioridade sobre a estimativa.
      if (health.avgLatencyMs !== null) {
        if (health.avgLatencyMs < 600) score += 6;
        else if (health.avgLatencyMs < 1500) score += 3;
        else if (health.avgLatencyMs > 4000) score -= 8;
      } else {
        if (model.latencyHint === 'low') score += 2;
        if (model.latencyHint === 'high') score -= 3;
      }

      if (provider === 'openrouter') {
        score -= 6; // pool gratuito compartilhado tende a 429
        const remaining = health.rateLimit?.dailyFreeRemaining;
        if (remaining !== undefined) {
          if (remaining <= 5) score -= 25;
          else if (remaining <= 15) score -= 8;
        }
      }

      if (health.lastError) {
        const age = this.now() - Date.parse(health.lastError.at);
        if (Number.isFinite(age) && age >= 0 && age < 60_000) score -= 8;
      }

      autoCandidates.push({
        provider,
        model: model.id,
        score: Math.round(score * 10) / 10,
        reason: `${taskType}/${complexity}${requires.length ? ` +${requires.join('+')}` : ''}; grátis; ${model.latencyHint}; ${
          health.avgLatencyMs !== null ? `latência média ${health.avgLatencyMs}ms` : 'latência não medida'
        }`,
        manual: false,
      });
    }

    autoCandidates.sort((a, b) => b.score - a.score || PROVIDER_IDS.indexOf(a.provider) - PROVIDER_IDS.indexOf(b.provider));

    const candidates: Candidate[] = [];
    let reason = '';
    if (mode === 'local') {
      // Modo Local: nunca troca para provedor externo, nem em falha.
      if (!this.isConfigured('local')) {
        throw new ProviderError('config', 'O EIDRA Local está desativado no servidor (EIDRA_LOCAL_ENABLED=0).', { provider: 'local' });
      }
      const pickedLocal = pickModelFor('local', { taskType, complexity, requires, explicitModel: input.model }, true);
      if (pickedLocal === null) {
        throw new ProviderError(
          'unsupported',
          `O EIDRA Local não atende aos recursos exigidos (${requires.join(', ')}). Nenhum provedor externo foi acionado.`,
          { provider: 'local' },
        );
      }
      if ('error' in pickedLocal) throw pickedLocal.error;
      candidates.push({
        provider: 'local',
        model: pickedLocal.model.id,
        score: 100,
        reason: 'seleção manual do EIDRA Local',
        manual: true,
      });
      reason = 'Modo manual: EIDRA Local selecionado pelo usuário (sem fallback para provedores externos).';
    } else if (mode !== 'auto') {
      const adapterConfigured = this.isConfigured(mode);
      const manualHealth = this.health.get(mode);
      const manualQuotaExhausted =
        mode === 'openrouter' &&
        manualHealth.rateLimit?.dailyFreeRemaining !== undefined &&
        manualHealth.rateLimit.dailyFreeRemaining <= 0;
      if (!adapterConfigured) {
        reason = `Provedor manual ${mode} sem configuração; usando roteamento automático.`;
      } else if (this.health.isCoolingDown(mode)) {
        reason = `Provedor manual ${mode} em espera por limite 429; usando fallback automático.`;
      } else if (manualQuotaExhausted) {
        reason = `Provedor manual ${mode} com cota diária gratuita esgotada; usando roteamento automático.`;
      } else {
        const picked = pickModelFor(
          mode,
          { taskType, complexity, requires, explicitModel: input.model },
          true,
        );
        if (picked === null) {
          reason = `Provedor manual ${mode} não tem modelo gratuito com os recursos exigidos; usando roteamento automático.`;
        } else if ('error' in picked) {
          throw picked.error;
        } else {
          candidates.push({
            provider: mode,
            model: picked.model.id,
            score: 100,
            reason: 'seleção manual do usuário',
            manual: true,
          });
          reason = `Modo manual: ${mode} com modelo ${picked.model.id}.`;
        }
      }
    }

    if (mode !== 'local') {
      for (const c of autoCandidates) {
        if (candidates.some((x) => x.provider === c.provider)) continue;
        candidates.push(c);
      }
    }

    if (candidates.length === 0) {
      const detail = notes.length > 0 ? ` (${notes.join('; ')})` : '';
      throw new ProviderError(
        'unsupported',
        `Nenhum provedor gratuito disponível atende a esta solicitação${detail}.`,
      );
    }

    const selected = candidates[0] ?? null;
    if (!reason) {
      reason = selected
        ? `Auto: ${selected.provider}/${selected.model} escolhido (score ${selected.score}) para tarefa ${taskType}, complexidade ${complexity}.`
        : 'Sem candidatos.';
    }

    return {
      mode,
      taskType,
      complexity,
      requires,
      candidates,
      selected,
      reason,
      inferred: { taskType: inferredTask, complexity: inferredComplexity },
    };
  }
}
