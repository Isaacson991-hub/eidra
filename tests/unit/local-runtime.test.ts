// Testes do adaptador generativo local com servidor HTTP simulado.
// Os testes reais com llama.cpp + modelo carregado ficam em scripts/local-test.ts.

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ProviderError } from '../../src/core/errors.ts';
import { setFetchImpl } from '../../src/core/http.ts';
import { HealthStore } from '../../src/core/health.ts';
import { Router } from '../../src/core/router.ts';
import type { ChatMessage, ProviderId } from '../../src/core/types.ts';
import { LocalRuntimeAdapter } from '../../src/providers/local-runtime.ts';

const CONFIG = {
  enabled: true,
  baseUrl: 'http://local.test:8080',
  apiKey: null,
  modelAlias: 'eidra-local-1',
  timeoutMs: 10_000,
  maxTokens: 256,
  maxConcurrency: 1,
};

const PROPS = {
  model_alias: 'eidra-local-1',
  model_path: '/srv/models/qwen2.5-1.5b-instruct-q4_k_m.gguf',
  build_info: 'b13494-test',
  total_slots: 1,
  default_generation_settings: { n_ctx: 4096, params: { temperature: 0.8 } },
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function sseResponse(lines: string[]): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) controller.enqueue(enc.encode(`${line}\n\n`));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

afterEach(() => setFetchImpl(null));

test('local runtime: probeAuth lê /health e /props e expõe estado sanitizado', async () => {
  setFetchImpl(async (input) => {
    const url = String(input);
    if (url.endsWith('/health')) return jsonResponse({ status: 'ok' });
    if (url.endsWith('/props')) return jsonResponse(PROPS);
    return jsonResponse({ error: { message: 'rota inesperada' } }, 404);
  });
  const adapter = new LocalRuntimeAdapter({ config: CONFIG });
  const probe = await adapter.probeAuth();
  assert.equal(probe.ok, true);
  assert.match(probe.detail, /llama\.cpp/);
  assert.equal(adapter.isAvailable(), true);
  const info = adapter.runtimeInfo();
  assert.equal(info.state, 'ok');
  assert.equal(info.loadedModel, 'qwen2.5-1.5b-instruct-q4_k_m.gguf');
  assert.equal(info.version, 'b13494-test');
  assert.equal(info.contextSize, 4096);
  assert.equal(info.totalSlots, 1);
  assert.equal(info.baseUrl, 'http://local.test:8080');
  assert.equal(info.maxConcurrency, 1);
  assert.equal(info.maxTokens, 256);
  assert.equal(JSON.stringify(info).includes('apiKey'), true);
  assert.equal(JSON.stringify(info).includes('supertoken'), false);
});

test('local runtime: completa com streaming, usage e tokens por segundo', async () => {
  setFetchImpl(async (input, init) => {
    const url = String(input);
    if (url.endsWith('/chat/completions')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      assert.equal(body.stream, true);
      assert.equal(body.model, 'eidra-local-1');
      assert.equal(body.max_tokens, 100);
      assert.deepEqual(body.stream_options, { include_usage: true });
      return sseResponse([
        'data: {"model":"eidra-local-1","choices":[{"delta":{"content":"Olá"}}]}',
        'data: {"model":"eidra-local-1","choices":[{"delta":{"content":" mundo"},"finish_reason":"stop"}]}',
        'data: {"choices":[],"usage":{"prompt_tokens":40,"completion_tokens":2,"total_tokens":42},"timings":{"predicted_per_second":12.5,"prompt_per_second":50}}',
        'data: [DONE]',
      ]);
    }
    return jsonResponse({}, 404);
  });
  const adapter = new LocalRuntimeAdapter({ config: CONFIG });
  const deltas: string[] = [];
  const res = await adapter.complete(
    {
      model: 'eidra-local-1',
      messages: [{ role: 'user', content: 'oi' }],
      maxTokens: 100,
      temperature: 0.4,
    },
    (d) => deltas.push(d),
  );
  assert.deepEqual(deltas, ['Olá', ' mundo']);
  assert.equal(res.text, 'Olá mundo');
  assert.equal(res.model, 'eidra-local-1');
  assert.equal(res.usage?.completionTokens, 2);
  assert.equal(res.streamEvents, 3);
  assert.equal(res.deltas, 2);
  const info = adapter.runtimeInfo();
  assert.equal(info.tokensPerSecond, 12.5);
  assert.equal(info.promptTokensPerSecond, 50);
  assert.equal(info.lastGeneration?.completionTokens, 2);
  assert.equal(adapter.isAvailable(), true);
});

