import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { resetRegistry } from '../../src/core/registry.ts';
import type { ProviderId } from '../../src/core/types.ts';
import { Orchestrator } from '../../src/orchestrator.ts';
import type { AdapterMap } from '../../src/orchestrator.ts';
import { createEidraServer } from '../../src/server.ts';
import type { EidraServer } from '../../src/server.ts';
import { okCompletion, stubAdapter } from '../helpers.ts';
import type { StubAdapter } from '../helpers.ts';

let adapters: Record<ProviderId, StubAdapter>;
let app: EidraServer;
let base = '';
let seq = 0;

function resetAdapters(): Record<ProviderId, StubAdapter> {
  return {
    local: stubAdapter('local', (req, onDelta) => {
      const text = 'resposta local de teste';
      onDelta?.(text);
      return okCompletion('local', 'eidra-local-1', text, { latencyMs: 4 });
    }),
    groq: stubAdapter('groq', (req, onDelta) => {
      onDelta?.('Olá');
      onDelta?.(' mundo');
      onDelta?.('!');
      return okCompletion('groq', 'openai/gpt-oss-20b', 'Olá mundo!', { latencyMs: 25 });
    }, { key: 'gsk_TRUSTED_TEST_KEY_abcdef987654' }),
    gemini: stubAdapter('gemini', (req) => okCompletion('gemini', req.model, 'ok gemini', { latencyMs: 40 }), {
      key: 'AIzaTRUSTEDTESTKEYabcdef987654',
    }),
    openrouter: stubAdapter('openrouter', () => okCompletion('openrouter', 'liquid/lfm-3-1.7b:free', 'ok openrouter'), {
      key: 'sk-or-v1-trustedtestkeyabcdef987654',
    }),
  };
}

