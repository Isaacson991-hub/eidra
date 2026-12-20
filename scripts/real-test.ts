// Testes reais dos provedores (usa as chaves do ambiente; nunca as imprime).
// Uso: node scripts/real-test.ts [--only=groq,gemini]
// Grava reports/real-provider-report.json e imprime um resumo.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  ProviderError,
  classifyHttpStatus,
  redactSecrets,
} from '../src/core/errors.ts';
import { HealthStore } from '../src/core/health.ts';
import {
  createDeadline,
  extractErrorMessage,
  extractRetryAfterMs,
  httpFetch,
  readJsonSafely,
  toTransportError,
} from '../src/core/http.ts';
import { defaultModelFor, getModel, listModels, resetRegistry } from '../src/core/registry.ts';
import type {
  ChatMessage,
  ModelInfo,
  ProviderAdapter,
  ProviderId,
} from '../src/core/types.ts';
import { PROVIDER_IDS } from '../src/core/types.ts';
import { ChatService } from '../src/chat.ts';
import { IntentThreadService } from '../src/intents.ts';
import { createDefaultAdapters, Orchestrator } from '../src/orchestrator.ts';
import type { AdapterMap } from '../src/orchestrator.ts';
import { buildPanel } from '../src/panel.ts';

type CheckStatus = 'pass' | 'fail' | 'skip';

interface CheckResult {
  id: string;
  name: string;
  status: CheckStatus;
  detail: string;
  latencyMs?: number;
}

interface ProviderReport {
  provider: ProviderId;
  label: string;
  keyPresent: boolean;
  keyHint: string | null;
  approved: boolean;
  modelsTested: string[];
  checks: CheckResult[];
}

interface RealReport {
  generatedAt: string;
  node: string;
  providers: ProviderReport[];
  summary: {
    tested: number;
    approved: number;
    failed: number;
    skipped: number;
    checks: { pass: number; fail: number; skip: number };
  };
}

const CHECK_NAMES: Array<[string, string]> = [
  ['connection', 'Conexão e autenticação'],
  ['simple', 'Resposta simples'],
  ['complex', 'Resposta complexa'],
  ['streaming', 'Streaming'],
  ['model_selection', 'Seleção de modelo'],
  ['error_handling', 'Tratamento de erros'],
  ['rate_limits', 'Limites de utilização'],
  ['fallback', 'Fallback'],
  ['cancellation', 'Cancelamento'],
  ['chat', 'Integração com o chat'],
  ['agents', 'Integração com os agentes'],
  ['intents', 'Integração com os Fios de Intenção'],
];

function envKeys(): string[] {
  return ['GROQ_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY']
    .map((name) => process.env[name])
    .filter((v): v is string => typeof v === 'string' && v.length >= 8);
}

function containsSecret(text: string): boolean {
  return envKeys().some((key) => text.includes(key));
}

function preview(text: string, max = 80): string {
  return redactSecrets(text.replace(/\s+/g, ' '), max);
}

function skipRest(checks: CheckResult[], fromIndex: number, detail: string): void {
  for (let i = fromIndex; i < CHECK_NAMES.length; i++) {
    checks.push({ id: CHECK_NAMES[i][0], name: CHECK_NAMES[i][1], status: 'skip', detail });
  }
}

function summarizeRateLimit(rl: ReturnType<HealthStore['get']>['rateLimit']): string {
  if (!rl) return 'sem dados de limite';
  const parts: string[] = [];
  if (rl.limitRequests !== undefined) parts.push(`req ${rl.remainingRequests ?? '?'}/${rl.limitRequests}`);
  if (rl.limitTokens !== undefined) parts.push(`tokens ${rl.remainingTokens ?? '?'}/${rl.limitTokens}`);
  if (rl.dailyFreeLimit !== undefined) parts.push(`cota diária grátis ${rl.dailyFreeRemaining ?? '?'}/${rl.dailyFreeLimit}`);
  if (rl.note) parts.push(rl.note);
  return parts.join(' · ') || 'API não informou limites';
}

