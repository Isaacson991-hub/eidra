import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ProviderError,
  classifyHttpStatus,
  maskSecret,
  parseRetryAfter,
  redactSecrets,
} from '../../src/core/errors.ts';
import {
  createDeadline,
  extractErrorMessage,
  extractRetryAfterMs,
  readSse,
} from '../../src/core/http.ts';
import { extractRateLimitFromHeaders } from '../../src/providers/openai-compat.ts';
import { sseResponse } from '../helpers.ts';

test('redactSecrets mascara padrões de chave e valores reais do ambiente', () => {
  const fakeKey = 'sk-or-v1-1234567890abcdef1234567890abcdef';
  const out = redactSecrets(`erro com ${fakeKey} e Bearer gsk_abcdef1234567890 e https://x?key=AIzaSyABCDEFGH123`);
  assert.ok(!out.includes(fakeKey));
  assert.ok(!out.includes('gsk_abcdef1234567890'));
  assert.ok(!out.includes('AIzaSyABCDEFGH123'));
  assert.match(out, /sk-\*\*\*/);
  assert.match(out, /\?key=\*\*\*/);

  const original = process.env.GROQ_API_KEY;
  try {
    process.env.GROQ_API_KEY = 'gsk_super_secret_value_987654';
    const masked = redactSecrets('falha: gsk_super_secret_value_987654');
    assert.ok(!masked.includes('gsk_super_secret_value_987654'));
    assert.match(masked, /\*\*\*/);
  } finally {
    if (original === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = original;
  }
});

test('maskSecret mostra apenas os quatro últimos caracteres', () => {
  assert.equal(maskSecret('sk-or-v1-abcdefgh1234'), '••••1234');
  assert.equal(maskSecret('abc'), '••••');
  assert.equal(maskSecret(null), null);
  assert.equal(maskSecret(''), null);
});

test('classificação de status e Retry-After', () => {
  assert.equal(classifyHttpStatus(401), 'auth');
  assert.equal(classifyHttpStatus(403), 'auth');
  assert.equal(classifyHttpStatus(404), 'not_found');
  assert.equal(classifyHttpStatus(429), 'rate_limit');
  assert.equal(classifyHttpStatus(500), 'server');
  assert.equal(classifyHttpStatus(400), 'bad_request');
  assert.equal(parseRetryAfter('12'), 12_000);
  assert.equal(parseRetryAfter('0'), 1_000);
  assert.equal(parseRetryAfter('999999'), 600_000);
  const future = new Date(Date.now() + 5000).toUTCString();
  const parsed = parseRetryAfter(future);
  assert.ok(parsed !== undefined && parsed >= 1000 && parsed <= 6000);
  assert.equal(parseRetryAfter('lixo'), undefined);
});

test('extractRetryAfterMs lê formato Gemini (retryDelay) e cabeçalhos', () => {
  const body = { error: { code: 429, status: 'RESOURCE_EXHAUSTED', details: [{ retryDelay: '7.5s' }] } };
  const res = new Response('', { status: 429, headers: { 'content-type': 'application/json' } });
  assert.equal(extractRetryAfterMs(res, body), 7_500);
  const res2 = new Response('', { status: 429, headers: { 'retry-after': '3' } });
  assert.equal(extractRetryAfterMs(res2, null), 3_000);
  const res3 = new Response('', { status: 429, headers: { 'retry-after': '120ms' } });
  assert.equal(extractRetryAfterMs(res3, null), 200);
});

test('extractErrorMessage lê OpenAI, Gemini e texto', () => {
  assert.equal(extractErrorMessage({ error: { message: 'modelo inválido' } }, 'fallback'), 'modelo inválido');
  assert.equal(extractErrorMessage('texto puro', 'fallback'), 'texto puro');
  assert.equal(extractErrorMessage(null, 'fallback'), 'fallback');
  assert.match(extractErrorMessage({ error: { message: 'sk-1234567890abcdef' } }, 'x'), /sk-\*\*\*/);
});

test('extractRateLimitFromHeaders lê limites da Groq', () => {
  const headers = new Headers({
    'x-ratelimit-limit-requests': '100',
    'x-ratelimit-remaining-requests': '99',
    'x-ratelimit-reset-requests': '2.5s',
    'x-ratelimit-limit-tokens': '6000',
    'x-ratelimit-remaining-tokens': '5900',
  });
  const info = extractRateLimitFromHeaders(headers);
  assert.deepEqual(info, {
    limitRequests: 100,
    remainingRequests: 99,
    resetRequests: '2.5s',
    limitTokens: 6000,
    remainingTokens: 5900,
  });
  assert.equal(extractRateLimitFromHeaders(new Headers()), undefined);
});

test('readSse lê eventos divididos entre chunks e ignora linhas sem data', async () => {
  const res = sseResponse(['event: x\ndata: {"a":', '1}\n\ndata: [DONE]\n\n', 'data: {"b":2}']);
  const seen: string[] = [];
  await readSse(res, (d) => seen.push(d));
  assert.deepEqual(seen, ['{"a":1}', '[DONE]', '{"b":2}']);
});

test('ProviderError: fallback permitido e proibido', () => {
  assert.equal(new ProviderError('rate_limit', 'x').canFallback, true);
  assert.equal(new ProviderError('timeout', 'x').canFallback, true);
  assert.equal(new ProviderError('cancelled', 'x').canFallback, false);
  assert.equal(new ProviderError('paid_model', 'x').canFallback, false);
  assert.equal(new ProviderError('unsupported', 'x').canFallback, false);
  const err = new ProviderError('auth', 'chave sk-segredo12345', { provider: 'groq', status: 401 });
  assert.match(String(err.toSafeJSON().message), /sk-\*\*\*/);
  assert.ok(!JSON.stringify(err.toSafeJSON()).includes('sk-segredo12345'));
});

test('createDeadline: timeout e cancelamento externo', async () => {
  const d1 = createDeadline(undefined, 20);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(d1.timedOut(), true);
  assert.equal(d1.cancelled(), false);
  assert.equal(d1.signal.aborted, true);
  d1.cleanup();

  const external = new AbortController();
  const d2 = createDeadline(external.signal, 5_000);
  external.abort();
  assert.equal(d2.cancelled(), true);
  assert.equal(d2.signal.aborted, true);
  d2.cleanup();

  const aborted = new AbortController();
  aborted.abort();
  const d3 = createDeadline(aborted.signal, 5_000);
  assert.equal(d3.cancelled(), true);
  assert.equal(d3.signal.aborted, true);
  d3.cleanup();
});
