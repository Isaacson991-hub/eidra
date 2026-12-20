import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  LOCAL_MODEL,
  assertFreeModel,
  defaultModelFor,
  getModel,
  isFreeModelId,
  listModels,
  mergeRemoteModels,
  resetRegistry,
  supportsRequirement,
} from '../../src/core/registry.ts';
import { mapOpenRouterModel } from '../../src/providers/openrouter.ts';
import { ProviderError } from '../../src/core/errors.ts';
import { PROVIDER_IDS } from '../../src/core/types.ts';

afterEach(() => resetRegistry());

test('catálogo: todos os provedores têm modelos e o padrão é gratuito', () => {
  for (const provider of PROVIDER_IDS) {
    const models = listModels(provider);
    assert.ok(models.length > 0, `${provider} sem modelos`);
    const def = defaultModelFor(provider);
    assert.equal(def.free, true);
    assert.equal(def.provider, provider);
    for (const m of models) {
      assert.equal(m.free, true, `${m.id} deveria ser gratuito`);
      assert.equal(m.capabilities.streaming, true);
    }
  }
  assert.equal(defaultModelFor('gemini').id, 'gemini-3.5-flash-lite');
  assert.equal(defaultModelFor('groq').id, 'openai/gpt-oss-20b');
  assert.equal(defaultModelFor('openrouter').id, 'nvidia/nemotron-3-ultra-550b-a55b:free');
  assert.equal(defaultModelFor('local').id, LOCAL_MODEL.id);
});

test('assertFreeModel recusa modelos pagos e desconhecidos', () => {
  assert.throws(
    () => assertFreeModel('openrouter', 'openai/gpt-4o'),
    (e: unknown) => e instanceof ProviderError && e.code === 'not_found',
  );
  assert.equal(getModel('openrouter', 'liquid/lfm-3-1.7b:free')?.free, true);
  assert.equal(getModel('openrouter', 'liquid/lfm-3-1.7b'), undefined);
  assert.equal(getModel('openrouter', 'openai/gpt-4o'), undefined);
  assert.equal(isFreeModelId('openrouter', 'liquid/lfm-3-1.7b:free'), true);
  assert.equal(isFreeModelId('openrouter', 'openai/gpt-4o'), false);
  assert.equal(isFreeModelId('gemini', 'gemini-3.1-pro-preview'), false);
});

test('mergeRemoteModels ignora modelos pagos e sem sufixo :free no OpenRouter', () => {
  mergeRemoteModels('openrouter', [
    {
      id: 'openai/gpt-4o:free',
      provider: 'openrouter',
      label: 'pago disfarçado',
      free: false,
      qualityTier: 3,
      latencyHint: 'low',
      capabilities: { streaming: true, tools: true, json: true, vision: true, audio: false, maxContext: 1000, maxOutput: 100 },
    },
    {
      id: 'outro/modelo',
      provider: 'openrouter',
      label: 'sem sufixo',
      free: true,
      qualityTier: 1,
      latencyHint: 'low',
      capabilities: { streaming: true, tools: false, json: false, vision: false, audio: false, maxContext: 1000, maxOutput: 100 },
    },
    {
      id: 'teste/gratuito:free',
      provider: 'openrouter',
      label: 'Teste Grátis',
      free: true,
      qualityTier: 2,
      latencyHint: 'low',
      capabilities: { streaming: true, tools: false, json: false, vision: false, audio: false, maxContext: 8000, maxOutput: 1000 },
    },
  ]);
  assert.equal(getModel('openrouter', 'openai/gpt-4o:free'), undefined);
  assert.equal(getModel('openrouter', 'outro/modelo'), undefined);
  assert.ok(getModel('openrouter', 'teste/gratuito:free'));
  resetRegistry();
  assert.equal(getModel('openrouter', 'teste/gratuito:free'), undefined);
});

test('mapOpenRouterModel só aceita :free com preço zero e saída de texto', () => {
  const base = {
    id: 'x/modelo:free',
    name: 'X Modelo',
    context_length: 64000,
    pricing: { prompt: '0', completion: '0' },
    architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
    supported_parameters: ['tools', 'response_format'],
  };
  const mapped = mapOpenRouterModel(base);
  assert.ok(mapped);
  assert.equal(mapped!.free, true);
  assert.equal(mapped!.capabilities.vision, true);
  assert.equal(mapped!.capabilities.tools, true);
  assert.equal(mapped!.capabilities.json, true);
  assert.equal(mapped!.capabilities.audio, false);

  assert.equal(mapOpenRouterModel({ ...base, pricing: { prompt: '0.00001', completion: '0' } }), null);
  assert.equal(mapOpenRouterModel({ ...base, id: 'x/modelo' }), null);
  assert.equal(mapOpenRouterModel({ ...base, id: 'scaledown/toolcall-fast:free' }), null);
  assert.equal(
    mapOpenRouterModel({ ...base, architecture: { input_modalities: ['text'], output_modalities: ['image'] } }),
    null,
  );
});

test('capacidades por modelo: visão e áudio variam', () => {
  const lite = getModel('gemini', 'gemini-3.5-flash-lite')!;
  const superVl = getModel('openrouter', 'nvidia/nemotron-3.5-super-vl:free')!;
  const omni = getModel('openrouter', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free');
  const lfm = getModel('openrouter', 'liquid/lfm-3-1.7b:free')!;
  assert.equal(supportsRequirement(lite, 'vision'), true);
  assert.equal(supportsRequirement(lite, 'audio'), false);
  assert.equal(supportsRequirement(superVl, 'vision'), true);
  assert.equal(supportsRequirement(superVl, 'audio'), false);
  assert.equal(supportsRequirement(lfm, 'vision'), false);
  assert.equal(supportsRequirement(lite, 'long_context'), true);
  assert.equal(supportsRequirement(getModel('groq', 'allam-2-7b')!, 'tools'), false);
  // Modelo omni declara visão e áudio; o liquid não.
  assert.ok(omni);
  assert.equal(omni!.capabilities.vision, true);
  assert.equal(omni!.capabilities.audio, true);
  assert.equal(omni!.free, true);
});
