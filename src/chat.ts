// Chat com streaming, histórico por conversa e isolamento estrito entre contas.

import { ProviderError } from './core/errors.ts';
import type { ChatMessage, ModuleId, RoutingMode } from './core/types.ts';
import type { EidraResponse, Orchestrator } from './orchestrator.ts';

export interface ChatSession {
  accountId: string;
  conversationId: string;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface SendMessageInput {
  accountId: string;
  conversationId?: string;
  message: string;
  mode?: RoutingMode;
  model?: string;
  moduleId?: ModuleId;
  taskType?: import('./core/types.ts').TaskType;
  maxTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
}

export class ChatService {
  private readonly sessions = new Map<string, ChatSession>();
  private readonly orchestrator: Orchestrator;
  private readonly maxHistory: number;
  private readonly now: () => number;

  constructor(orchestrator: Orchestrator, options: { maxHistory?: number; now?: () => number } = {}) {
    this.orchestrator = orchestrator;
    this.maxHistory = options.maxHistory ?? 40;
    this.now = options.now ?? Date.now;
  }

  private static assertAccount(accountId: string): string {
    const clean = typeof accountId === 'string' ? accountId.trim() : '';
    if (clean.length === 0 || clean.length > 128) {
      throw new ProviderError('bad_request', 'accountId é obrigatório para isolar conversas por conta.');
    }
    return clean;
  }

  private key(accountId: string, conversationId: string): string {
    return `${ChatService.assertAccount(accountId)}::${conversationId}`;
  }

  private getOrCreate(accountId: string, conversationId: string): ChatSession {
    const account = ChatService.assertAccount(accountId);
    const k = this.key(account, conversationId);
    let session = this.sessions.get(k);
    if (!session) {
      const ts = new Date(this.now()).toISOString();
      session = { accountId: account, conversationId, messages: [], createdAt: ts, updatedAt: ts };
      this.sessions.set(k, session);
    }
    return session;
  }

  /** Retorna uma cópia do histórico. Outra conta nunca acessa esta conversa. */
  getHistory(accountId: string, conversationId = 'default'): ChatMessage[] {
    const k = this.key(accountId, conversationId);
    const session = this.sessions.get(k);
    if (!session || session.accountId !== accountId.trim()) return [];
    return session.messages.map((m) => ({ ...m }));
  }

  clear(accountId: string, conversationId = 'default'): boolean {
    const k = this.key(accountId, conversationId);
    const session = this.sessions.get(k);
    if (!session || session.accountId !== accountId.trim()) return false;
    this.sessions.delete(k);
    return true;
  }

  conversationCount(accountId?: string): number {
    if (accountId === undefined) return this.sessions.size;
    const account = ChatService.assertAccount(accountId);
    let n = 0;
    for (const s of this.sessions.values()) if (s.accountId === account) n++;
    return n;
  }

  async send(input: SendMessageInput): Promise<EidraResponse> {
    const account = ChatService.assertAccount(input.accountId);
    const conversationId = input.conversationId?.trim() || 'default';
    const message = typeof input.message === 'string' ? input.message.trim() : '';
    if (message.length === 0) {
      throw new ProviderError('bad_request', 'A mensagem não pode estar vazia.');
    }
    const session = this.getOrCreate(account, conversationId);
    const history = session.messages.slice(-this.maxHistory);
    const requestMessages: ChatMessage[] = [...history, { role: 'user', content: message }];

    const response = await this.orchestrator.complete({
      messages: requestMessages,
      mode: input.mode ?? 'auto',
      model: input.model,
      moduleId: input.moduleId,
      taskType: input.taskType,
      maxTokens: input.maxTokens,
      timeoutMs: input.timeoutMs,
      signal: input.signal,
      onDelta: input.onDelta,
      accountId: account,
    });

    const ts = new Date(this.now()).toISOString();
    session.messages.push({ role: 'user', content: message });
    session.messages.push({ role: 'assistant', content: response.text });
    if (session.messages.length > this.maxHistory) {
      session.messages.splice(0, session.messages.length - this.maxHistory);
    }
    session.updatedAt = ts;
    return response;
  }
}
