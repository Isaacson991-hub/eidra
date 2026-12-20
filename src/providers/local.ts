// EIDRA Local: motor próprio determinístico. Não chama rede e não finge ser um LLM.

import { ProviderError } from '../core/errors.ts';
import { LOCAL_MODEL } from '../core/registry.ts';
import type {
  AuthProbeResult,
  ChatMessage,
  CompletionRequest,
  DeltaHandler,
  ModelInfo,
  ProviderAdapter,
  ProviderCompletion,
} from '../core/types.ts';

const STOPWORDS = new Set([
  'a', 'o', 'e', 'de', 'da', 'do', 'das', 'dos', 'em', 'um', 'uma', 'uns', 'umas', 'para', 'por', 'que',
  'com', 'sem', 'no', 'na', 'nos', 'nas', 'ao', 'aos', 'à', 'às', 'se', 'sua', 'seu', 'suas', 'seus',
  'como', 'mais', 'mas', 'ou', 'quando', 'onde', 'porque', 'sobre', 'entre', 'isso', 'isto', 'esse',
  'essa', 'este', 'esta', 'são', 'foi', 'ser', 'estar', 'tem', 'têm', 'já', 'não', 'sim', 'muito',
  'pode', 'qual', 'quais', 'quem', 'então', 'também', 'apenas', 'favor', 'the', 'of', 'and', 'to', 'in',
  'is', 'a', 'for', 'with', 'on', 'that', 'this', 'it', 'as', 'be', 'are',
]);

function lastUserMessage(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') return messages[i].content.trim();
  }
  return '';
}

function moduleNameFrom(messages: ChatMessage[]): string | null {
  const sys = messages.find((m) => m.role === 'system')?.content ?? '';
  const m = /módulo\s+([A-Za-zÀ-ÿ]+)/i.exec(sys);
  return m ? m[1] : null;
}

function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function countWords(text: string): number {
  const matches = text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu);
  return matches ? matches.length : 0;
}

