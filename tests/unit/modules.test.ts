import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MODULES,
  MODULE_IDS,
  buildModuleSystemPrompt,
  disclosureFor,
  getModule,
} from '../../src/modules.ts';

test('existem nove módulos com identidade própria', () => {
  assert.equal(MODULE_IDS.length, 9);
  assert.deepEqual(
    MODULE_IDS.map((id) => MODULES[id].name),
    ['Núcleo', 'Forja', 'Musa', 'Lente', 'Tear', 'Enviado', 'Mnemo', 'Mirada', 'Voz'],
  );
  const prompts = new Set<string>();
  const roles = new Set<string>();
  for (const id of MODULE_IDS) {
    const m = getModule(id);
    assert.equal(m.id, id);
    assert.ok(m.systemPrompt.length > 30, `${id} sem instruções`);
    assert.ok(m.responsibilities.length >= 2, `${id} sem responsabilidades`);
    assert.ok(m.criteria.length >= 2, `${id} sem critérios`);
    assert.ok(!prompts.has(m.systemPrompt), `prompt repetido em ${id}`);
    assert.ok(!roles.has(m.role), `papel repetido em ${id}`);
    prompts.add(m.systemPrompt);
    roles.add(m.role);
  }
});

test('Mirada exige visão; Voz não exige áudio para texto', () => {
  assert.deepEqual(MODULES.mirada.requires, ['vision']);
  assert.equal(MODULES.voz.requires, undefined);
});

test('prompt do módulo declara provedor e modelo compartilhados', () => {
  const prompt = buildModuleSystemPrompt('forja', 'Groq API', 'openai/gpt-oss-20b');
  assert.match(prompt, /módulo Forja/);
  assert.match(prompt, /Groq API/);
  assert.match(prompt, /openai\/gpt-oss-20b/);
  assert.match(prompt, /provedor compartilhado/);
  assert.match(prompt, /Não afirme ser um modelo independente/);
  assert.match(prompt, /engenharia e código/);
});

test('disclosureFor identifica módulo, provedor e modelo', () => {
  const d = disclosureFor('mnemo', 'Google Gemini API', 'gemini-3.5-flash-lite');
  assert.match(d, /Mnemo/);
  assert.match(d, /Google Gemini API/);
  assert.match(d, /gemini-3\.5-flash-lite/);
  assert.match(d, /Não é um modelo independente/);
});

test('módulo desconhecido lança erro', () => {
  assert.throws(() => getModule('inexistente'));
});