async function rawErrorProbe(providerId: ProviderId): Promise<{ status: number; message: string; code: string }> {
  const deadline = createDeadline(undefined, 15_000);
  const invalid = 'eidra-modelo-invalido-xyz';
  const userMsg = [{ role: 'user', content: 'ok' }];
  try {
    let url = '';
    let init: RequestInit = { method: 'POST', headers: { 'content-type': 'application/json' }, signal: deadline.signal };
    if (providerId === 'groq') {
      url = 'https://api.groq.com/openai/v1/chat/completions';
      init.headers = {
        ...(init.headers as Record<string, string>),
        authorization: `Bearer ${process.env.GROQ_API_KEY ?? ''}`,
      };
      init.body = JSON.stringify({ model: invalid, messages: userMsg, max_tokens: 8 });
    } else if (providerId === 'gemini') {
      url = `https://generativelanguage.googleapis.com/v1beta/models/${invalid}:generateContent`;
      init.headers = {
        ...(init.headers as Record<string, string>),
        'x-goog-api-key': process.env.GEMINI_API_KEY ?? '',
      };
      init.body = JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'ok' }] }], generationConfig: { maxOutputTokens: 8 } });
    } else if (providerId === 'openrouter') {
      url = 'https://openrouter.ai/api/v1/chat/completions';
      init.headers = {
        ...(init.headers as Record<string, string>),
        authorization: `Bearer ${process.env.OPENROUTER_API_KEY ?? ''}`,
        'HTTP-Referer': 'https://eidra.local',
        'X-Title': 'EIDRA',
      };
      init.body = JSON.stringify({ model: 'eidra/modelo-invalido-xyz:free', messages: userMsg, max_tokens: 8 });
    } else {
      throw new ProviderError('not_found', `Modelo "${invalid}" não está no catálogo de local.`, { provider: 'local' });
    }
    const res = await httpFetch(url, init);
    const body = await readJsonSafely(res);
    const message = redactSecrets(extractErrorMessage(body, `HTTP ${res.status}`), 200);
    return { status: res.status, message, code: classifyHttpStatus(res.status) };
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw toTransportError(error, deadline, providerId);
  } finally {
    deadline.cleanup();
  }
}

