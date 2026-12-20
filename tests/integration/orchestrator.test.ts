import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ProviderError } from '../../src/core/errors.ts';
import { resetRegistry } from '../../src/core/registry.ts';
import type { ProviderId } from '../../src/core/types.ts';
import { Orchestrator } from '../../src/orchestrator.ts';
import type { AdapterMap } from '../../src/orchestrator.ts';
import { okCompletion, stubAdapter } from '../helpers.ts';
import type { StubAdapter } from '../helpers.ts';

let adapters: Record<ProviderId, StubAdapter>;
let orchestrator: Orchestrator;

function makeAdapters(): Record<ProviderId, StubAdapter> {
  return {
    local: stubAdapter('local', (req) => okCompletion('local', 'eidra-local-1', 'resposta local', { latencyMs: 2 })),
    groq: stubAdapter('groq', (req) => okCompletion('groq', req.model, 'resposta groq', { latencyMs: 50 })),
    gemini: stubAdapter('gemini', (req) => okCompletion('gemini', req.model, 'resposta gemini', { latencyMs: 80 })),
    openrouter: stubAdapter('openrouter', (req) => okCompletion('openrouter', req.model, 'resposta openrouter', { latencyMs: 60 })),
  };
}

const complexMsg = [{ role: 'user' as const, content: 'Escreva um código TypeScript para ordenar uma lista e explique a complexidade.' }];

beforeEach(() => {
  resetRegistry();
  adapters = makeAdapters();
  orchestrator = new Orchestrator({ adapters: adapters as unknown as AdapterMap });
});

test('fallback automático: primeiro provedor falha com 429 e o próximo gratuito responde', async () => {
  const first = orchestrator.plan({ mode: 'auto', messages: complexMsg }).selected!;
  assert.notEqual(first.provider, 'local');
  adapters[first.provider].setBehavior(() => {
    throw new ProviderError('rate_limit', 'limite atingido', { provider: first.provider, status: 429, retryAfterMs: 20_000 });
  });

  const res = await orchestrator.complete({ mode: 'auto', messages: complexMsg });
  assert.equal(res.usedFallback, true);
  assert.notEqual(res.provider, first.provider);
  assert.equal(res.attempts.length, 2);
  assert.equal(res.attempts[0].ok, false);
  assert.equal(res.attempts[0].errorCode, 'rate_limit');
  assert.equal(res.attempts[1].ok, true);
  assert.equal(res.routedBy, 'auto');
  assert.equal(res.free, true);
  const health = orchestrator.health.get(first.provider);
  assert.equal(health.failures, 1);
  assert.equal(health.recentErrors[0].code, 'rate_limit');
  assert.ok(orchestrator.health.isCoolingDown(first.provider));
  const remaining = orchestrator.health.cooldownRemainingMs(first.provider);
  assert.ok(remaining > 19_000 && remaining <= 20_000, `cooldown inesperado: ${remaining}`);

  // Próxima chamada não deve insistir no provedor em espera.
  const callsBefore = adapters[first.provider].calls.length;
  const second = await orchestrator.complete({ mode: 'auto', messages: complexMsg });
  assert.notEqual(second.provider, first.provider);
  assert.equal(adapters[first.provider].calls.length, callsBefore);
});

test('seleção manual e allowFallback=false bloqueiam o fallback', async () => {
  adapters.groq.setBehavior(() => {
    throw new ProviderError('server', 'erro interno', { provider: 'groq', status: 503 });
  });
  await assert.rejects(
    () => orchestrator.complete({ mode: 'groq', allowFallback: false, messages: [{ role: 'user', content: 'oi' }] }),
    (e: unknown) => e instanceof ProviderError && e.code === 'server',
  );
  assert.equal(adapters.gemini.calls.length, 0);
  assert.equal(adapters.local.calls.length, 0);

  const res = await orchestrator.complete({ mode: 'groq', messages: [{ role: 'user', content: 'oi' }] });
  assert.equal(res.usedFallback, true);
  assert.notEqual(res.provider, 'groq');
  assert.equal(res.requestedMode, 'groq');
  assert.equal(res.routedBy, 'manual');
});

