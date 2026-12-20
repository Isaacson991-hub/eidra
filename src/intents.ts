// Fios de Intenção: sequência de etapas com aprovação humana e isolamento por conta.

import { randomUUID } from 'node:crypto';
import { ProviderError, redactSecrets } from './core/errors.ts';
import type { ModuleId, ProviderId, RoutingMode } from './core/types.ts';
import type { Orchestrator } from './orchestrator.ts';

export type IntentStepStatus =
  | 'pending'
  | 'awaiting_approval'
  | 'approved'
  | 'rejected'
  | 'running'
  | 'done'
  | 'failed';

export interface IntentStep {
  id: string;
  description: string;
  moduleId?: ModuleId;
  requiresApproval: boolean;
  status: IntentStepStatus;
  output?: string;
  error?: string;
  provider?: ProviderId;
  model?: string;
  completedAt?: string;
}

export interface IntentThread {
  id: string;
  accountId: string;
  title: string;
  steps: IntentStep[];
  status: 'open' | 'running' | 'blocked' | 'completed' | 'failed';
  createdAt: string;
  updatedAt: string;
}

export interface RunThreadOptions {
  mode?: RoutingMode;
  model?: string;
  timeoutMs?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
}

export class IntentThreadService {
  private readonly threads = new Map<string, IntentThread>();
  private readonly orchestrator: Orchestrator;
  private readonly now: () => number;
  private readonly newId: () => string;

  constructor(
    orchestrator: Orchestrator,
    options: { now?: () => number; newId?: () => string } = {},
  ) {
    this.orchestrator = orchestrator;
    this.now = options.now ?? Date.now;
    this.newId = options.newId ?? randomUUID;
  }

  private assertAccount(accountId: string): string {
    const clean = typeof accountId === 'string' ? accountId.trim() : '';
    if (clean.length === 0) throw new ProviderError('bad_request', 'accountId é obrigatório.');
    return clean;
  }

  create(
    accountId: string,
    title: string,
    steps: Array<{ description: string; moduleId?: ModuleId; requiresApproval?: boolean }>,
  ): IntentThread {
    const account = this.assertAccount(accountId);
    const cleanTitle = title.trim();
    if (!cleanTitle) throw new ProviderError('bad_request', 'O fio precisa de um título.');
    if (!Array.isArray(steps) || steps.length === 0) {
      throw new ProviderError('bad_request', 'O fio precisa de pelo menos uma etapa.');
    }
    const ts = new Date(this.now()).toISOString();
    const thread: IntentThread = {
      id: this.newId(),
      accountId: account,
      title: cleanTitle,
      steps: steps.map((s) => {
        const description = s.description.trim();
        if (!description) throw new ProviderError('bad_request', 'Etapa sem descrição.');
        return {
          id: this.newId(),
          description,
          ...(s.moduleId ? { moduleId: s.moduleId } : {}),
          requiresApproval: Boolean(s.requiresApproval),
          status: s.requiresApproval ? 'awaiting_approval' : 'pending',
        };
      }),
      status: 'open',
      createdAt: ts,
      updatedAt: ts,
    };
    this.threads.set(thread.id, thread);
    return this.snapshot(thread);
  }

  private find(accountId: string, threadId: string): IntentThread {
    const account = this.assertAccount(accountId);
    const thread = this.threads.get(threadId);
    // Não revela existência de fios de outra conta.
    if (!thread || thread.accountId !== account) {
      throw new ProviderError('not_found', 'Fio de Intenção não encontrado.');
    }
    return thread;
  }

  private snapshot(thread: IntentThread): IntentThread {
    return { ...thread, steps: thread.steps.map((s) => ({ ...s })) };
  }

  get(accountId: string, threadId: string): IntentThread | null {
    try {
      return this.snapshot(this.find(accountId, threadId));
    } catch {
      return null;
    }
  }

  list(accountId: string): IntentThread[] {
    const account = this.assertAccount(accountId);
    return [...this.threads.values()]
      .filter((t) => t.accountId === account)
      .map((t) => this.snapshot(t));
  }

