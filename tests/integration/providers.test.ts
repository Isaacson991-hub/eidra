import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { setFetchImpl } from '../../src/core/http.ts';
import { ProviderError } from '../../src/core/errors.ts';
import { getModel, resetRegistry } from '../../src/core/registry.ts';
import { GeminiAdapter } from '../../src/providers/gemini.ts';
import { GroqAdapter } from '../../src/providers/groq.ts';
import { OpenRouterAdapter } from '../../src/providers/openrouter.ts';
import { abortedError, hangingFetch, jsonResponse, sseResponse } from '../helpers.ts';

afterEach(() => {
  setFetchImpl(null);
  resetRegistry();
});

const userMsg = [{ role: 'user' as const, content: 'Responda apenas: ok' }];

test('Groq: resposta simples, cabeçalhos e detalhes do corpo', async () => {
  let seenUrl = '';
  let seenInit: RequestInit | undefined;
  setFetchImpl(async (input, init) => {
    seenUrl = String(input);
    seenInit = init;
    return jsonResponse(
      {
        model: 'openai/gpt-oss-20b',
        choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 },
      },
      200,
      {
        'x-ratelimit-limit-requests': '100',
        'x-ratelimit-remaining-requests': '98',
        'x-ratelimit-limit-tokens': '6000',
        'x-ratelimit-remaining-tokens': '5500',
      },
    );
  });
  const adapter = new GroqAdapter({ apiKey: 'gsk_fake_secret_123456' });
  const res = await adapter.complete({ model: 'openai/gpt-oss-20b', messages: userMsg, maxTokens: 64 });
  assert.equal(seenUrl, 'https://api.groq.com/openai/v1/chat/completions');
  const headers = seenInit?.headers as Record<string, string>;
  assert.equal(headers.authorization, 'Bearer gsk_fake_secret_123456');
  const body = JSON.parse(String(seenInit?.body));
  assert.equal(body.model, 'openai/gpt-oss-20b');
  assert.equal(body.stream, false);
  assert.equal(body.max_tokens, 64);
  assert.equal(body.reasoning_effort, 'low');
  assert.equal(res.text, 'ok');
  assert.equal(res.model, 'openai/gpt-oss-20b');
  assert.equal(res.usage?.totalTokens, 6);
  assert.equal(res.finishReason, 'stop');
  assert.equal(res.rateLimit?.remainingRequests, 98);
  assert.equal(res.rateLimit?.limitRequests, 100);
});

test('Groq: streaming SSE monta o texto e informa deltas', async () => {
  setFetchImpl(async (_input, init) => {
    const body = JSON.parse(String(init?.body));
    assert.equal(body.stream, true);
    return sseResponse([
      'data: {"model":"openai/gpt-oss-20b","choices":[{"delta":{"role":"assistant","content":""},"finish_reason":null}]}\n\n',
      'data: {"model":"openai/gpt-oss-20b","choices":[{"delta":{"content":"Olá"},"finish_reason":null}]}\n\n',
      'data: {"model":"openai/gpt-oss-20b","choices":[{"delta":{"content":" mundo"},"finish_reason":"stop"}]}\n\n',
      'data: [DONE]\n\n',
    ]);
  });
  const adapter = new GroqAdapter({ apiKey: 'gsk_fake_secret_123456' });
  const deltas: string[] = [];
  const res = await adapter.complete(
    { model: 'openai/gpt-oss-20b', messages: userMsg, maxTokens: 64 },
    (d) => deltas.push(d),
  );
  assert.deepEqual(deltas, ['Olá', ' mundo']);
  assert.equal(res.text, 'Olá mundo');
  assert.equal(res.model, 'openai/gpt-oss-20b');
  assert.equal(res.finishReason, 'stop');
  assert.equal(res.deltas, 2);
});

test('Groq: 429 com Retry-After e mensagem sanitizada', async () => {
  setFetchImpl(async () =>
    jsonResponse(
      { error: { message: 'Rate limit reached. chave sk-secret1234567890' } },
      429,
      { 'retry-after': '7' },
    ),
  );
  const adapter = new GroqAdapter({ apiKey: 'gsk_fake_secret_123456' });
  await assert.rejects(
    () => adapter.complete({ model: 'openai/gpt-oss-20b', messages: userMsg }),
    (e: unknown) => {
      assert.ok(e instanceof ProviderError);
      assert.equal(e.code, 'rate_limit');
      assert.equal(e.status, 429);
      assert.equal(e.retryAfterMs, 7000);
      assert.ok(!e.message.includes('sk-secret1234567890'));
      return true;
    },
  );
});

