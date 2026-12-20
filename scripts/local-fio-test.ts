// Teste real do Fio de Intenção no modo Local, sem chaves externas:
// planejamento pelo modelo (JSON Schema), 4 etapas em ordem (escopo, produção, checklist, crítica),
// aprovação humana, execução pelo modelo local, artefato e revisão.
// Uso: npm run test:local:fio  (requer build e runtime: npm run build && npm run local:start)
// Grava reports/local-fio-report.json.

import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.LOCAL_FIO_PORT ?? 3104);
const BASE = `http://127.0.0.1:${PORT}`;
const INTENTION = 'Criar um guia rápido com 4 passos para organizar a rotina de estudos';
const CHECK_TIMEOUT_MS = 240_000;

interface Check {
  name: string;
  ok: boolean;
  detail: string;
  durationMs: number;
}
const checks: Check[] = [];
let sectionName = '';

function section(name: string) {
  sectionName = name;
  console.log(`\n== ${name} ==`);
}

async function check(name: string, fn: () => Promise<string> | string): Promise<boolean> {
  const started = Date.now();
  try {
    const detail = await Promise.race([
      Promise.resolve().then(fn),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('tempo esgotado no teste')), CHECK_TIMEOUT_MS)),
    ]);
    checks.push({ name: `${sectionName} · ${name}`, ok: true, detail, durationMs: Date.now() - started });
    console.log(`PASS  ${name} — ${detail} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
    return true;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    checks.push({ name: `${sectionName} · ${name}`, ok: false, detail, durationMs: Date.now() - started });
    console.log(`FAIL  ${name} — ${detail} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
    return false;
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

class ApiClient {
  cookie = '';
  async request(pathname: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.cookie) headers.set('cookie', this.cookie);
    let body: BodyInit | undefined = init.body ?? undefined;
    if (body && typeof body === 'object' && !(body instanceof FormData)) {
      headers.set('content-type', 'application/json');
      body = JSON.stringify(body);
    }
    const res = await fetch(`${BASE}${pathname}`, { ...init, headers, body });
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of list) {
      const pair = raw.split(';')[0] ?? '';
      if (pair.startsWith('eidra_session=')) this.cookie = pair;
    }
    return res;
  }
  async json<T = Record<string, unknown>>(pathname: string, init: RequestInit = {}): Promise<{ status: number; data: T; text: string }> {
    const res = await this.request(pathname, init);
    const text = await res.text();
    let data = {} as T;
    try {
      data = JSON.parse(text) as T;
    } catch {
      // resposta não JSON
    }
    return { status: res.status, data, text };
  }
  get<T = Record<string, unknown>>(pathname: string) {
    return this.json<T>(pathname);
  }
  post<T = Record<string, unknown>>(pathname: string, body?: unknown) {
    return this.json<T>(pathname, { method: 'POST', ...(body !== undefined ? { body: body as BodyInit } : {}) });
  }
  patch<T = Record<string, unknown>>(pathname: string, body: unknown) {
    return this.json<T>(pathname, { method: 'PATCH', body: body as BodyInit });
  }
}

interface ProjectView {
  id: string;
  name: string;
  intention: string;
  status: string;
  profile: string | null;
  model: string | null;
  plan?: {
    summary: string;
    assumptions: string[];
    risks: string[];
    trace: { agent: string; title: string; detail?: string; status: string; ms?: number }[];
  };
  steps?: StepView[];
  artifacts?: { id: string; name: string; kind: string; mime: string }[];
}

interface StepView {
  id: string;
  idx: number;
  title: string;
  description: string;
  agent: string;
  module: string;
  kind: string;
  requires_approval: number;
  status: string;
  output?: string | null;
}

function startServer(env: NodeJS.ProcessEnv): ChildProcess {
  const nextBin = path.join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next');
  return spawn(process.execPath, [nextBin, 'start', '-p', String(PORT), '-H', '127.0.0.1'], {
    cwd: process.cwd(),
    env,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
}

function waitForServer(proc: ChildProcess, timeoutMs = 30_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    let stderr = '';
    proc.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const tick = async () => {
      if (proc.exitCode !== null) return reject(new Error(`servidor encerrou (${proc.exitCode}): ${stderr.slice(-300)}`));
      try {
        const res = await fetch(`${BASE}/login`, { redirect: 'manual' });
        if (res.status < 500) return resolve();
      } catch {
        // subindo
      }
      if (Date.now() - started > timeoutMs) return reject(new Error(`servidor não respondeu: ${stderr.slice(-300)}`));
      setTimeout(tick, 250);
    };
    void tick();
  });
}