before(async () => {
  adapters = resetAdapters();
  app = createEidraServer({ orchestrator: new Orchestrator({ adapters: adapters as unknown as AdapterMap }) });
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', () => resolve()));
  const port = (app.server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}`;
});

beforeEach(() => {
  adapters = resetAdapters();
});

after(async () => {
  await new Promise<void>((resolve) => app.server.close(() => resolve()));
});

async function api(pathname: string, init?: RequestInit): Promise<Response> {
  return fetch(`${base}${pathname}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
}

test('servidor: painel não vaza chaves e módulos somam nove', async () => {
  const res = await api('/api/providers');
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(!text.includes('gsk_TRUSTED_TEST_KEY_abcdef987654'));
  assert.ok(!text.includes('AIzaTRUSTEDTESTKEYabcdef987654'));
  assert.ok(!text.includes('sk-or-v1-trustedtestkeyabcdef987654'));
  const panel = JSON.parse(text);
  assert.equal(panel.providers.length, 4);
  assert.equal(panel.providers[1].keyHint, '••••7654');

  const modules = (await (await api('/api/modules')).json()) as any;
  assert.equal(modules.modules.length, 9);
  assert.ok(modules.modules.every((m: { sharedProviderNotice: string }) => m.sharedProviderNotice.length > 0));

  const models = (await (await api('/api/models?provider=local')).json()) as any;
  assert.equal(models.models.length, 1);
  assert.equal(models.models[0].id, 'eidra-local-1');
  assert.equal(models.models[0].provider, 'local');
});

test('servidor: chat não-stream, validação de conta e isolamento', async () => {
  const ok = await api('/api/chat', {
    method: 'POST',
    body: JSON.stringify({ accountId: 'conta-a', conversationId: 'x', message: 'oi', mode: 'local', stream: false }),
  });
  assert.equal(ok.status, 200);
  const body = (await ok.json()) as any;
  assert.equal(body.provider, 'local');
  assert.equal(body.text, 'resposta local de teste');
  assert.equal(body.free, true);
  assert.equal(app.chat.getHistory('conta-a', 'x').length, 2);
  assert.equal(app.chat.getHistory('conta-b', 'x').length, 0);

  const noAccount = await api('/api/chat', {
    method: 'POST',
    body: JSON.stringify({ message: 'oi', stream: false }),
  });
  assert.equal(noAccount.status, 400);

  const empty = await api('/api/chat', {
    method: 'POST',
    body: JSON.stringify({ accountId: 'conta-a', message: '   ', stream: false }),
  });
  assert.equal(empty.status, 400);

  const badMode = await api('/api/chat', {
    method: 'POST',
    body: JSON.stringify({ accountId: 'conta-a', message: 'oi', mode: 'pago', stream: false }),
  });
  assert.equal(badMode.status, 400);
});

test('servidor: chat com streaming SSE envia start, deltas e done com modelo', async () => {
  const res = await api('/api/chat', {
    method: 'POST',
    body: JSON.stringify({ accountId: 'conta-sse', message: 'oi', mode: 'groq', moduleId: 'forja', stream: true }),
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);
  const text = await res.text();
  const events = text
    .split('\n\n')
    .map((block) => block.split('\n').find((l) => l.startsWith('data: ')))
    .filter(Boolean)
    .map((line) => JSON.parse(line!.slice(6)));
  assert.equal(events[0].type, 'start');
  assert.deepEqual(events.filter((e) => e.type === 'delta').map((e) => e.text), ['Olá', ' mundo', '!']);
  const done = events.find((e) => e.type === 'done');
  assert.ok(done);
  assert.equal(done.provider, 'groq');
  assert.equal(done.model, 'openai/gpt-oss-20b');
  assert.equal(done.moduleName, 'Forja');
  assert.match(done.disclosure, /Groq API/);
  assert.match(done.disclosure, /openai\/gpt-0ss-20b|openai\/gpt-oss-20b/);
  assert.equal(done.usedFallback, false);
  assert.ok(!text.includes('gsk_TRUSTED_TEST_KEY_abcdef987654'));
});

test('servidor: endpoint de teste de conexão responde resultado e painel', async () => {
  const res = await api('/api/providers/groq/test', { method: 'POST', body: JSON.stringify({}) });
  assert.equal(res.status, 200);
  const data = (await res.json()) as any;
  assert.equal(data.result.ok, true);
  assert.equal(data.result.model, 'openai/gpt-oss-20b');
  const groq = data.panel.providers.find((p: { id: string }) => p.id === 'groq');
  assert.equal(groq.status, 'ok');
  assert.equal(groq.lastTest.ok, true);
  const unknown = await api('/api/providers/desconhecido/test', { method: 'POST', body: '{}' });
  assert.equal(unknown.status, 404);
});

test('servidor: Fios de Intenção com aprovação humana e isolamento', async () => {
  const createdRes = await api('/api/intents', {
    method: 'POST',
    body: JSON.stringify({
      accountId: 'conta-fio',
      title: 'Fluxo real',
      steps: [{ description: 'Etapa um' }, { description: 'Etapa dois', requiresApproval: true }],
    }),
  });
  assert.equal(createdRes.status, 201);
  const { thread } = (await createdRes.json()) as any;

  const run1Res = await api(`/api/intents/${thread.id}/run`, {
    method: 'POST',
    body: JSON.stringify({ accountId: 'conta-fio', mode: 'local' }),
  });
  assert.equal(run1Res.status, 200);
  const run1 = ((await run1Res.json()) as any).thread;
  assert.equal(run1.status, 'blocked');
  assert.equal(run1.steps[0].status, 'done');
  assert.equal(run1.steps[1].status, 'awaiting_approval');

  const approveOther = await api(`/api/intents/${thread.id}/steps/${run1.steps[1].id}/approve`, {
    method: 'POST',
    body: JSON.stringify({ accountId: 'conta-intrusa' }),
  });
  assert.equal(approveOther.status, 404);

  const otherList = (await (await api('/api/intents?accountId=conta-intrusa')).json()) as any;
  assert.deepEqual(otherList.threads, []);

  const approve = await api(`/api/intents/${thread.id}/steps/${run1.steps[1].id}/approve`, {
    method: 'POST',
    body: JSON.stringify({ accountId: 'conta-fio' }),
  });
  assert.equal(approve.status, 200);
  assert.equal(((await approve.json()) as any).thread.steps[1].status, 'approved');

  const run2Res = await api(`/api/intents/${thread.id}/run`, {
    method: 'POST',
    body: JSON.stringify({ accountId: 'conta-fio', mode: 'local' }),
  });
  const run2 = ((await run2Res.json()) as any).thread;
  assert.equal(run2.status, 'completed');
  assert.equal(run2.steps.every((s: { status: string }) => s.status === 'done'), true);
  seq++;
  assert.ok(seq > 0);
});

test('servidor: rota desconhecida e HTML do painel', async () => {
  const notFound = await api('/api/inexistente');
  assert.equal(notFound.status, 404);
  const html = await api('/');
  assert.equal(html.status, 200);
  const text = await html.text();
  assert.match(text, /Painel de provedores/);
  assert.match(text, /Testar conexão/);
  assert.match(text, /Automático/);
  assert.ok(!text.includes('gsk_TRUSTED_TEST_KEY_abcdef987654'));
  resetRegistry();
});