test('Groq: 401 vira auth e modelo fora do catálogo nem chama a rede', async () => {
  let calls = 0;
  setFetchImpl(async () => {
    calls++;
    return jsonResponse({ error: { message: 'Invalid API Key' } }, 401);
  });
  const adapter = new GroqAdapter({ apiKey: 'gsk_fake_secret_123456' });
  await assert.rejects(
    () => adapter.complete({ model: 'openai/gpt-oss-20b', messages: userMsg }),
    (e: unknown) => e instanceof ProviderError && e.code === 'auth',
  );
  assert.equal(calls, 1);
  await assert.rejects(
    () => adapter.complete({ model: 'whisper-large-v3', messages: userMsg }),
    (e: unknown) => e instanceof ProviderError && e.code === 'not_found',
  );
  assert.equal(calls, 1, 'modelo inválido não deve chamar a API');
  const missing = new GroqAdapter({ apiKey: '' });
  assert.equal(missing.configured(), false);
  const probe = await missing.probeAuth();
  assert.equal(probe.ok, false);
  assert.match(probe.detail, /ausente/);
});

test('Groq: streaming com erro no meio do stream vira rate_limit', async () => {
  setFetchImpl(async () =>
    sseResponse([
      'data: {"choices":[{"delta":{"content":"oi"}}]}\n\n',
      'data: {"error":{"message":"rate limited","code":429}}\n\n',
    ]),
  );
  const adapter = new GroqAdapter({ apiKey: 'gsk_fake_secret_123456' });
  await assert.rejects(
    () => adapter.complete({ model: 'openai/gpt-oss-20b', messages: userMsg }, () => undefined),
    (e: unknown) => e instanceof ProviderError && e.code === 'rate_limit',
  );
});

test('Gemini: resposta simples usa cabeçalho de chave, envia system e ignora thought', async () => {
  let seenUrl = '';
  let seenInit: RequestInit | undefined;
  setFetchImpl(async (input, init) => {
    seenUrl = String(input);
    seenInit = init;
    return jsonResponse({
      modelVersion: 'gemini-3.5-flash-lite',
      candidates: [
        {
          content: { role: 'model', parts: [{ text: 'raciocínio interno', thought: true }, { text: 'ok' }] },
          finishReason: 'STOP',
        },
      ],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 1, totalTokenCount: 11 },
    });
  });
  const adapter = new GeminiAdapter({ apiKey: 'AIzaFakeSecretKey123456' });
  const res = await adapter.complete({
    model: 'gemini-3.5-flash-lite',
    messages: [{ role: 'system', content: 'Instrução do módulo.' }, ...userMsg],
    maxTokens: 256,
    json: true,
  });
  assert.equal(seenUrl, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
  assert.ok(!seenUrl.includes('AIzaFakeSecretKey123456'), 'chave não pode aparecer na URL');
  assert.ok(!seenUrl.includes('key='));
  const headers = seenInit?.headers as Record<string, string>;
  assert.equal(headers['x-goog-api-key'], 'AIzaFakeSecretKey123456');
  const body = JSON.parse(String(seenInit?.body));
  assert.deepEqual(body.systemInstruction, { parts: [{ text: 'Instrução do módulo.' }] });
  assert.deepEqual(body.contents, [{ role: 'user', parts: [{ text: 'Responda apenas: ok' }] }]);
  assert.equal(body.generationConfig.maxOutputTokens, 256);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.equal(res.text, 'ok');
  assert.equal(res.model, 'gemini-3.5-flash-lite');
  assert.equal(res.usage?.totalTokens, 11);
});

test('Gemini: streaming SSE e resposta vazia', async () => {
  setFetchImpl(async (input) => {
    assert.match(String(input), /:streamGenerateContent\?alt=sse$/);
    return sseResponse([
      'data: {"modelVersion":"gemini-3.5-flash-lite","candidates":[{"content":{"parts":[{"text":"1,"}]}}]}\n\n',
      'data: {"modelVersion":"gemini-3.5-flash-lite","candidates":[{"content":{"parts":[{"text":" 2"}]},"finishReason":"STOP"}],"usageMetadata":{"totalTokenCount":9}}\n\n',
    ]);
  });
  const adapter = new GeminiAdapter({ apiKey: 'AIzaFakeSecretKey123456' });
  const deltas: string[] = [];
  const res = await adapter.complete(
    { model: 'gemini-3.5-flash-lite', messages: userMsg },
    (d) => deltas.push(d),
  );
  assert.deepEqual(deltas, ['1,', ' 2']);
  assert.equal(res.text, '1, 2');
  assert.equal(res.usage?.totalTokens, 9);

  setFetchImpl(async () => jsonResponse({ modelVersion: 'gemini-3.5-flash-lite', candidates: [] }));
  await assert.rejects(
    () => adapter.complete({ model: 'gemini-3.5-flash-lite', messages: userMsg }),
    (e: unknown) => e instanceof ProviderError && e.code === 'empty_response',
  );
});

