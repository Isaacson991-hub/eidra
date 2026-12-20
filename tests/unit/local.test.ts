import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LocalAdapter, localAnswer } from '../../src/providers/local.ts';
import { LOCAL_MODEL } from '../../src/core/registry.ts';
import { ProviderError } from '../../src/core/errors.ts';

const adapter = new LocalAdapter();

test('local: saudação e teste respondem de forma determinística', async () => {
  const a = await adapter.complete({ model: LOCAL_MODEL.id, messages: [{ role: 'user', content: 'Olá!' }] });
  const b = await adapter.complete({ model: LOCAL_MODEL.id, messages: [{ role: 'user', content: 'Olá!' }] });
  assert.equal(a.text, b.text);
  assert.match(a.text, /motor local/i);
  const ok = await adapter.complete({ model: LOCAL_MODEL.id, messages: [{ role: 'user', content: 'ping' }] });
  assert.match(ok.text, /ok$/);
  assert.equal(ok.provider, 'local');
  assert.equal(ok.model, 'eidra-local-1');
});

test('local: contagem de palavras, palavras-chave, resumo e limite honesto', () => {
  const count = localAnswer([{ role: 'user', content: 'Quantas palavras: EIDRA é uma plataforma multi-provider' }]);
  assert.match(count.text, /5 palavra\(s\)/);
  assert.match(count.text, /caractere/);

  const kw = localAnswer([{ role: 'user', content: 'Extraia as palavras-chave: EIDRA roteia EIDRA modelos gratuitos EIDRA roteamento' }]);
  assert.match(kw.text, /eidra \(3\)/);
  assert.match(kw.text, /roteia|roteamento/);

  const summary = localAnswer([
    { role: 'user', content: 'Resuma: A EIDRA é uma plataforma multi-provider. Ela usa apenas modelos gratuitos. O roteador escolhe o melhor provedor.' },
  ]);
  assert.match(summary.text, /Resumo extrativo/);
  assert.match(summary.text, /A EIDRA é uma plataforma multi-provider/);

  const unsupported = localAnswer([{ role: 'user', content: 'Escreva um romance completo sobre dragões' }]);
  assert.equal(unsupported.finishReason, 'local_unsupported');
  assert.match(unsupported.text, /não possui regra/);
});

test('local: inclui nome do módulo quando presente no system prompt', () => {
  const res = localAnswer([
    { role: 'system', content: 'Você é o módulo Musa da EIDRA — criação.' },
    { role: 'user', content: 'oi' },
  ]);
  assert.match(res.text, /^\[Musa · EIDRA Local\]/);
});

test('local: streaming entrega pedaços que somam o texto final', async () => {
  const deltas: string[] = [];
  const res = await adapter.complete(
    { model: LOCAL_MODEL.id, messages: [{ role: 'user', content: 'Quantas palavras: um dois três quatro' }] },
    (d) => deltas.push(d),
  );
  assert.ok(deltas.length > 1);
  assert.equal(deltas.join(''), res.text);
});

test('local: modelo desconhecido e cancelamento geram erros tipados', async () => {
  await assert.rejects(
    () => adapter.complete({ model: 'outro', messages: [{ role: 'user', content: 'oi' }] }),
    (e: unknown) => e instanceof ProviderError && e.code === 'not_found',
  );
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => adapter.complete({ model: LOCAL_MODEL.id, messages: [{ role: 'user', content: 'oi' }], signal: controller.signal }),
    (e: unknown) => e instanceof ProviderError && e.code === 'cancelled',
  );
});

test('local: probeAuth e configure sempre disponíveis', async () => {
  const probe = await adapter.probeAuth();
  assert.equal(probe.ok, true);
  assert.equal(adapter.configured(), true);
  assert.equal(adapter.keyHint(), null);
});