async function testProvider(providerId: ProviderId): Promise<ProviderReport> {
  resetRegistry();
  const adapters = createDefaultAdapters();
  const adapter = adapters[providerId];
  const checks: CheckResult[] = [];
  const modelsTested = new Set<string>();
  const health = new HealthStore();

  const add = (id: string, status: CheckStatus, detail: string, latencyMs?: number) => {
    const name = CHECK_NAMES.find(([cid]) => cid === id)?.[1] ?? id;
    checks.push({ id, name, status, detail, ...(latencyMs !== undefined ? { latencyMs } : {}) });
  };

  const report: ProviderReport = {
    provider: providerId,
    label: adapter.label,
    keyPresent: adapter.configured(),
    keyHint: adapter.keyHint(),
    approved: false,
    modelsTested: [],
    checks,
  };

  if (!adapter.configured()) {
    skipRest(checks, 0, 'Chave de API ausente no ambiente.');
    return report;
  }

  // Reseta contadores específicos deste provedor para o relatório.
  let rateLimitLatest = null as ReturnType<HealthStore['get']>['rateLimit'];
  const direct = async (
    model: string,
    messages: ChatMessage[],
    opts: { maxTokens?: number; timeoutMs?: number; signal?: AbortSignal; onDelta?: (d: string) => void } = {},
  ): Promise<{ ok: true; text: string; model: string; latencyMs: number; deltas?: number } | { ok: false; error: ProviderError; latencyMs: number }> => {
    const started = Date.now();
    try {
      let deltaCount = 0;
      const res = await adapter.complete(
        {
          model,
          messages,
          maxTokens: opts.maxTokens ?? 256,
          timeoutMs: opts.timeoutMs ?? 45_000,
          signal: opts.signal,
        },
        opts.onDelta
          ? (d) => {
              deltaCount++;
              opts.onDelta!(d);
            }
          : undefined,
      );
      health.recordSuccess(providerId, { latencyMs: res.latencyMs, model: res.model, usage: res.usage, rateLimit: res.rateLimit });
      if (res.rateLimit) rateLimitLatest = res.rateLimit;
      modelsTested.add(res.model);
      return { ok: true, text: res.text, model: res.model, latencyMs: res.latencyMs, deltas: deltaCount };
    } catch (error) {
      const pe =
        error instanceof ProviderError
          ? error
          : new ProviderError('network', error instanceof Error ? error.message : String(error), { provider: providerId });
      health.recordFailure(providerId, pe, model);
      return { ok: false, error: pe, latencyMs: Math.max(0, Date.now() - started) };
    }
  };

  // 1. Conexão e autenticação (sem tokens de chat)
  const probe = await adapter.probeAuth();
  if (probe.rateLimit) {
    rateLimitLatest = probe.rateLimit;
    health.recordRateLimit(providerId, probe.rateLimit);
  }
  add(
    'connection',
    probe.ok ? 'pass' : 'fail',
    `${probe.detail}`,
    probe.latencyMs,
  );
  if (!probe.ok) {
    skipRest(checks, 1, 'Autenticação/conexão falhou; testes seguintes não executados.');
    return report;
  }

  const defaultModel = defaultModelFor(providerId);

  // 2. Resposta simples
  const simple = await direct(defaultModel.id, [{ role: 'user', content: 'Responda apenas: ok' }], { maxTokens: 256 });
  if (simple.ok && simple.text.trim().length > 0) {
    add('simple', 'pass', `Modelo ${simple.model} respondeu "${preview(simple.text, 40)}" (solicitado: ${defaultModel.id}).`, simple.latencyMs);
  } else {
    add('simple', 'fail', simple.ok ? 'Resposta vazia.' : `[${simple.error.code}] ${simple.error.message}`, simple.latencyMs);
  }

  // 3. Resposta complexa
  const complex = await direct(
    defaultModel.id,
    [{ role: 'user', content: 'Explique em no máximo duas frases a diferença entre cache e fila.' }],
    { maxTokens: 400, timeoutMs: 60_000 },
  );
  if (complex.ok && complex.text.trim().length >= 10) {
    add('complex', 'pass', `Modelo ${complex.model} · resposta com ${complex.text.trim().length} caracteres: "${preview(complex.text, 100)}"`, complex.latencyMs);
  } else {
    add('complex', 'fail', complex.ok ? 'Resposta curta demais.' : `[${complex.error.code}] ${complex.error.message}`, complex.latencyMs);
  }

  // 4. Streaming
  const deltas: string[] = [];
  const stream = await direct(
    defaultModel.id,
    [{ role: 'user', content: 'Conte de 1 a 5 separado por vírgula.' }],
    { maxTokens: 256, timeoutMs: 60_000, onDelta: (d) => deltas.push(d) },
  );
  if (stream.ok && (stream.deltas ?? 0) > 0 && deltas.join('').trim().length > 0 && stream.text.trim() === deltas.join('').trim()) {
    add('streaming', 'pass', `${deltas.length} pedaço(s) recebido(s); texto montado igual ao final: "${preview(stream.text, 40)}".`, stream.latencyMs);
  } else {
    add(
      'streaming',
      'fail',
      stream.ok
        ? `Streaming inválido: ${stream.deltas ?? 0} delta(s), texto final difere ou vazio.`
        : `[${stream.error.code}] ${stream.error.message}`,
      stream.latencyMs,
    );
  }

  // 5. Seleção de modelo (modelo alternativo gratuito do catálogo)
  await adapter.listModels().catch(() => undefined);
  const freeModels: ModelInfo[] = listModels(providerId).filter((m) => m.free);
  const alternatives = freeModels
    .filter((m) => m.id !== defaultModel.id)
    .sort((a, b) => Number(Boolean(b.verified)) - Number(Boolean(a.verified)));
  const attemptsSelection = alternatives.length > 0 ? alternatives.slice(0, 4) : [defaultModel];
  let selectionDone = false;
  const selectionErrors: string[] = [];
  for (const alternative of attemptsSelection) {
    const selection = await direct(alternative.id, [{ role: 'user', content: 'Responda apenas: ok' }], {
      maxTokens: 256,
      timeoutMs: 25_000,
    });
    if (selection.ok && selection.text.trim().length > 0) {
      const note = alternative.id === defaultModel.id ? ' (único modelo do provedor)' : '';
      add(
        'model_selection',
        'pass',
        `Solicitado ${alternative.id}; respondido por ${selection.model}${note}.${selectionErrors.length ? ` Alternativas que falharam antes: ${selectionErrors.join(' | ')}` : ''}`,
        selection.latencyMs,
      );
      selectionDone = true;
      break;
    }
    selectionErrors.push(
      `${alternative.id}: ${selection.ok ? 'resposta vazia' : `[${selection.error.code}] ${preview(selection.error.message, 80)}`}`,
    );
  }
  if (!selectionDone) {
    add('model_selection', 'fail', `Nenhum modelo alternativo respondeu: ${selectionErrors.join(' | ')}`);
  }

  // 6. Tratamento de erros: modelo inválido bloqueado localmente e erro HTTP real
  try {
    let localMessage = '';
    try {
      await adapter.complete({ model: 'eidra-modelo-invalido-xyz', messages: [{ role: 'user', content: 'ok' }], maxTokens: 8, timeoutMs: 10_000 });
      add('error_handling', 'fail', 'Modelo inválido foi aceito pelo adaptador.');
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      localMessage = `[${error.code}] ${error.message}`;
      if (containsSecret(localMessage) || containsSecret(JSON.stringify(error.toSafeJSON()))) {
        add('error_handling', 'fail', 'A mensagem de erro expôs uma chave.');
      } else if (error.code !== 'not_found' && error.code !== 'bad_request' && error.code !== 'paid_model') {
        add('error_handling', 'fail', `Código inesperado para modelo inválido local: ${error.code}`);
      } else if (providerId === 'local') {
        add('error_handling', 'pass', `Local recusou modelo inválido: ${localMessage}`);
      } else {
        const probeErr = await rawErrorProbe(providerId);
        const okStatus = probeErr.status >= 400 && probeErr.status < 500 && probeErr.status !== 401 && probeErr.status !== 403;
        add(
          'error_handling',
          okStatus ? 'pass' : 'fail',
          `Adaptador bloqueou modelo inválido (${localMessage}). API real respondeu HTTP ${probeErr.status} (${probeErr.code}): ${preview(probeErr.message, 120)}.`,
        );
      }
    }
  } catch (error) {
    add('error_handling', 'fail', `Falha inesperada: ${preview(String(error), 160)}`);
  }

  // 7. Limites de utilização
  const rl = health.get(providerId).rateLimit ?? rateLimitLatest;
  if (rl) {
    add('rate_limits', 'pass', summarizeRateLimit(rl));
  } else {
    add('rate_limits', 'fail', 'Nenhuma informação de limite disponível após as chamadas.');
  }

  // 8. Fallback: provedor escolhido falha (429 simulado) e outro provedor gratuito real responde
  {
    const failing: ProviderAdapter = {
      id: adapter.id,
      label: adapter.label,
      configured: () => adapter.configured(),
      keyHint: () => adapter.keyHint(),
      listModels: () => adapter.listModels(),
      probeAuth: () => adapter.probeAuth(),
      complete: async () => {
        throw new ProviderError('rate_limit', 'Falha 429 simulada para testar fallback.', {
          provider: providerId,
          status: 429,
          retryAfterMs: 1_000,
        });
      },
    };
    const orchAdapters: AdapterMap = { ...adapters, [providerId]: failing };
    const orch = new Orchestrator({ adapters: orchAdapters });
    const started = Date.now();
    try {
      const res = await orch.complete({
        mode: providerId,
        messages: [{ role: 'user', content: 'Responda apenas: ok' }],
        maxTokens: 256,
        timeoutMs: 60_000,
      });
      const ok = res.usedFallback && res.provider !== providerId && res.text.trim().length > 0;
      modelsTested.add(res.model);
      add(
        'fallback',
        ok ? 'pass' : 'fail',
        `Primário ${providerId} devolveu 429 simulado; fallback respondeu com ${res.provider}/${res.model} em ${res.latencyMs} ms (tentativas: ${res.attempts.length}).`,
        Math.max(0, Date.now() - started),
      );
    } catch (error) {
      const pe = error instanceof ProviderError ? error : new ProviderError('network', String(error));
      add('fallback', 'fail', `Fallback não obteve resposta: [${pe.code}] ${pe.message}`, Math.max(0, Date.now() - started));
    }
  }

  // 9. Cancelamento
  {
    const controller = new AbortController();
    if (providerId !== 'local') {
      setTimeout(() => controller.abort(), 10);
    } else {
      controller.abort();
    }
    const started = Date.now();
    try {
      const res = await adapter.complete(
        {
          model: defaultModel.id,
          messages: [{ role: 'user', content: 'Conte de 1 a 500 separado por vírgula.' }],
          maxTokens: 512,
          timeoutMs: 30_000,
          signal: controller.signal,
        },
        providerId === 'local' ? undefined : () => undefined,
      );
      // Respondeu antes do cancelamento: testa com sinal já abortado.
      if (res.text.length > 0) {
        const pre = new AbortController();
        pre.abort();
        try {
          await adapter.complete({ model: defaultModel.id, messages: [{ role: 'user', content: 'oi' }], maxTokens: 16, timeoutMs: 5_000, signal: pre.signal });
          add('cancellation', 'fail', 'Requisição com sinal abortado foi concluída em vez de cancelada.');
        } catch (error) {
          const pe = error instanceof ProviderError ? error : new ProviderError('network', String(error));
          add(
            'cancellation',
            pe.code === 'cancelled' ? 'pass' : 'fail',
            `Resposta chegou antes do abort (${res.latencyMs} ms); com sinal já abortado, o adaptador retornou [${pe.code}].`,
            Math.max(0, Date.now() - started),
          );
        }
      } else {
        add('cancellation', 'fail', 'Sem texto e sem erro.');
      }
    } catch (error) {
      const pe = error instanceof ProviderError ? error : new ProviderError('network', String(error));
      add(
        'cancellation',
        pe.code === 'cancelled' ? 'pass' : 'fail',
        `Cancelamento retornou [${pe.code}] ${preview(pe.message, 80)}.`,
        Math.max(0, Date.now() - started),
      );
    }
  }

  // Orquestrador real para chat, agentes e Fios de Intenção
  const orchReal = new Orchestrator({ adapters });
  const accountId = `real-test-${providerId}`;

  // 10. Integração com o chat (streaming + histórico + isolamento)
  {
    const chat = new ChatService(orchReal);
    const chatDeltas: string[] = [];
    try {
      const res = await chat.send({
        accountId,
        conversationId: 'real-1',
        message: 'Responda apenas: ok',
        mode: providerId,
        maxTokens: 256,
        timeoutMs: 60_000,
        onDelta: (d) => chatDeltas.push(d),
      });
      const history = chat.getHistory(accountId, 'real-1');
      const otherHistory = chat.getHistory(`intrusa-${providerId}`, 'real-1');
      const ok =
        res.text.trim().length > 0 &&
        chatDeltas.length > 0 &&
        chatDeltas.join('').trim() === res.text.trim() &&
        history.length === 2 &&
        otherHistory.length === 0;
      modelsTested.add(res.model);
      add(
        'chat',
        ok ? 'pass' : 'fail',
        ok
          ? `Streaming de chat com ${res.provider}/${res.model}; ${chatDeltas.length} pedaço(s); histórico com 2 mensagens; outra conta sem acesso.`
          : `Falha de integração: deltas=${chatDeltas.length}, histórico=${history.length}, outra conta=${otherHistory.length}.`,
        res.latencyMs,
      );
    } catch (error) {
      const pe = error instanceof ProviderError ? error : new ProviderError('network', String(error));
      add('chat', 'fail', `[${pe.code}] ${pe.message}`);
    }
  }

  // 11. Integração com os agentes (módulo)
  {
    const isLocal = providerId === 'local';
    const moduleId = isLocal ? 'nucleo' : 'forja';
    try {
      const res = await orchReal.complete({
        mode: providerId,
        moduleId,
        messages: [{ role: 'user', content: isLocal ? 'ping' : 'Responda apenas: ok' }],
        maxTokens: 256,
        timeoutMs: 60_000,
      });
      const ok =
        res.text.trim().length > 0 &&
        res.moduleName !== undefined &&
        typeof res.disclosure === 'string' &&
        res.disclosure.includes(res.moduleName) &&
        res.disclosure.includes(adapter.label) &&
        res.disclosure.includes(res.model) &&
        res.disclosure.includes('Não é um modelo independente');
      modelsTested.add(res.model);
      add(
        'agents',
        ok ? 'pass' : 'fail',
        ok
          ? `${res.moduleName} operou via ${res.providerLabel}/${res.model}. Declaração: "${res.disclosure}".`
          : `Resposta do módulo sem declaração de provedor compartilhado ou vazia. Texto: "${preview(res.text, 60)}"`,
        res.latencyMs,
      );
    } catch (error) {
      const pe = error instanceof ProviderError ? error : new ProviderError('network', String(error));
      add('agents', 'fail', `[${pe.code}] ${pe.message}`);
    }
  }

  // 12. Integração com os Fios de Intenção (aprovação humana)
  {
    const threads = new IntentThreadService(orchReal);
    try {
      const created = threads.create(accountId, 'Teste real de fio', [
        { description: 'Responda apenas: ok', moduleId: 'nucleo' },
        { description: 'Responda apenas: ok', requiresApproval: true },
      ]);
      const first = await threads.run(accountId, created.id, { mode: providerId, maxTokens: 256, timeoutMs: 60_000 });
      const blocked = first.status === 'blocked' && first.steps[0].status === 'done' && first.steps[1].status === 'awaiting_approval';
      if (!blocked) {
        add('intents', 'fail', `Fio não bloqueou na etapa com aprovação: status=${first.status}, etapas=${first.steps.map((s) => s.status).join(',')}.`);
      } else {
        threads.approve(accountId, created.id, created.steps[1].id);
        const second = await threads.run(accountId, created.id, { mode: providerId, maxTokens: 256, timeoutMs: 60_000 });
        const completed = second.status === 'completed' && second.steps.every((s) => s.status === 'done');
        const provider = second.steps[0].provider;
        const model = second.steps[0].model;
        if (model) modelsTested.add(model);
        add(
          'intents',
          completed ? 'pass' : 'fail',
          completed
            ? `Etapa 1 executada por ${provider}/${model}; etapa 2 bloqueada até aprovação humana e depois concluída.`
            : `Fio não concluiu: status=${second.status}.`,
        );
      }
    } catch (error) {
      const pe = error instanceof ProviderError ? error : new ProviderError('network', String(error));
      add('intents', 'fail', `[${pe.code}] ${pe.message}`);
    }
  }

  report.modelsTested = [...modelsTested];
  const panelView = buildPanel(orchReal);
  const json = JSON.stringify(panelView);
  if (envKeys().some((key) => json.includes(key))) {
    add('error_handling', 'fail', 'Painel expôs chave completa.');
  }
  // Aprovação exige todos os testes executados aprovados.
  report.approved = checks.length === CHECK_NAMES.length && checks.every((c) => c.status === 'pass');
  return report;
}