test('local runtime: suporta chamadas de ferramentas nativas e JSON schema', async () => {
  let seenBody: Record<string, unknown> | null = null;
  setFetchImpl(async (_input, init) => {
    seenBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    return jsonResponse({
      model: 'eidra-local-1',
      choices: [
        {
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: '',
            tool_calls: [
              { id: 'c1', type: 'function', function: { name: 'calcular', arguments: '{"expressao":"2+2"}' } },
            ],
          },
        },
      ],
      usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 },
    });
  });
  const adapter = new LocalRuntimeAdapter({ config: CONFIG });
  const res = await adapter.complete({
    model: 'eidra-local-1',
    messages: [{ role: 'user', content: 'Quanto é 2+2?' }],
    tools: [{ type: 'function', function: { name: 'calcular', description: 'calcula', parameters: { type: 'object' } } }],
    json: true,
    responseSchema: { type: 'object' },
  });
  assert.equal(seenBody!.tool_choice, 'auto');
  assert.ok(Array.isArray(seenBody!.tools));
  const rf = seenBody!.response_format as Record<string, unknown>;
  assert.equal(rf.type, 'json_schema');
  assert.equal(res.finishReason, 'tool_calls');
  assert.deepEqual(res.toolCalls, [{ id: 'c1', name: 'calcular', arguments: '{"expressao":"2+2"}' }]);
});

test('local runtime: runtime fora do ar gera erro unavailable sem vazar a chave', async () => {
  process.env.EIDRA_LOCAL_API_KEY = 'chave-local-secreta-123456';
  try {
    setFetchImpl(async () => {
      throw new TypeError('fetch failed: connect ECONNREFUSED 127.0.0.1:8080');
    });
    const adapter = new LocalRuntimeAdapter({ config: { ...CONFIG, apiKey: 'chave-local-secreta-123456' } });
    await assert.rejects(
      () => adapter.complete({ model: 'eidra-local-1', messages: [{ role: 'user', content: 'oi' }] }),
      (e: unknown) => {
        assert.ok(e instanceof ProviderError);
        assert.equal(e.code, 'unavailable');
        assert.match(e.message, /EIDRA Local indisponível/);
        assert.match(e.message, /local:start/);
        assert.ok(!e.message.includes('chave-local-secreta-123456'));
        return true;
      },
    );
    assert.equal(adapter.isAvailable(), false);
    assert.equal(adapter.runtimeInfo().state, 'unavailable');
    // probeAuth também informa indisponibilidade, sem lançar.
    const probe = await adapter.probeAuth();
    assert.equal(probe.ok, false);
    assert.equal(probe.modelsFound, 0);
  } finally {
    delete process.env.EIDRA_LOCAL_API_KEY;
  }
});

test('local runtime: resposta vazia é repetida uma vez antes de falhar', async () => {
  let calls = 0;
  setFetchImpl(async () => {
    calls += 1;
    if (calls === 1) {
      return jsonResponse({ model: 'eidra-local-1', choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '' } }], usage: { prompt_tokens: 10, completion_tokens: 0, total_tokens: 10 } });
    }
    return jsonResponse({ model: 'eidra-local-1', choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'resposta na segunda tentativa' } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });
  });
  const adapter = new LocalRuntimeAdapter({ config: CONFIG });
  const res = await adapter.complete({ model: 'eidra-local-1', messages: [{ role: 'user', content: 'oi' }] });
  assert.equal(calls, 2);
  assert.equal(res.text, 'resposta na segunda tentativa');
  assert.equal(res.usage?.completionTokens, 5);

  // Se as duas tentativas vierem vazias, o erro tipado aparece sem marcar o runtime como indisponível.
  setFetchImpl(async () =>
    jsonResponse({ model: 'eidra-local-1', choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '' } }] }),
  );
  await assert.rejects(
    () => adapter.complete({ model: 'eidra-local-1', messages: [{ role: 'user', content: 'oi' }] }),
    (e: unknown) => e instanceof ProviderError && e.code === 'empty_response',
  );
  assert.equal(adapter.isAvailable(), true);
});

test('local runtime: HTTP 503 loading vira unavailable e 401 vira auth', async () => {
  setFetchImpl(async () => jsonResponse({ error: { message: 'Loading model' } }, 503));
  const adapter = new LocalRuntimeAdapter({ config: CONFIG });
  await assert.rejects(
    () => adapter.complete({ model: 'eidra-local-1', messages: [{ role: 'user', content: 'oi' }] }),
    (e: unknown) => e instanceof ProviderError && e.code === 'unavailable' && /carregando/i.test(e.message),
  );
  setFetchImpl(async () => jsonResponse({ error: { message: 'Invalid API Key' } }, 401));
  await assert.rejects(
    () => adapter.complete({ model: 'eidra-local-1', messages: [{ role: 'user', content: 'oi' }] }),
    (e: unknown) => e instanceof ProviderError && e.code === 'auth' && /EIDRA_LOCAL_API_KEY/.test(e.message),
  );
});

