import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { resetRegistry } from '../../src/core/registry.ts';
import type { ProviderId } from '../../src/core/types.ts';
import { ProviderError } from '../../src/core/errors.ts';
import { HealthStore } from '../../src/core/health.ts';
import { Orchestrator } from '../../src/orchestrator.ts';
import type { AdapterMap } from '../../src/orchestrator.ts';
import { buildPanel, testProviderConnection } from '../../src/panel.ts';
import { okCompletion, stubAdapter } from '../helpers.ts';
import type { StubAdapter } from '../helpers.ts';

const FAKE_KEYS = {
  groq: 'gsk_SUPER_SECRET_KEY_1234567890',
  gemini: 'AIzaSUPERSECRETKEY1234567890',
  openrouter: 'sk-or-v1-supersecretkey1234567890',
};

let adapters: Record<ProviderId, StubAdapter>;
let orchestrator: Orchestrator;

beforeEach(() => {
  resetRegistry();
  adapters = {
    local: stubAdapter('local', (req) => okCompletion('local', 'eidra-local-1', 'ok', { latencyMs: 3 })),
    groq: stubAdapter('groq', (req) => okCompletion('groq', req.model, 'ok', { latencyMs: 120 }), { key: FAKE_KEYS.groq }),
    gemini: stubAdapter('gemini', (req) => okCompletion('gemini', req.model, 'ok', { latencyMs: 300 }), { key: FAKE_KEYS.gemini }),
    openrouter: stubAdapter('openrouter', () => okCompletion('openrouter', 'liquid/lfm-3-1.7b:free', 'ok'), {
      key: FAKE_KEYS.openrouter,
    }),
  };
  orchestrator = new Orchestrator({ adapters: adapters as unknown as AdapterMap, health: new HealthStore() });
});

test('painel: nunca expõe chaves completas e mostra todos os campos', () => {
  const panel = buildPanel(orchestrator);
  const json = JSON.stringify(panel);
  for (const key of Object.values(FAKE_KEYS)) {
    assert.ok(!json.includes(key), `chave completa vazou: ${key}`);
  }
  assert.equal(panel.policy.freeOnly, true);
  assert.equal(panel.policy.autoPaidModels, false);
  assert.equal(panel.policy.fallbackToPaid, false);
  assert.equal(panel.providers.length, 4);
  const groq = panel.providers.find((p) => p.id === 'groq')!;
  assert.equal(groq.name, 'Groq API');
  assert.equal(groq.keyHint, '••••7890');
  assert.equal(groq.configured, true);
  assert.equal(groq.status, 'untested');
  assert.equal(groq.activeModel, 'openai/gpt-oss-20b');
  assert.equal(groq.lastTest, null);
  assert.equal(groq.avgLatencyMs, null);
  assert.equal(groq.available, true);
  assert.ok(groq.models.length >= 2);
  assert.deepEqual(
    panel.providers.map((p) => p.activeModel),
    ['eidra-local-1', 'openai/gpt-oss-20b', 'gemini-3.5-flash-lite', 'nvidia/nemotron-3-ultra-550b-a55b:free'],
  );
});

test('testar conexão: sucesso atualiza último teste, latência e status', async () => {
  const result = await testProviderConnection(orchestrator, 'groq');
  assert.equal(result.ok, true);
  assert.equal(result.model, 'openai/gpt-oss-20b');
  assert.equal(result.latencyMs, 120);
  assert.equal(result.replyPreview, 'ok');
  assert.equal(adapters.groq.calls.length, 1);
  assert.equal(adapters.groq.calls[0].maxTokens, 256);
  assert.deepEqual(adapters.groq.calls[0].messages, [{ role: 'user', content: 'Responda apenas: ok' }]);

  const panel = buildPanel(orchestrator);
  const groq = panel.providers.find((p) => p.id === 'groq')!;
  assert.equal(groq.status, 'ok');
  assert.equal(groq.lastTest?.ok, true);
  assert.equal(groq.lastTest?.latencyMs, 120);
  assert.equal(groq.avgLatencyMs, 120);
  assert.equal(groq.usage.calls, 1);
  assert.equal(groq.usage.successes, 1);
  assert.ok(!JSON.stringify(panel).includes(FAKE_KEYS.groq));
});

test('testar conexão: 429 marca limite, erro recente e indisponibilidade temporária', async () => {
  adapters.gemini.setBehavior(() => {
    throw new ProviderError('rate_limit', 'Quota exceeded para chave xyz', {
      provider: 'gemini',
      status: 429,
      retryAfterMs: 30_000,
    });
  });
  const result = await testProviderConnection(orchestrator, 'gemini');
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, 'rate_limit');
  const panel = buildPanel(orchestrator);
  const gemini = panel.providers.find((p) => p.id === 'gemini')!;
  assert.equal(gemini.status, 'rate_limited');
  assert.equal(gemini.available, false);
  assert.ok(gemini.cooldownMsRemaining > 0);
  assert.equal(gemini.recentErrors[0].code, 'rate_limit');
  assert.equal(gemini.lastTest?.ok, false);
});

test('testar conexão: provedor sem chave e modelo pago são recusados', async () => {
  const noKey = stubAdapter('openrouter', () => okCompletion('openrouter', 'x', 'ok'), {
    configured: false,
    key: null,
  });
  const orch = new Orchestrator({
    adapters: { ...adapters, openrouter: noKey } as unknown as AdapterMap,
  });
  const panel = buildPanel(orch);
  const or = panel.providers.find((p) => p.id === 'openrouter')!;
  assert.equal(or.status, 'missing_key');
  assert.equal(or.available, false);
  assert.equal(or.keyHint, null);
  const result = await testProviderConnection(orch, 'openrouter');
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, 'config');
  assert.equal(noKey.calls.length, 0);

  const cached = await testProviderConnection(orchestrator, 'groq', { model: 'openai/gpt-4o' });
  assert.equal(cached.ok, false);
  assert.equal(cached.errorCode, 'paid_model');
  assert.equal(adapters.groq.calls.length, 0);
});

test('painel: provedor com falha recente fica degradado após teste OK anterior', async () => {
  await testProviderConnection(orchestrator, 'groq');
  adapters.groq.setBehavior(() => {
    throw new ProviderError('server', 'erro transitório', { provider: 'groq', status: 503 });
  });
  await assert.rejects(
    () => orchestrator.complete({ mode: 'groq', allowFallback: false, messages: [{ role: 'user', content: 'oi' }] }),
    ProviderError,
  );
  const groq = buildPanel(orchestrator).providers.find((p) => p.id === 'groq')!;
  assert.equal(groq.status, 'degraded');
  assert.equal(groq.usage.failures, 1);
  assert.match(groq.recentErrors[0].message, /erro transitório/);
});
