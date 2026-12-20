import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ProviderError } from '../../src/core/errors.ts';
import { resetRegistry } from '../../src/core/registry.ts';
import type { ProviderId } from '../../src/core/types.ts';
import { ChatService } from '../../src/chat.ts';
import { IntentThreadService } from '../../src/intents.ts';
import { Orchestrator } from '../../src/orchestrator.ts';
import type { AdapterMap } from '../../src/orchestrator.ts';
import { okCompletion, stubAdapter } from '../helpers.ts';
import type { StubAdapter } from '../helpers.ts';

let adapters: Record<ProviderId, StubAdapter>;
let orchestrator: Orchestrator;

function makeAdapters(): Record<ProviderId, StubAdapter> {
  return {
    local: stubAdapter('local', (req, onDelta) => {
      onDelta?.(`eco:`);
      onDelta?.(req.messages[req.messages.length - 1].content);
      return okCompletion('local', 'eidra-local-1', `eco:${req.messages[req.messages.length - 1].content}`);
    }),
    groq: stubAdapter('groq', (req, onDelta) => {
      onDelta?.(`[${req.messages[req.messages.length - 1].content}]`);
      return okCompletion('groq', req.model, `[${req.messages[req.messages.length - 1].content}]`);
    }),
    gemini: stubAdapter('gemini', (req) => okCompletion('gemini', req.model, `gemini:${req.messages.length}`)),
    openrouter: stubAdapter('openrouter', (req) => okCompletion('openrouter', req.model, 'openrouter ok')),
  };
}

beforeEach(() => {
  resetRegistry();
  adapters = makeAdapters();
  orchestrator = new Orchestrator({ adapters: adapters as unknown as AdapterMap });
});

test('chat: histórico persiste, inclui contexto e isola contas e conversas', async () => {
  const chat = new ChatService(orchestrator);
  const deltas: string[] = [];
  const first = await chat.send({
    accountId: 'conta-a',
    conversationId: 'c1',
    mode: 'local',
    message: 'primeira mensagem',
    onDelta: (d) => deltas.push(d),
  });
  assert.equal(first.provider, 'local');
  assert.equal(first.streamed, true);
  assert.equal(deltas.join(''), 'eco:primeira mensagem');
  assert.equal(deltas.join(''), first.text);

  const historyA = chat.getHistory('conta-a', 'c1');
  assert.deepEqual(historyA, [
    { role: 'user', content: 'primeira mensagem' },
    { role: 'assistant', content: 'eco:primeira mensagem' },
  ]);

  // Outra conta não vê o histórico.
  assert.deepEqual(chat.getHistory('conta-b', 'c1'), []);
  assert.equal(chat.clear('conta-b', 'c1'), false);
  assert.equal(chat.getHistory('conta-a', 'c1').length, 2);

  // Outra conversa da mesma conta também é isolada.
  assert.deepEqual(chat.getHistory('conta-a', 'c2'), []);

  // Mensagem seguinte envia o histórico para o modelo (contexto de conversa).
  chat.getHistory('conta-a', 'c1'); // cópia, não altera o interno
  await chat.send({ accountId: 'conta-a', conversationId: 'c1', mode: 'local', message: 'segunda' });
  const sent = adapters.local.calls[adapters.local.calls.length - 1].messages;
  assert.deepEqual(
    sent.map((m) => m.content),
    ['primeira mensagem', 'eco:primeira mensagem', 'segunda'],
  );
  assert.equal(chat.getHistory('conta-a', 'c1').length, 4);
  assert.equal(chat.conversationCount('conta-a'), 1);
  assert.equal(chat.clear('conta-a', 'c1'), true);
  assert.equal(chat.getHistory('conta-a', 'c1').length, 0);
});

test('chat: conta obrigatória, mensagem vazia e erro não poluem o histórico', async () => {
  const chat = new ChatService(orchestrator);
  await assert.rejects(
    () => chat.send({ accountId: '', message: 'oi' }),
    (e: unknown) => e instanceof ProviderError && e.code === 'bad_request',
  );
  await assert.rejects(
    () => chat.send({ accountId: 'a', message: '   ' }),
    (e: unknown) => e instanceof ProviderError && e.code === 'bad_request',
  );
  for (const key of Object.keys(adapters) as ProviderId[]) {
    adapters[key].setBehavior(() => {
      throw new ProviderError('server', 'falha', { provider: key, status: 500 });
    });
  }
  await assert.rejects(
    () => chat.send({ accountId: 'conta-erro', message: 'oi', mode: 'groq' }),
    ProviderError,
  );
  assert.equal(chat.getHistory('conta-erro').length, 0, 'mensagem com falha não entra no histórico');
});