function keywordCounts(text: string): Array<[string, number]> {
  const counts = new Map<string, number>();
  const tokens = stripAccents(text.toLowerCase()).match(/[a-z0-9]{3,}/g) ?? [];
  for (const tok of tokens) {
    if (STOPWORDS.has(tok)) continue;
    counts.set(tok, (counts.get(tok) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function extractPayload(text: string): string {
  const quoted = /["“”']([^"“”']{5,})["“”']/.exec(text);
  if (quoted) return quoted[1];
  const colon = text.indexOf(':');
  if (colon >= 0 && colon < text.length - 1) return text.slice(colon + 1).trim();
  return text;
}

function summarizeExtractive(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const sentences = clean.split(/(?<=[.!?])\s+/).filter((s) => s.length > 0);
  if (sentences.length <= 1) {
    const trimmed = clean.length > 240 ? `${clean.slice(0, 237)}...` : clean;
    return trimmed;
  }
  const picked: string[] = [];
  let total = 0;
  for (const s of sentences) {
    if (picked.length >= 2 || total + s.length > 360) break;
    picked.push(s);
    total += s.length;
  }
  return picked.join(' ');
}

function extractListItems(text: string): string[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const items: string[] = [];
  for (const line of lines) {
    const m = /^(?:[-*•]|\d+[.)])\s+(.+)$/.exec(line);
    if (m) items.push(m[1].trim());
  }
  return items;
}

/** Gera a resposta local com regras explícitas. */
export function localAnswer(messages: ChatMessage[], meta: CompletionRequest['meta'] = {}): { text: string; finishReason: string } {
  const user = lastUserMessage(messages);
  const norm = stripAccents(user.toLowerCase()).trim();
  const moduleName = moduleNameFrom(messages);
  const prefix = moduleName ? `[${moduleName} · EIDRA Local] ` : '';

  if (user.length === 0) {
    return { text: `${prefix}Nenhuma mensagem do usuário foi recebida.`, finishReason: 'stop' };
  }
  if (meta.moduleId === 'mirada' && messages.some((m) => m.content.includes('imagem'))) {
    // O local não processa imagens; apenas declara o limite.
    return {
      text: `${prefix}O motor local não interpreta imagens. Use um provedor com suporte a visão (Gemini ou OpenRouter).`,
      finishReason: 'local_unsupported',
    };
  }
  if (/^(oi|ola|olá|ola!|oi!|bom dia|boa tarde|boa noite|hello|hey)[\s!.,]*$/.test(norm)) {
    return { text: `${prefix}Olá! Sou o motor local da EIDRA, baseado em regras determinísticas.`, finishReason: 'stop' };
  }
  if (/^(ok|ping|teste|teste de conexao|teste de conexão)[\s!.,?]*$/.test(norm)) {
    return { text: `${prefix}ok`, finishReason: 'stop' };
  }

  const asksWordCount = /(quantas|numero de|número de|conte)\s+(as\s+)?palavras/.test(norm) || /word count/.test(norm);
  const asksCharCount = /(quantos|número de|numero de|conte)\s+(os\s+)?caracteres/.test(norm) || /character count/.test(norm);
  if (asksWordCount || asksCharCount) {
    const payload = extractPayload(user);
    const words = countWords(payload);
    const chars = payload.length;
    const charsNoSpace = payload.replace(/\s/g, '').length;
    return {
      text: `${prefix}Contagem: ${words} palavra(s), ${chars} caractere(s) (${charsNoSpace} sem espaços).`,
      finishReason: 'stop',
    };
  }

  if (/(palavras[- ]chave|keywords|termos principais|palavras chave)/.test(norm)) {
    const payload = extractPayload(user);
    const top = keywordCounts(payload).slice(0, 5);
    if (top.length === 0) {
      return { text: `${prefix}Não encontrei termos relevantes para extrair.`, finishReason: 'stop' };
    }
    const list = top.map(([w, c]) => `${w} (${c})`).join(', ');
    return { text: `${prefix}Palavras-chave mais frequentes: ${list}.`, finishReason: 'stop' };
  }

  if (/(resuma|resumo|sumarize|summarize)/.test(norm)) {
    const payload = extractPayload(user);
    const summary = summarizeExtractive(payload);
    return { text: `${prefix}Resumo extrativo (regras locais): ${summary}`, finishReason: 'stop' };
  }

  const listItems = extractListItems(user);
  if (listItems.length >= 2 && meta.taskType === 'extracao') {
    return {
      text: `${prefix}Itens encontrados (${listItems.length}): ${listItems.join('; ')}.`,
      finishReason: 'stop',
    };
  }

  if (meta.taskType === 'calculo') {
    const expr = /[-+*/()\d.,\s]+/.exec(user)?.[0]?.trim();
    if (expr && /^[\d\s+\-*/().,]+$/.test(expr)) {
      const sanitized = expr.replace(/,/g, '.');
      try {
        const value = Function(`"use strict"; return (${sanitized});`)() as unknown;
        if (typeof value === 'number' && Number.isFinite(value)) {
          return { text: `${prefix}Resultado: ${value}.`, finishReason: 'stop' };
        }
      } catch {
        // segue para resposta genérica
      }
    }
  }

  return {
    text: `${prefix}O motor local não possui regra para esta solicitação. O roteador automático deve usar um provedor remoto para tarefas generativas.`,
    finishReason: 'local_unsupported',
  };
}

export class LocalAdapter implements ProviderAdapter {
  readonly id = 'local' as const;
  readonly label = 'EIDRA Local';
  private readonly streamDelayMs: number;

  constructor(options: { streamDelayMs?: number } = {}) {
    this.streamDelayMs = options.streamDelayMs ?? 0;
  }

  configured(): boolean {
    return true;
  }

  keyHint(): string | null {
    return null;
  }

  async listModels(): Promise<ModelInfo[]> {
    return [LOCAL_MODEL];
  }

  async probeAuth(): Promise<AuthProbeResult> {
    return {
      ok: true,
      detail: 'Motor local sempre disponível (sem rede).',
      modelsFound: 1,
      latencyMs: 0,
      rateLimit: { note: 'Motor local próprio: não usa cota de API.' },
    };
  }

  async complete(req: CompletionRequest, onDelta?: DeltaHandler): Promise<ProviderCompletion> {
    const started = Date.now();
    if (req.signal?.aborted) {
      throw new ProviderError('cancelled', 'Requisição cancelada pelo usuário.', { provider: 'local' });
    }
    if (req.model !== LOCAL_MODEL.id) {
      throw new ProviderError('not_found', `Modelo "${req.model}" não está no catálogo de local.`, { provider: 'local' });
    }
    if (!Number.isFinite(req.timeoutMs ?? 10_000) || (req.timeoutMs ?? 10_000) <= 0) {
      throw new ProviderError('timeout', 'Tempo limite da requisição esgotado.', { provider: 'local' });
    }
    const answer = localAnswer(req.messages, req.meta);
    let text = answer.text;
    if (req.maxTokens && req.maxTokens > 0) {
      // Limita por palavras para respeitar o orçamento aproximado.
      const words = text.split(/\s+/);
      if (words.length > req.maxTokens) text = words.slice(0, req.maxTokens).join(' ');
    }
    if (onDelta) {
      const parts = text.match(/\S+\s*/g) ?? [text];
      for (const part of parts) {
        if (req.signal?.aborted) {
          throw new ProviderError('cancelled', 'Requisição cancelada pelo usuário.', {
            provider: 'local',
            partialText: text,
          });
        }
        if (this.streamDelayMs > 0) await new Promise((r) => setTimeout(r, this.streamDelayMs));
        onDelta(part);
      }
    }
    return {
      text,
      provider: 'local',
      model: LOCAL_MODEL.id,
      requestedModel: req.model,
      finishReason: answer.finishReason,
      latencyMs: Date.now() - started,
    };
  }
}