test('Gemini: 429 com retryDelay, 404 e modelo pago bloqueado', async () => {
  setFetchImpl(async () =>
    jsonResponse(
      { error: { code: 429, message: 'Quota exceeded', status: 'RESOURCE_EXHAUSTED', details: [{ retryDelay: '4s' }] } },
      429,
    ),
  );
  const adapter = new GeminiAdapter({ apiKey: 'AIzaFakeSecretKey123456' });
  await assert.rejects(
    () => adapter.complete({ model: 'gemini-3.5-flash-lite', messages: userMsg }),
    (e: unknown) => {
      assert.ok(e instanceof ProviderError);
      assert.equal(e.code, 'rate_limit');
      assert.equal(e.retryAfterMs, 4000);
      return true;
    },
  );
  setFetchImpl(async () => jsonResponse({ error: { code: 404, message: 'model no longer available' } }, 404));
  await assert.rejects(
    () => adapter.complete({ model: 'gemini-3.5-flash', messages: userMsg }),
    (e: unknown) => e instanceof ProviderError && e.code === 'not_found',
  );
  let calls = 0;
  setFetchImpl(async () => {
    calls++;
    return jsonResponse({});
  });
  await assert.rejects(
    () => adapter.complete({ model: 'gemini-3.1-pro-preview', messages: userMsg }),
    (e: unknown) => e instanceof ProviderError && e.code === 'not_found',
  );
  assert.equal(calls, 0, 'modelo fora do catálogo gratuito não pode chamar a API');
});

test('OpenRouter: só aceita :free; streaming e erro 429 do provedor', async () => {
  let calls = 0;
  let seenInit: RequestInit | undefined;
  setFetchImpl(async (input, init) => {
    calls++;
    seenInit = init;
    assert.match(String(input), /openrouter\.ai\/api\/v1\/chat\/completions$/);
    return sseResponse([
      'data: {"model":"liquid/lfm-3-1.7b:free","choices":[{"delta":{"content":"ok"}}]}\n\n',
      'data: {"model":"liquid/lfm-3-1.7b:free","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":1,"total_tokens":4}}\n\n',
      'data: [DONE]\n\n',
    ]);
  });
  const adapter = new OpenRouterAdapter({ apiKey: 'sk-or-v1-fake1234567890' });
  await assert.rejects(
    () => adapter.complete({ model: 'openai/gpt-4o', messages: userMsg }),
    (e: unknown) => e instanceof ProviderError && e.code === 'paid_model',
  );
  assert.equal(calls, 0, 'modelo pago não pode chamar a API');

  const deltas: string[] = [];
  const res = await adapter.complete(
    { model: 'liquid/lfm-3-1.7b:free', messages: userMsg },
    (d) => deltas.push(d),
  );
  assert.deepEqual(deltas, ['ok']);
  assert.equal(res.text, 'ok');
  assert.equal(res.usage?.totalTokens, 4);
  assert.equal(res.finishReason, 'stop');
  const headers = seenInit?.headers as Record<string, string>;
  assert.equal(headers.authorization, 'Bearer sk-or-v1-fake1234567890');
  assert.equal(headers['HTTP-Referer'], 'https://eidra.local');
  assert.equal(headers['X-Title'], 'EIDRA');

  setFetchImpl(async () =>
    jsonResponse(
      {
        error: {
          message: 'Provider returned error',
          code: 429,
          metadata: { raw: 'gemma is temporarily rate-limited upstream' },
        },
      },
      429,
    ),
  );
  await assert.rejects(
    () => adapter.complete({ model: 'liquid/lfm-3-1.7b:free', messages: userMsg }),
    (e: unknown) => e instanceof ProviderError && e.code === 'rate_limit' && e.retryAfterMs === 15_000,
  );
});

test('OpenRouter: listModels remoto mantém somente :free com preço zero e quota diária', async () => {
  setFetchImpl(async (input) => {
    const url = String(input);
    if (url.endsWith('/key')) {
      return jsonResponse({
        data: {
          is_free_tier: true,
          free_model_daily_requests: { used: 1, limit: 50, remaining: 49 },
        },
      });
    }
    if (url.endsWith('/models')) {
      return jsonResponse({
        data: [
          {
            id: 'teste/novo:free',
            name: 'Teste Novo',
            context_length: 128000,
            pricing: { prompt: '0', completion: '0' },
            architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
            supported_parameters: ['tools', 'response_format'],
          },
          {
            id: 'teste/pago:free',
            name: 'Pago',
            context_length: 128000,
            pricing: { prompt: '0.001', completion: '0.002' },
            architecture: { input_modalities: ['text'], output_modalities: ['text'] },
            supported_parameters: [],
          },
          {
            id: 'teste/pago2',
            name: 'Pago sem sufixo',
            context_length: 128000,
            pricing: { prompt: '0', completion: '0' },
            architecture: { input_modalities: ['text'], output_modalities: ['text'] },
            supported_parameters: [],
          },
        ],
      });
    }
    return jsonResponse({}, 404);
  });
  const adapter = new OpenRouterAdapter({ apiKey: 'sk-or-v1-fake1234567890' });
  const models = await adapter.listModels();
  const added = models.find((m) => m.id === 'teste/novo:free');
  assert.ok(added);
  assert.equal(added!.free, true);
  assert.equal(added!.capabilities.vision, true);
  assert.equal(getModel('openrouter', 'teste/pago:free'), undefined);
  assert.equal(getModel('openrouter', 'teste/pago2'), undefined);

  const probe = await adapter.probeAuth();
  assert.equal(probe.ok, true);
  assert.equal(probe.rateLimit?.dailyFreeRemaining, 49);
  assert.equal(probe.rateLimit?.dailyFreeLimit, 50);
  assert.match(probe.detail, /49\/50/);
});