async function ensureRuntime(): Promise<void> {
  try {
    const res = await fetch('http://127.0.0.1:8080/health', { signal: AbortSignal.timeout(1500) });
    if (res.ok) return;
  } catch {
    // sobe abaixo
  }
  console.log('Runtime local parado; executando scripts/local-start.sh...');
  execFileSync('bash', ['scripts/local-start.sh'], { cwd: process.cwd(), stdio: 'inherit' });
}

async function main() {
  const started = Date.now();
  const stamp = Date.now().toString(36);
  const email = `fio-${stamp}@example.com`;
  const password = 'SenhaEidra#2026';
  const dbPath = path.join(process.cwd(), 'data', `eidra-local-fio-${stamp}.db`);
  // O Next carrega .env.local automaticamente; variáveis presentes (mesmo vazias) no processo têm prioridade.
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GROQ_API_KEY: '',
    GEMINI_API_KEY: '',
    OPENROUTER_API_KEY: '',
    TAVILY_API_KEY: '',
    DATABASE_PATH: dbPath,
    EIDRA_LOCAL_ENABLED: '1',
  };
  let proc: ChildProcess | null = null;
  const timings: Record<string, number> = {};
  const planSummary: Record<string, unknown> = {};

  try {
    await ensureRuntime();
    proc = startServer(env);
    await waitForServer(proc);
    const A = new ApiClient();

    section('Preparação sem chaves externas');
    await check('conta criada, modo Local salvo e painel sem externos configurados', async () => {
      const reg = await A.post<{ user?: { id: string }; error?: string }>('/api/auth/register', { name: 'Fio Local', email, password });
      assert(reg.status === 201 && reg.data.user?.id, `cadastro status ${reg.status}: ${reg.data.error ?? ''}`);
      const set = await A.patch('/api/settings', { default_profile: 'eidra-local', default_model: '', temperature: 0.5, memory_enabled: true, response_style: 'balanced', daily_token_limit: 200000 });
      assert(set.status === 200, `settings status ${set.status}`);
      const panel = await A.get<{ providers?: { id: string; configured: boolean; runtime?: { state: string } | null }[] }>('/api/providers');
      const providers = panel.data.providers ?? [];
      assert(providers.find((p) => p.id === 'local')?.runtime?.state === 'ok', 'runtime local não está ok no painel');
      for (const id of ['groq', 'gemini', 'openrouter']) {
        const p = providers.find((x) => x.id === id);
        assert(p && p.configured === false, `${id} configurado sem chave`);
      }
      return 'local ok; groq/gemini/openrouter não configurados';
    });

    section('Planejamento do Fio pelo modelo local');
    const state: { project: ProjectView | null } = { project: null };
    await check('POST /api/threads gera plano pelo EIDRA Local com 4 etapas em português', async () => {
      const t0 = Date.now();
      const r = await A.post<{ id?: string; fallback?: boolean; profileName?: string; error?: string }>('/api/threads', { intention: INTENTION });
      const secs = (Date.now() - t0) / 1000;
      assert(r.status === 201 && r.data.id, `status ${r.status}: ${r.data.error ?? r.text.slice(0, 200)}`);
      assert(r.data.fallback === false, `fallback inesperado: ${r.data.fallback}`);
      assert(/EIDRA Local/i.test(r.data.profileName ?? ''), `profileName: ${r.data.profileName}`);
      const got = await A.get<{ project?: ProjectView }>(`/api/threads/${r.data.id}`);
      assert(got.status === 200 && got.data.project, `GET fio status ${got.status}`);
      const project = got.data.project;
      state.project = project;
      assert(project.profile === 'eidra-local' && project.model === 'eidra-local-1', `perfil/modelo: ${project.profile}/${project.model}`);
      const steps = project.steps ?? [];
      assert(steps.length === 4, `esperava 4 etapas, veio ${steps.length}`);
      const kinds = steps.map((s) => s.kind).join(',');
      const agents = steps.map((s) => s.agent).join(',');
      const modules = steps.map((s) => s.module).join(',');
      const approvals = steps.map((s) => s.requires_approval).join(',');
      assert(kinds === 'brief,content,checklist,review', `kinds: ${kinds}`);
      assert(agents === 'estrategista,criador,executor,critico', `agents: ${agents}`);
      assert(modules === 'core,muse,envoy,core', `modules: ${modules}`);
      assert(approvals === '0,1,0,0', `requires_approval: ${approvals}`);
      for (const s of steps) {
        assert(s.title.trim().length >= 3 && s.description.trim().length >= 5, `etapa ${s.idx} vazia`);
        assert(/[áéíóúâêôãõç]|\b(guia|estud|revis|checklist|objetivo|rotina|passo)\b/i.test(`${s.title} ${s.description}`), `etapa ${s.idx} não parece português/relacionada: ${s.title}`);
      }
      const plan = project.plan;
      assert(plan && plan.summary.trim().length > 5, 'resumo ausente');
      assert((plan.assumptions ?? []).length >= 2 && (plan.risks ?? []).length >= 2, 'premissas/riscos insuficientes');
      const traceTitles = (plan.trace ?? []).map((t) => t.title);
      assert(traceTitles.some((t) => /Plano inicial proposto/.test(t)), 'trace sem plano inicial');
      assert(traceTitles.some((t) => /Plano revisado/.test(t)), 'trace sem revisão do crítico');
      assert(traceTitles.every((t) => !/provedor externo/i.test(t)), `trace menciona externo: ${traceTitles.join(', ')}`);
      timings.planMs = Date.now() - t0;
      planSummary.name = project.name;
      planSummary.summary = plan.summary;
      planSummary.assumptions = plan.assumptions;
      planSummary.risks = plan.risks;
      planSummary.steps = steps.map((s) => ({ idx: s.idx, title: s.title, description: s.description, kind: s.kind, agent: s.agent, module: s.module, requires_approval: s.requires_approval }));
      planSummary.trace = plan.trace;
      return `"${project.name}" em ${secs.toFixed(1)} s; etapas: ${steps.map((s) => `${s.kind}(${s.agent}/${s.module})`).join(' → ')}`;
    });

    section('Ordem, aprovação e execução das etapas');
    await check('etapa fora de ordem é bloqueada', async () => {
      const project = state.project;
      assert(project, 'projeto ausente');
      const second = project.steps?.[1];
      assert(second, 'segunda etapa ausente');
      const r = await A.post(`/api/threads/${project.id}/steps/${second.id}`, { approved: true });
      assert(r.status === 409, `esperava 409, veio ${r.status}: ${r.text.slice(0, 160)}`);
      return 'HTTP 409 antes de concluir a etapa anterior';
    });

    await check('executa todas as etapas com aprovação humana na etapa de conteúdo e gera artefato', async () => {
      const project = state.project;
      assert(project, 'projeto ausente');
      const pid = project.id;
      let cur: ProjectView = project;
      let approvalSeen = false;
      const stepNotes: string[] = [];
      for (const step of [...(cur.steps ?? [])]) {
        const t0 = Date.now();
        let res = await A.post<{ project?: ProjectView; error?: string; fallback?: boolean }>(`/api/threads/${pid}/steps/${step.id}`, {});
        let secs = (Date.now() - t0) / 1000;
        if (res.status === 409) {
          assert(/aprovação/i.test(res.data.error ?? ''), `409 inesperado na etapa ${step.idx + 1}: ${res.data.error ?? ''}`);
          approvalSeen = true;
          const t1 = Date.now();
          res = await A.post<{ project?: ProjectView; error?: string; fallback?: boolean }>(`/api/threads/${pid}/steps/${step.id}`, { approved: true });
          secs = (Date.now() - t1) / 1000;
        }
        assert(res.status === 200 && res.data.project, `etapa ${step.idx + 1} (${step.kind}) falhou (${res.status}): ${res.data.error ?? res.text.slice(0, 200)}`);
        assert(res.data.fallback !== true, `etapa ${step.idx + 1} marcou fallback inesperado`);
        cur = res.data.project;
        const done = cur.steps?.find((s) => s.id === step.id);
        assert(done?.status === 'done', `etapa ${step.idx + 1} não concluiu: ${done?.status}`);
        const output = String(done.output ?? '').trim();
        assert(output.length >= 40, `saída curta na etapa ${step.idx + 1}: ${output.length} chars`);
        timings[`step${step.idx}_ms`] = Math.round(secs * 1000);
        stepNotes.push(`#${step.idx + 1} ${step.kind}: ${secs.toFixed(1)} s, ${output.length} chars`);
      }
      assert(approvalSeen, 'nenhuma etapa exigiu aprovação explícita');
      assert((cur.steps ?? []).every((s) => s.status === 'done'), 'há etapa não concluída');
      assert(cur.status === 'completed', `status final: ${cur.status}`);
      const artifacts = cur.artifacts ?? [];
      assert(artifacts.length >= 1, 'nenhum artefato gerado');
      assert(artifacts.some((a) => /\.(md|txt|ts|js|json|csv)$/i.test(a.name)), `artefato sem extensão de texto: ${artifacts.map((a) => a.name).join(', ')}`);
      const fileRes = await A.request(`/api/files/${artifacts[0].id}`);
      assert(fileRes.status === 200, `download do artefato status ${fileRes.status}`);
      const content = await fileRes.text();
      assert(content.trim().length >= 60, `artefato curto: ${content.length} chars`);
      planSummary.stepOutputs = (cur.steps ?? []).map((s) => ({ idx: s.idx, kind: s.kind, chars: String(s.output ?? '').length, preview: String(s.output ?? '').slice(0, 220) }));
      planSummary.artifacts = artifacts.map((a) => ({ id: a.id, name: a.name, kind: a.kind, mime: a.mime }));
      planSummary.artifactPreview = content.slice(0, 500);
      state.project = cur;
      return `${stepNotes.join(' · ')}; aprovação exigida; artefato "${artifacts[0].name}" com ${content.length} caracteres`;
    });

    await check('página do Fio mostra etapas concluídas e artefato sem chaves', async () => {
      const project = state.project;
      assert(project, 'projeto ausente');
      const page = await A.request(`/app/threads/${project.id}`);
      assert(page.status === 200, `página do fio status ${page.status}`);
      const html = await page.text();
      assert(html.includes(project.name) || html.includes('Plano'), 'página não mostra o fio');
      assert(/conclu|completed|Artefato/i.test(html), 'página sem estado concluído/artefato');
      return `GET /app/threads/[id] 200 com o fio "${project.name}"`;
    });

    const passed = checks.filter((c) => c.ok).length;
    const failed = checks.length - passed;
    const report = {
      generatedAt: new Date().toISOString(),
      kind: 'local-real-fio',
      durationMs: Date.now() - started,
      baseUrl: BASE,
      environment: { externalKeysDisabledWithEmptyEnv: true, profile: 'eidra-local', model: 'eidra-local-1' },
      intention: INTENTION,
      timings,
      plan: planSummary,
      project: state.project ? { id: state.project.id, name: state.project.name, status: state.project.status, profile: state.project.profile, model: state.project.model } : null,
      summary: { total: checks.length, passed, failed },
      checks,
      notes: [
        'Teste real com llama-server b13494 e Qwen2.5-1.5B-Instruct Q4_K_M carregado; planejamento usa JSON Schema forçado pelo llama.cpp.',
        'As chaves externas foram desativadas nesta instância (variáveis vazias têm prioridade sobre .env.local); nenhum provedor externo foi configurado.',
        'A normalização operacional do EIDRA garante a ordem escopo → produção → checklist → crítica, agentes, módulos e aprovação; títulos, descrições, resumo, premissas e riscos são gerados pelo modelo.',
      ],
    };
    fs.mkdirSync(path.join(process.cwd(), 'reports'), { recursive: true });
    fs.writeFileSync(path.join(process.cwd(), 'reports', 'local-fio-report.json'), JSON.stringify(report, null, 2));
    console.log(`\nResumo: ${passed}/${checks.length} verificações passaram, ${failed} falharam em ${Math.round((Date.now() - started) / 1000)} s.`);
    console.log('Relatório: reports/local-fio-report.json');
    if (failed > 0) {
      for (const c of checks.filter((x) => !x.ok)) console.log(`- FALHA ${c.name}: ${c.detail}`);
      process.exitCode = 1;
    }
  } finally {
    if (proc && proc.exitCode === null) {
      proc.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          proc?.kill('SIGKILL');
          resolve();
        }, 2500);
        proc?.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      try {
        fs.rmSync(dbPath + suffix, { force: true });
      } catch {
        // ok
      }
    }
  }
}

main().catch((error) => {
  console.error('Erro fatal no teste do Fio local:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
