import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { HealthStore } from '../../src/core/health.ts';
import { Router, inferComplexity, inferTaskType } from '../../src/core/router.ts';
import { ProviderError } from '../../src/core/errors.ts';
import { getModel, resetRegistry } from '../../src/core/registry.ts';
import type { ChatMessage, ProviderId } from '../../src/core/types.ts';

let health: HealthStore;
let configured: Set<ProviderId>;
let now = 1_000_000;

function makeRouter(): Router {
  return new Router({
    health,
    isConfigured: (p) => configured.has(p),
    now: () => now,
  });
}

const msg = (content: string): ChatMessage[] => [{ role: 'user', content }];

beforeEach(() => {
  resetRegistry();
  health = new HealthStore({ now: () => now });
  configured = new Set<ProviderId>(['local', 'groq', 'gemini', 'openrouter']);
  now = 1_000_000;
});

test('inferência de tarefa e complexidade', () => {
  assert.equal(inferTaskType(msg('oi')), 'simples');
  assert.equal(inferTaskType(msg('Escreva uma função em TypeScript para ordenar uma lista')), 'codigo');
  assert.equal(inferTaskType(msg('Faça um plano com etapas para lançar o produto')), 'plano');
  assert.equal(inferTaskType(msg('Resuma este texto: a EIDRA é uma plataforma.')), 'resumo');
  assert.equal(inferTaskType(msg('Extraia as palavras-chave do texto')), 'extracao');
  assert.equal(inferTaskType(msg('Traduza para inglês: bom dia')), 'traducao');
  assert.equal(inferComplexity('oi', 'simples'), 1);
  assert.equal(inferComplexity('Escreva uma função', 'codigo'), 2);
  assert.equal(inferComplexity('a'.repeat(700), 'analise'), 3);
});

test('modo automático: saudação simples usa o motor local', () => {
  const decision = makeRouter().route({ mode: 'auto', messages: msg('oi') });
  assert.equal(decision.selected?.provider, 'local');
  assert.equal(decision.selected?.model, 'eidra-local-1');
  assert.equal(decision.taskType, 'simples');
  assert.equal(decision.complexity, 1);
  assert.match(decision.reason, /Auto:/);
});

test('modo automático: tarefa complexa não vai para o local e escolhe somente modelo gratuito', () => {
  const decision = makeRouter().route({
    mode: 'auto',
    messages: msg('Analise detalhadamente a arquitetura deste sistema e aponte riscos, premissas e melhorias.'),
  });
  assert.notEqual(decision.selected?.provider, 'local');
  for (const c of decision.candidates) {
    const model = getModel(c.provider, c.model);
    assert.ok(model, `${c.provider}/${c.model} deve estar no catálogo`);
    assert.equal(model!.free, true);
  }
  assert.ok(decision.candidates.length >= 2);
});

test('recursos obrigatórios: visão exclui provedores sem visão', () => {
  const decision = makeRouter().route({
    mode: 'auto',
    moduleId: 'mirada',
    messages: msg('Descreva a imagem enviada'),
  });
  assert.ok(decision.requires.includes('vision'));
  assert.notEqual(decision.selected?.provider, 'local');
  assert.notEqual(decision.selected?.provider, 'groq');
  const model = getModel(decision.selected!.provider, decision.selected!.model)!;
  assert.equal(model.capabilities.vision, true);
  for (const c of decision.candidates) {
    assert.equal(getModel(c.provider, c.model)!.capabilities.vision, true);
  }
});

test('seleção manual: provedor e modelo explícitos', () => {
  const decision = makeRouter().route({
    mode: 'groq',
    model: 'qwen/qwen3.8-27b',
    messages: msg('Explique filas e pilhas em duas frases.'),
  });
  assert.equal(decision.selected?.provider, 'groq');
  assert.equal(decision.selected?.model, 'qwen/qwen3.8-27b');
  assert.equal(decision.selected?.manual, true);
  assert.match(decision.reason, /Modo manual/);
  // Fallback automático disponível depois do provedor manual.
  assert.ok(decision.candidates.slice(1).every((c) => c.provider !== 'groq'));
});