test('seleção manual de provedor funciona sem fallback', async () => {
  const res = await orchestrator.complete({ mode: 'gemini', messages: complexMsg });
  assert.equal(res.provider, 'gemini');
  assert.equal(res.usedFallback, false);
  assert.equal(res.routedBy, 'manual');
  assert.match(res.model, /gemini/);
  assert.deepEqual(adapters.gemini.calls.map((c) => c.model), [res.model]);
});

test('cancelamento não aciona fallback e propaga o erro', async () => {
  adapters.groq.setBehavior(() => {
    throw new ProviderError('cancelled', 'Requisição cancelada pelo usuário.', { provider: 'groq' });
  });
  await assert.rejects(
    () => orchestrator.complete({ mode: 'groq', messages: complexMsg }),
    (e: unknown) => {
      assert.ok(e instanceof ProviderError);
      assert.equal(e.code, 'cancelled');
      return true;
    },
  );
  assert.equal(adapters.gemini.calls.length, 0);
  assert.equal(adapters.local.calls.length, 0);
});

test('streaming: falha antes do primeiro delta permite fallback', async () => {
  adapters.groq.setBehavior(() => {
    throw new ProviderError('network', 'conexão caiu', { provider: 'groq' });
  });
  const deltas: string[] = [];
  adapters.gemini.setBehavior(async (req, onDelta) => {
    onDelta?.('Gemi');
    onDelta?.('ni');
    return okCompletion('gemini', req.model, 'Gemini', { latencyMs: 40 });
  });
  const res = await orchestrator.complete({
    mode: 'groq',
    messages: complexMsg,
    onDelta: (d) => deltas.push(d),
  });
  assert.equal(res.provider, 'gemini');
  assert.equal(res.usedFallback, true);
  assert.equal(res.streamed, true);
  assert.deepEqual(deltas, ['Gemi', 'ni']);
  assert.equal(res.text, 'Gemini');
});

test('streaming: falha depois do primeiro delta não faz fallback', async () => {
  adapters.groq.setBehavior(async (req, onDelta) => {
    onDelta?.('parte um');
    throw new ProviderError('network', 'queda no meio do stream', { provider: 'groq', partialText: 'parte um' });
  });
  await assert.rejects(
    () => orchestrator.complete({ mode: 'groq', messages: complexMsg, onDelta: () => undefined }),
    (e: unknown) => {
      assert.ok(e instanceof ProviderError);
      assert.equal(e.code, 'network');
      assert.match(e.message, /Streaming interrompido/);
      assert.equal(e.partialText, 'parte um');
      assert.equal(e.attempts?.length, 1);
      return true;
    },
  );
  assert.equal(adapters.gemini.calls.length, 0);
});

test('módulo aplica instruções próprias e declara provedor compartilhado', async () => {
  const res = await orchestrator.complete({
    mode: 'groq',
    moduleId: 'forja',
    messages: [
      { role: 'system', content: 'Contexto adicional do usuário.' },
      { role: 'user', content: 'Escreva uma função de soma.' },
    ],
  });
  assert.equal(res.moduleId, 'forja');
  assert.equal(res.moduleName, 'Forja');
  assert.ok(res.disclosure);
  assert.match(res.disclosure!, /Forja/);
  assert.match(res.disclosure!, /Groq API/);
  assert.ok(res.disclosure!.includes(res.model), 'declaração deve citar o modelo usado');
  assert.match(res.disclosure!, /Não é um modelo independente/);
  const sent = adapters.groq.calls[0].messages;
  assert.equal(sent[0].role, 'system');
  assert.match(sent[0].content, /módulo Forja/);
  assert.match(sent[0].content, /provedor compartilhado Groq API/);
  assert.ok(sent[0].content.includes(res.model));
  assert.match(sent[0].content, /Contexto adicional do usuário/);
  assert.equal(sent[1].content, 'Escreva uma função de soma.');
  assert.equal(res.provider, 'groq');
  assert.equal(adapters.groq.calls[0].model, res.model);
});

test('erro paid_model não faz fallback', async () => {
  adapters.groq.setBehavior(() => {
    throw new ProviderError('paid_model', 'modelo pago bloqueado', { provider: 'groq' });
  });
  await assert.rejects(
    () => orchestrator.complete({ mode: 'groq', messages: complexMsg }),
    (e: unknown) => e instanceof ProviderError && e.code === 'paid_model',
  );
  assert.equal(adapters.gemini.calls.length, 0);
  assert.equal(adapters.local.calls.length, 0);
});