function summarize(providers: ProviderReport[]): RealReport['summary'] {
  const checks = { pass: 0, fail: 0, skip: 0 };
  for (const p of providers) for (const c of p.checks) checks[c.status]++;
  return {
    tested: providers.filter((p) => p.keyPresent).length,
    approved: providers.filter((p) => p.approved).length,
    failed: providers.filter((p) => p.keyPresent && !p.approved).length,
    skipped: providers.filter((p) => !p.keyPresent).length,
    checks,
  };
}

async function main(): Promise<void> {
  const onlyArg = process.argv.find((a) => a.startsWith('--only='));
  const requested = onlyArg
    ? onlyArg
        .slice('--only='.length)
        .split(',')
        .map((s) => s.trim())
        .filter((s): s is ProviderId => (PROVIDER_IDS as string[]).includes(s))
    : PROVIDER_IDS;
  const selected = requested.length > 0 ? requested : PROVIDER_IDS;

  const results: ProviderReport[] = [];
  for (const providerId of selected) {
    console.log(`\n=== ${providerId} ===`);
    const report = await testProvider(providerId);
    results.push(report);
    for (const c of report.checks) {
      const marker = c.status === 'pass' ? 'PASS' : c.status === 'fail' ? 'FAIL' : 'SKIP';
      const latency = c.latencyMs !== undefined ? ` [${c.latencyMs} ms]` : '';
      console.log(`${marker} ${c.id}: ${c.detail}${latency}`);
    }
    console.log(`Aprovado: ${report.approved ? 'SIM' : 'NÃO'} · modelos: ${report.modelsTested.join(', ') || '—'}`);
  }

  const reportPath = path.resolve(process.cwd(), 'reports/real-provider-report.json');
  let merged: ProviderReport[] = results;
  if (onlyArg) {
    try {
      const existing = JSON.parse(await readFile(reportPath, 'utf8')) as RealReport;
      const byId = new Map(existing.providers.map((p) => [p.provider, p]));
      for (const r of results) byId.set(r.provider, r);
      merged = PROVIDER_IDS.map((id) => byId.get(id)).filter((p): p is ProviderReport => Boolean(p));
    } catch {
      merged = results;
    }
  }
  const full: RealReport = {
    generatedAt: new Date().toISOString(),
    node: process.version,
    providers: merged,
    summary: summarize(merged),
  };
  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(full, null, 2)}\n`, 'utf8');
  console.log(`\nResumo: ${JSON.stringify(full.summary)}`);
  console.log(`Relatório: ${reportPath}`);
  const anyFailure = results.some((p) => p.keyPresent && !p.approved);
  if (anyFailure) process.exitCode = 1;
}

main().catch((error) => {
  console.error('Erro fatal no script de testes reais:', redactSecrets(error instanceof Error ? error.message : String(error), 300));
  process.exitCode = 1;
});