test('seleção manual de modelo pago é recusada', () => {
  assert.throws(
    () =>
      makeRouter().route({
        mode: 'openrouter',
        model: 'openai/gpt-4o',
        messages: msg('oi'),
      }),
    (e: unknown) => e instanceof ProviderError && e.code === 'not_found',
  );
});

test('provedor sem chave é excluído', () => {
  configured.delete('gemini');
  const decision = makeRouter().route({ mode: 'auto', requires: ['vision'], messages: msg('Descreva esta imagem') });
  assert.notEqual(decision.selected?.provider, 'gemini');
  assert.ok(decision.candidates.every((c) => c.provider !== 'gemini'));
});

test('provedor em espera por 429 é excluído e depois volta', () => {
  const router = makeRouter();
  const first = router.route({ mode: 'auto', messages: msg('Escreva um código TypeScript para ordenar uma lista') });
  const firstProvider = first.selected!.provider;
  health.recordFailure(
    firstProvider,
    new ProviderError('rate_limit', 'limite', { provider: firstProvider, status: 429, retryAfterMs: 30_000 }),
  );
  const second = router.route({ mode: 'auto', messages: msg('Escreva um código TypeScript para ordenar uma lista') });
  assert.notEqual(second.selected?.provider, firstProvider);
  assert.ok(second.candidates.every((c) => c.provider !== firstProvider));
  now += 30_001;
  const third = router.route({ mode: 'auto', messages: msg('Escreva um código TypeScript para ordenar uma lista') });
  assert.ok(third.candidates.some((c) => c.provider === firstProvider));
});

test('cota diária gratuita do OpenRouter esgotada exclui o provedor', () => {
  health.recordRateLimit('openrouter', { dailyFreeRemaining: 0, dailyFreeLimit: 50 });
  const decision = makeRouter().route({ mode: 'auto', messages: msg('Escreva um código em Python para ler um arquivo') });
  assert.ok(decision.candidates.every((c) => c.provider !== 'openrouter'));
  // Mesmo com seleção manual, cai para o roteamento automático por causa da cota.
  const manual = makeRouter().route({ mode: 'openrouter', messages: msg('oi') });
  assert.notEqual(manual.selected?.provider, 'openrouter');
});

test('cota baixa do OpenRouter reduz a nota sem excluir', () => {
  health.recordRateLimit('openrouter', { dailyFreeRemaining: 3, dailyFreeLimit: 50 });
  const router = makeRouter();
  const decision = router.route({ mode: 'auto', messages: msg('Escreva um código em Python para ler um arquivo') });
  const or = decision.candidates.find((c) => c.provider === 'openrouter');
  assert.ok(or, 'openrouter ainda deve ser candidato');
  assert.notEqual(decision.selected?.provider, 'openrouter');
});

test('latência medida influencia a escolha', () => {
  const router = makeRouter();
  for (let i = 0; i < 5; i++) {
    health.recordSuccess('groq', { latencyMs: 300, model: 'openai/gpt-oss-20b' });
    health.recordSuccess('gemini', { latencyMs: 6000, model: 'gemini-3.5-flash-lite' });
    health.recordSuccess('openrouter', { latencyMs: 2500, model: 'nvidia/nemotron-3.5-lightning:free' });
  }
  const decision = router.route({ mode: 'auto', messages: msg('Analise detalhadamente como funciona um índice de banco de dados e compare com uma fila de mensagens.') });
  assert.equal(decision.selected?.provider, 'groq');
});

test('módulo Tear sem tarefa explícita tende a plano; Musa permanece criativa', () => {
  const router = makeRouter();
  const tear = router.route({ mode: 'auto', moduleId: 'tear', messages: msg('Organize o lançamento do produto em etapas.') });
  assert.equal(tear.taskType, 'plano');
  assert.ok(tear.complexity >= 2);
  const musa = router.route({ mode: 'auto', moduleId: 'musa', messages: msg('Escreva um poema curto sobre o mar.') });
  assert.equal(musa.taskType, 'criativo');
  assert.ok(musa.complexity >= 2);
});

test('sem candidatos: erro unsupported claro', () => {
  configured = new Set<ProviderId>(['local']);
  assert.throws(
    () => makeRouter().route({ mode: 'auto', requires: ['vision'], messages: msg('Descreva a imagem') }),
    (e: unknown) => e instanceof ProviderError && e.code === 'unsupported',
  );
});