  approve(accountId: string, threadId: string, stepId: string): IntentThread {
    const thread = this.find(accountId, threadId);
    const step = thread.steps.find((s) => s.id === stepId);
    if (!step) throw new ProviderError('not_found', 'Etapa não encontrada.');
    if (step.status !== 'awaiting_approval') {
      throw new ProviderError('bad_request', `Etapa não está aguardando aprovação (status: ${step.status}).`);
    }
    step.status = 'approved';
    thread.updatedAt = new Date(this.now()).toISOString();
    if (thread.status === 'blocked') thread.status = 'open';
    return this.snapshot(thread);
  }

  reject(accountId: string, threadId: string, stepId: string): IntentThread {
    const thread = this.find(accountId, threadId);
    const step = thread.steps.find((s) => s.id === stepId);
    if (!step) throw new ProviderError('not_found', 'Etapa não encontrada.');
    if (step.status !== 'awaiting_approval') {
      throw new ProviderError('bad_request', `Etapa não está aguardando aprovação (status: ${step.status}).`);
    }
    step.status = 'rejected';
    thread.updatedAt = new Date(this.now()).toISOString();
    if (thread.steps.every((s) => s.status === 'done' || s.status === 'rejected')) thread.status = 'completed';
    return this.snapshot(thread);
  }

  /**
   * Executa as etapas em ordem. Etapas que exigem aprovação bloqueiam o fio
   * até aprovação humana explícita.
   */
  async run(accountId: string, threadId: string, options: RunThreadOptions = {}): Promise<IntentThread> {
    const thread = this.find(accountId, threadId);
    thread.status = 'running';
    thread.updatedAt = new Date(this.now()).toISOString();

    for (let i = 0; i < thread.steps.length; i++) {
      const step = thread.steps[i];
      if (step.status === 'done' || step.status === 'rejected') continue;
      if (step.status === 'awaiting_approval') {
        thread.status = 'blocked';
        thread.updatedAt = new Date(this.now()).toISOString();
        return this.snapshot(thread);
      }
      if (step.status !== 'pending' && step.status !== 'approved') continue;

      const previousStatus = step.status;
      step.status = 'running';
      thread.updatedAt = new Date(this.now()).toISOString();
      try {
        const response = await this.orchestrator.complete({
          messages: [
            {
              role: 'system',
              content: `Fio de Intenção "${thread.title}" — etapa ${i + 1} de ${thread.steps.length}. Execute apenas esta etapa, sem antecipar as seguintes.`,
            },
            { role: 'user', content: step.description },
          ],
          moduleId: step.moduleId,
          mode: options.mode ?? 'auto',
          model: options.model,
          timeoutMs: options.timeoutMs,
          maxTokens: options.maxTokens ?? 512,
          signal: options.signal,
          onDelta: options.onDelta,
          accountId: thread.accountId,
          intentThreadId: thread.id,
        });
        step.status = 'done';
        step.output = response.text;
        step.provider = response.provider;
        step.model = response.model;
        step.completedAt = new Date(this.now()).toISOString();
      } catch (error) {
        const pe =
          error instanceof ProviderError
            ? error
            : new ProviderError('network', error instanceof Error ? error.message : String(error));
        if (pe.code === 'cancelled') {
          step.status = previousStatus;
          thread.status = 'open';
          thread.updatedAt = new Date(this.now()).toISOString();
          throw pe;
        }
        step.status = 'failed';
        step.error = redactSecrets(pe.message, 200);
        thread.status = 'failed';
        thread.updatedAt = new Date(this.now()).toISOString();
        throw pe;
      }
    }

    const hasAwaiting = thread.steps.some((s) => s.status === 'awaiting_approval');
    const allFinished = thread.steps.every((s) => s.status === 'done' || s.status === 'rejected');
    thread.status = hasAwaiting ? 'blocked' : allFinished ? 'completed' : 'open';
    thread.updatedAt = new Date(this.now()).toISOString();
    return this.snapshot(thread);
  }
}