test('chat: limites de histórico descartam mensagens antigas', async () => {
  const chat = new ChatService(orchestrator, { maxHistory: 4 });
  for (let i = 0; i < 4; i++) {
    await chat.send({ accountId: 'a', mode: 'local', message: `m${i}` });
  }
  const history = chat.getHistory('a');
  assert.equal(history.length, 4);
  assert.equal(history[0].content, 'm2');
  assert.equal(history[3].content, 'eco:m3');
});

test('Fios de Intenção: aprovação humana bloqueia e libera etapas', async () => {
  const threads = new IntentThreadService(orchestrator);
  const created = threads.create('conta-a', 'Lançamento', [
    { description: 'Liste os objetivos', moduleId: 'nucleo' },
    { description: 'Escreva o anúncio', moduleId: 'musa', requiresApproval: true },
  ]);
  assert.equal(created.status, 'open');
  assert.equal(created.steps[0].status, 'pending');
  assert.equal(created.steps[1].status, 'awaiting_approval');

  const blocked = await threads.run('conta-a', created.id, { mode: 'local' });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.steps[0].status, 'done');
  assert.equal(blocked.steps[1].status, 'awaiting_approval');
  assert.equal(blocked.steps[0].provider, 'local');
  assert.match(blocked.steps[0].output!, /Liste os objetivos/);

  // Outra conta não pode ver, aprovar nem executar.
  assert.equal(threads.get('conta-b', created.id), null);
  assert.deepEqual(threads.list('conta-b'), []);
  assert.throws(
    () => threads.approve('conta-b', created.id, created.steps[1].id),
    (e: unknown) => e instanceof ProviderError && e.code === 'not_found',
  );
  await assert.rejects(
    () => threads.run('conta-b', created.id, { mode: 'local' }),
    (e: unknown) => e instanceof ProviderError && e.code === 'not_found',
  );

  const approved = threads.approve('conta-a', created.id, created.steps[1].id);
  assert.equal(approved.steps[1].status, 'approved');
  const finished = await threads.run('conta-a', created.id, { mode: 'local' });
  assert.equal(finished.status, 'completed');
  assert.equal(finished.steps.every((s) => s.status === 'done'), true);
  assert.match(finished.steps[1].output!, /Escreva o anúncio/);
  assert.equal(threads.list('conta-a').length, 1);
});

test('Fios de Intenção: rejeição e cancelamento', async () => {
  const threads = new IntentThreadService(orchestrator);
  const t = threads.create('a', 'Fluxo', [
    { description: 'Etapa um', requiresApproval: true },
    { description: 'Etapa dois' },
  ]);
  threads.reject('a', t.id, t.steps[0].id);
  const afterReject = await threads.run('a', t.id, { mode: 'local' });
  assert.equal(afterReject.steps[0].status, 'rejected');
  assert.equal(afterReject.steps[1].status, 'done');
  assert.equal(afterReject.status, 'completed');
  assert.equal(afterReject.steps.length, 2);
  assert.equal(adapters.local.calls.length, 1, 'etapa rejeitada não é executada');

  // Cancelamento durante etapa volta a etapa para pendente e não marca falha.
  const t2 = threads.create('a', 'Cancelável', [{ description: 'Etapa longa' }]);
  adapters.local.setBehavior(() => {
    throw new ProviderError('cancelled', 'cancelado', { provider: 'local' });
  });
  await assert.rejects(
    () => threads.run('a', t2.id, { mode: 'local' }),
    (e: unknown) => e instanceof ProviderError && e.code === 'cancelled',
  );
  const state = threads.get('a', t2.id)!;
  assert.equal(state.steps[0].status, 'pending');
  assert.equal(state.status, 'open');
});

test('Fios de Intenção: erro de provedor marca etapa como falha e não executa as seguintes', async () => {
  const threads = new IntentThreadService(orchestrator);
  const t = threads.create('a', 'Com falha', [{ description: 'Etapa um' }, { description: 'Etapa dois' }]);
  for (const key of Object.keys(adapters) as ProviderId[]) {
    adapters[key].setBehavior(() => {
      throw new ProviderError('server', 'falha simulada', { provider: key, status: 500 });
    });
  }
  await assert.rejects(
    () => threads.run('a', t.id, { mode: 'local' }),
    ProviderError,
  );
  const state = threads.get('a', t.id)!;
  assert.equal(state.status, 'failed');
  assert.equal(state.steps[0].status, 'failed');
  assert.equal(state.steps[1].status, 'pending');
  assert.match(state.steps[0].error!, /falha simulada/);
});