test('timeout e cancelamento externo em adaptadores HTTP', async () => {
  setFetchImpl(hangingFetch);
  const adapter = new GroqAdapter({ apiKey: 'gsk_fake_secret_123456' });
  await assert.rejects(
    () => adapter.complete({ model: 'openai/gpt-oss-20b', messages: userMsg, timeoutMs: 25 }),
    (e: unknown) => e instanceof ProviderError && e.code === 'timeout',
  );

  const controller = new AbortController();
  setTimeout(() => controller.abort(), 15);
  await assert.rejects(
    () => adapter.complete({ model: 'openai/gpt-oss-20b', messages: userMsg, timeoutMs: 5_000, signal: controller.signal }),
    (e: unknown) => e instanceof ProviderError && e.code === 'cancelled',
  );

  const pre = new AbortController();
  pre.abort();
  await assert.rejects(
    () => adapter.complete({ model: 'openai/gpt-3', messages: userMsg }),
    (e: unknown) => e instanceof ProviderError && e.code === 'not_found',
  );

  // Falha de rede genérica
  setFetchImpl(async () => {
    throw abortedError();
  });
  const gemini = new GeminiAdapter({ apiKey: 'AIzaFakeSecretKey123456' });
  await assert.rejects(
    () => gemini.complete({ model: 'gemini-3.5-flash-lite', messages: userMsg, timeoutMs: 5_000 }),
    (e: unknown) => e instanceof ProviderError && e.code === 'network',
  );
});

test('probes de autenticação: Groq e Gemini listam modelos sem gerar chat', async () => {
  let chatCalls = 0;
  setFetchImpl(async (input, init) => {
    const url = String(input);
    assert.ok(!url.includes('/chat/completions'));
    assert.ok(!url.includes(':generateContent'));
    if (url.includes('api.groq.com')) {
      assert.equal((init?.headers as Record<string, string>).authorization, 'Bearer gsk_fake_secret_123456');
      return jsonResponse(
        { data: [{ id: 'openai/gpt-oss-20b' }, { id: 'qwen/qwen3.8-27b' }, { id: 'whisper-large-v3' }] },
        200,
        { 'x-ratelimit-limit-requests': '100', 'x-ratelimit-remaining-requests': '100' },
      );
    }
    if (url.includes('generativelanguage.googleapis.com')) {
      assert.equal((init?.headers as Record<string, string>)['x-goog-api-key'], 'AIzaFakeSecretKey123456');
      return jsonResponse({
        models: [
          { name: 'models/gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash Lite', inputTokenLimit: 1048576, outputTokenLimit: 65536, supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-3.1-pro-preview', displayName: 'Pro', inputTokenLimit: 1048576, outputTokenLimit: 65536, supportedGenerationMethods: ['generateContent'] },
          { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
        ],
      });
    }
    chatCalls++;
    return jsonResponse({}, 404);
  });
  const groq = new GroqAdapter({ apiKey: 'gsk_fake_secret_123456' });
  const probeGroq = await groq.probeAuth();
  assert.equal(probeGroq.ok, true);
  assert.equal(probeGroq.modelsFound, 2);
  assert.equal(probeGroq.rateLimit?.limitRequests, 100);

  const gemini = new GeminiAdapter({ apiKey: 'AIzaFakeSecretKey123456' });
  const probeGemini = await gemini.probeAuth();
  assert.equal(probeGemini.ok, true);
  assert.equal(probeGemini.modelsFound, 1);
  assert.match(probeGemini.detail, /não informa cabeçalhos de limite/);
  const models = await gemini.listModels();
  assert.ok(models.some((m) => m.id === 'gemini-3.5-flash-lite'));
  assert.ok(!models.some((m) => m.id === 'gemini-3.1-pro-preview'));
  assert.equal(chatCalls, 0);
});