test('proteção contra loops: cada provedor é tentado uma vez e maxAttempts limita', async () => {
  for (const key of Object.keys(adapters) as ProviderId[]) {
    adapters[key].setBehavior(() => {
      throw new ProviderError('server', 'falha simulada', { provider: key, status: 500 });
    });
  }
  await assert.rejects(
    () => orchestrator.complete({ mode: 'auto', messages: complexMsg, taskType: 'conversa', complexity: 1 }),
    (e: unknown) => {
      assert.ok(e instanceof ProviderError);
      assert.equal(e.attempts?.length, 4);
      const providers = e.attempts!.map((a) => a.provider);
      assert.equal(new Set(providers).size, providers.length, 'provedor repetido');
      assert.ok(providers.includes('local'));
      return true;
    },
  );
  for (const key of Object.keys(adapters) as ProviderId[]) adapters[key].calls.length = 0;

  await assert.rejects(
    () =>
      orchestrator.complete({
        mode: 'auto',
        messages: complexMsg,
        taskType: 'conversa',
        complexity: 1,
        maxAttempts: 2,
      }),
    (e: unknown) => e instanceof ProviderError && e.attempts?.length === 2,
  );
  const totalCalls = Object.values(adapters).reduce((n, a) => n + a.calls.length, 0);
  assert.equal(totalCalls, 2);
});

test('telemetria registra sucesso, tokens, latência e erros sanitizados', async () => {
  adapters.groq.setBehavior((req) =>
    okCompletion('groq', req.model, 'ok', {
      latencyMs: 100,
      usage: { promptTokens: 5, completionTokens: 2, totalTokens: 7 },
      rateLimit: { limitRequests: 100, remainingRequests: 99, dailyFreeRemaining: 40, dailyFreeLimit: 50 },
    }),
  );
  await orchestrator.complete({ mode: 'groq', messages: [{ role: 'user', content: 'oi' }] });
  let h = orchestrator.health.get('groq');
  assert.equal(h.calls, 1);
  assert.equal(h.successes, 1);
  assert.equal(h.avgLatencyMs, 100);
  assert.equal(h.tokens.total, 7);
  assert.equal(h.lastModel, 'openai/gpt-oss-20b');
  assert.equal(h.rateLimit?.remainingRequests, 99);
  assert.equal(orchestrator.health.get('openrouter').rateLimit, null);

  adapters.groq.setBehavior(() => {
    throw new ProviderError('auth', 'chave inválida sk-supersecret1234567', { provider: 'groq', status: 401 });
  });
  await assert.rejects(
    () => orchestrator.complete({ mode: 'groq', allowFallback: false, messages: [{ role: 'user', content: 'oi' }] }),
    ProviderError,
  );
  h = orchestrator.health.get('groq');
  assert.equal(h.calls, 2);
  assert.equal(h.failures, 1);
  assert.equal(h.recentErrors[0].code, 'auth');
  assert.ok(!h.recentErrors[0].message.includes('sk-supersecret1234567'));
  assert.ok(!JSON.stringify(h).includes('sk-supersecret1234567'));
});

test('roteamento automático de visão escolhe modelo com visão', async () => {
  const res = await orchestrator.complete({
    mode: 'auto',
    moduleId: 'mirada',
    messages: [{ role: 'user', content: 'Descreva esta imagem.' }],
  });
  assert.notEqual(res.provider, 'local');
  assert.notEqual(res.provider, 'groq');
  assert.equal(res.moduleName, 'Mirada');
  assert.match(res.disclosure!, /Mirada/);
  assert.match(res.model, /gemini-.*flash|super-vl/);
});

test('local forçado em tarefa generativa responde com limite honesto', async () => {
  // Usa o adaptador real para verificar a resposta honesta do motor local.
  const { LocalAdapter } = await import('../../src/providers/local.ts');
  const real = new Orchestrator({
    adapters: { ...adapters, local: new LocalAdapter() } as unknown as AdapterMap,
  });
  const res = await real.complete({
    mode: 'local',
    allowFallback: false,
    taskType: 'codigo',
    messages: [{ role: 'user', content: 'Escreva um romance completo sobre dragões' }],
  });
  assert.equal(res.provider, 'local');
  assert.equal(res.finishReason, 'local_unsupported');
  assert.match(res.text, /não possui regra/);
});