test('local runtime: valida modelo, imagens, cancelamento e limite de saída', async () => {
  const adapter = new LocalRuntimeAdapter({ config: CONFIG });
  await assert.rejects(
    () => adapter.complete({ model: 'gpt-x', messages: [{ role: 'user', content: 'oi' }] }),
    (e: unknown) => e instanceof ProviderError && e.code === 'not_found',
  );
  await assert.rejects(
    () =>
      adapter.complete({
        model: 'eidra-local-1',
        messages: [{ role: 'user', content: 'veja', images: [{ mime: 'image/png', dataBase64: 'AAAA' }] }],
      }),
    (e: unknown) => e instanceof ProviderError && e.code === 'unsupported',
  );
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => adapter.complete({ model: 'eidra-local-1', messages: [{ role: 'user', content: 'oi' }], signal: controller.signal }),
    (e: unknown) => e instanceof ProviderError && e.code === 'cancelled',
  );

  let sentMaxTokens = 0;
  setFetchImpl(async (_input, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    sentMaxTokens = Number(body.max_tokens);
    return jsonResponse({
      model: 'eidra-local-1',
      choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }],
      usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 },
    });
  });
  await adapter.complete({ model: 'eidra-local-1', messages: [{ role: 'user', content: 'oi' }], maxTokens: 99999 });
  assert.equal(sentMaxTokens, CONFIG.maxTokens, 'deve respeitar o limite máximo configurado');
});

test('local runtime: limite de concorrência enfileira a segunda requisição', async () => {
  let active = 0;
  let maxActive = 0;
  let calls = 0;
  let releaseFirst: (() => void) | null = null;
  setFetchImpl(async () => {
    const firstCall = ++calls === 1;
    active += 1;
    maxActive = Math.max(maxActive, active);
    if (firstCall) {
      await new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
    }
    active -= 1;
    return jsonResponse({
      model: 'eidra-local-1',
      choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }],
    });
  });
  const adapter = new LocalRuntimeAdapter({ config: { ...CONFIG, maxConcurrency: 1 } });
  const first = adapter.complete({ model: 'eidra-local-1', messages: [{ role: 'user', content: '1' }] });
  const second = adapter.complete({ model: 'eidra-local-1', messages: [{ role: 'user', content: '2' }] });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(active, 1, 'o runtime só deve receber uma inferência por vez');
  (releaseFirst as unknown as () => void)();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.text, 'ok');
  assert.equal(b.text, 'ok');
  assert.equal(maxActive, 1);
});

test('roteador: modo Local nunca inclui provedores externos, mesmo indisponível', () => {
  const health = new HealthStore();
  const router = new Router({
    health,
    isConfigured: (p: ProviderId) => ['local', 'groq', 'gemini', 'openrouter'].includes(p),
    isAvailable: (p) => (p === 'local' ? false : true),
  });
  const local = router.route({ mode: 'local', messages: [{ role: 'user', content: 'oi' }] });
  assert.equal(local.selected?.provider, 'local');
  assert.equal(local.candidates.length, 1);
  assert.equal(local.candidates[0].provider, 'local');
  assert.match(local.reason, /sem fallback para provedores externos/);

  // No modo Local, a Mirada responde texto sem imagem (visão só é exigida com imagem real).
  const sightText = router.route({ mode: 'local', moduleId: 'mirada', messages: [{ role: 'user', content: 'oi' }] });
  assert.equal(sightText.selected?.provider, 'local');
  assert.ok(!sightText.requires.includes('vision'), `requires inesperado: ${sightText.requires.join(',')}`);
  const sightImage = router.route({
    mode: 'auto',
    moduleId: 'mirada',
    messages: [{ role: 'user', content: 'descreva', images: [{ mime: 'image/png', dataBase64: 'AAAA' }] }],
  });
  assert.notEqual(sightImage.selected?.provider, 'local');

  // Em automático, local indisponível é excluído e um externo responde.
  const auto = router.route({ mode: 'auto', messages: [{ role: 'user', content: 'oi' }] });
  assert.notEqual(auto.selected?.provider, 'local');
  assert.ok(auto.candidates.every((c) => c.provider !== 'local'));
});

test('roteador: local é real no automático e assume tarefas complexas quando não há externos', () => {
  const health = new HealthStore();
  const all = ['local', 'groq', 'gemini', 'openrouter'] as ProviderId[];
  const routerAll = new Router({
    health,
    isConfigured: (p) => all.includes(p),
    isAvailable: () => true,
  });
  const simple = routerAll.route({ mode: 'auto', messages: [{ role: 'user', content: 'oi' }] });
  assert.equal(simple.selected?.provider, 'local');
  const complex: ChatMessage[] = [
    { role: 'user', content: 'Analise detalhadamente a arquitetura do sistema, aponte riscos, premissas e melhorias.' },
  ];
  const withExternal = routerAll.route({ mode: 'auto', messages: complex });
  assert.notEqual(withExternal.selected?.provider, 'local');
  assert.ok(withExternal.candidates.some((c) => c.provider === 'local'), 'local segue candidato como fallback');

  const routerLocalOnly = new Router({
    health,
    isConfigured: (p) => p === 'local',
    isAvailable: () => true,
  });
  const alone = routerLocalOnly.route({ mode: 'auto', messages: complex });
  assert.equal(alone.selected?.provider, 'local');
});
