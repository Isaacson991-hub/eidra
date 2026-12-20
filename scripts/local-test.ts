// Testes reais do EIDRA Local com o modelo carregado (llama.cpp + Qwen2.5-1.5B).
// Sobe o app Next em duas instâncias SEM chaves externas (GROQ/GEMINI/OPENROUTER/TAVILY):
//   1) modo normal (porta 3102) para streaming, memória, módulos, anexos, código e ferramentas;
//   2) runtime local apontando para uma porta morta (porta 3103), mas COM as chaves externas do
//      ambiente, para provar que o modo Local não aciona nenhum provedor externo quando cai.
// Uso: npm run test:local   (requer build e runtime: npm run build && npm run local:start)
// Grava reports/local-independence-report.json.

import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalRuntimeAdapter } from '../src/providers/local-runtime.ts';

const PRIMARY_PORT = Number(process.env.LOCAL_TEST_PORT ?? 3102);
const DOWN_PORT = Number(process.env.LOCAL_TEST_DOWN_PORT ?? 3103);
const BASE = `http://127.0.0.1:${PRIMARY_PORT}`;
const DOWN_BASE = `http://127.0.0.1:${DOWN_PORT}`;
const MODULES = ['core', 'forge', 'muse', 'lens', 'loom', 'envoy', 'mnemo', 'sight', 'voice'];
const CHECK_TIMEOUT_MS = 180_000;
const REAL_KEYS = {
  GROQ_API_KEY: process.env.GROQ_API_KEY,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
  TAVILY_API_KEY: process.env.TAVILY_API_KEY,
};

interface Check {
  section: string;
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
    checks.push({ section: sectionName, name, ok: true, detail, durationMs: Date.now() - started });
    console.log(`PASS  ${name} — ${detail} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
    return true;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    checks.push({ section: sectionName, name, ok: false, detail, durationMs: Date.now() - started });
    console.log(`FAIL  ${name} — ${detail} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
    return false;
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function serverEnv(dbPath: string, extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  // O Next carrega .env.local automaticamente; variáveis presentes (mesmo vazias) no processo têm prioridade.
  const env: NodeJS.ProcessEnv = { ...process.env };
  const base: Record<string, string> = {
    GROQ_API_KEY: '',
    GEMINI_API_KEY: '',
    OPENROUTER_API_KEY: '',
    TAVILY_API_KEY: '',
    DATABASE_PATH: dbPath,
    EIDRA_LOCAL_ENABLED: '1',
  };
  return { ...env, ...base, ...extra };
}

class ApiClient {
  cookie = '';
  private readonly base: string;
  constructor(base = BASE) {
    this.base = base;
  }
  async request(pathname: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.cookie) headers.set('cookie', this.cookie);
    let body: BodyInit | undefined = init.body ?? undefined;
    if (body && typeof body === 'object' && !(body instanceof FormData)) {
      headers.set('content-type', 'application/json');
      body = JSON.stringify(body);
    }
    const res = await fetch(`${this.base}${pathname}`, { ...init, headers, body });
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
  post<T = Record<string, unknown>>(pathname: string, body?: unknown) {
    return this.json<T>(pathname, { method: 'POST', ...(body !== undefined ? { body: body as BodyInit } : {}) });
  }
  patch<T = Record<string, unknown>>(pathname: string, body: unknown) {
    return this.json<T>(pathname, { method: 'PATCH', body: body as BodyInit });
  }
  get<T = Record<string, unknown>>(pathname: string) {
    return this.json<T>(pathname);
  }
}

interface DoneEvent {
  type: 'done';
  conversationId: string;
  messageId: string;
  content: string;
  module: string;
  profile: string;
  profileName: string;
  model: string;
  fallback: boolean;
  memorySaved: boolean;
  usage: { inputTokens: number; outputTokens: number };
  trace: { agent: string; title: string; details?: string; detail?: string; status: string; ms?: number }[];
}

interface ChatResult {
  status: number;
  done?: DoneEvent;
  deltas: string[];
  statuses: string[];
  errorEvent?: string;
  errorText?: string;
  firstDeltaMs: number | null;
  totalMs: number;
}

async function chat(client: ApiClient, body: Record<string, unknown>): Promise<ChatResult> {
  const started = Date.now();
  const res = await client.request('/api/chat', { method: 'POST', body: JSON.stringify(body) as unknown as BodyInit });
  if (!res.ok) return { status: res.status, deltas: [], statuses: [], errorText: (await res.text()).slice(0, 300), firstDeltaMs: null, totalMs: Date.now() - started };
  const raw = await res.text();
  const events: Record<string, unknown>[] = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line) as Record<string, unknown>);
    } catch {
      // linha inválida
    }
  }
  const deltas = events.filter((e) => e.type === 'delta' && typeof e.text === 'string').map((e) => String(e.text));
  const statuses = events.filter((e) => e.type === 'status' && typeof e.label === 'string').map((e) => String(e.label));
  const done = events.find((e) => e.type === 'done') as unknown as DoneEvent | undefined;
  const error = events.find((e) => e.type === 'error') as { message?: string } | undefined;
  return { status: res.status, done, deltas, statuses, errorEvent: error?.message, totalMs: Date.now() - started, firstDeltaMs: null };
}

function waitForServer(base: string, proc: ChildProcess, timeoutMs = 30_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    let stderr = '';
    proc.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const tick = async () => {
      if (proc.exitCode !== null) return reject(new Error(`servidor ${base} encerrou (código ${proc.exitCode}): ${stderr.slice(-300)}`));
      try {
        const res = await fetch(`${base}/login`, { redirect: 'manual' });
        if (res.status < 500) return resolve();
      } catch {
        // ainda subindo
      }
      if (Date.now() - started > timeoutMs) return reject(new Error(`servidor ${base} não respondeu em ${timeoutMs} ms: ${stderr.slice(-300)}`));
      setTimeout(tick, 250);
    };
    void tick();
  });
}

function startServer(port: number, host: string, env: NodeJS.ProcessEnv): ChildProcess {
  const nextBin = path.join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next');
  return spawn(process.execPath, [nextBin, 'start', '-p', String(port), '-H', host], {
    cwd: process.cwd(),
    env,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
}

async function stopServer(proc: ChildProcess | null): Promise<void> {
  if (!proc || proc.exitCode !== null) return;
  proc.kill('SIGTERM');
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      resolve();
    }, 2500);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function removeDb(dbPath: string): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try {
      fs.rmSync(dbPath + suffix, { force: true });
    } catch {
      // ok
    }
  }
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

async function uploadText(client: ApiClient, name: string, content: string, mime = 'text/plain') {
  const fd = new FormData();
  fd.set('file', new File([content], name, { type: mime }));
  return client.json<{ file?: { id: string; name: string; kind: string }; error?: string }>('/api/files', { method: 'POST', body: fd as unknown as BodyInit });
}

function png1x1(): Uint8Array {
  return new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg==', 'base64'));
}

async function main() {
  const started = Date.now();
  const stamp = Date.now().toString(36);
  const email = `local-${stamp}@example.com`;
  const password = 'SenhaEidra#2026';
  const dbPrimary = path.join(process.cwd(), 'data', `eidra-local-test-${stamp}.db`);
  const dbDown = path.join(process.cwd(), 'data', `eidra-local-down-${stamp}.db`);
  let primary: ChildProcess | null = null;
  let down: ChildProcess | null = null;
  let A: ApiClient | null = null;
  const runtimeMeta: Record<string, unknown> = {};

  // Metadados de hardware/processo (medidos, sem inventar benchmarks).
  let rssMb: number | null = null;
  try {
    const pid = Number(fs.readFileSync(path.join(process.cwd(), 'runtime', 'llama.pid'), 'utf8').trim());
    const rssKb = Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' }).trim());
    if (Number.isFinite(rssKb) && rssKb > 0) rssMb = Math.round(rssKb / 1024);
  } catch {
    // sem pid
  }
  const memInfo = fs.readFileSync('/proc/meminfo', 'utf8');
  const memTotalKb = Number(/MemTotal:\s+(\d+)/.exec(memInfo)?.[1] ?? 0);
  const memAvailableKb = Number(/MemAvailable:\s+(\d+)/.exec(memInfo)?.[1] ?? 0);
  const hardware = {
    cpus: os.cpus().length,
    cpuModel: os.cpus()[0]?.model ?? 'desconhecido',
    arch: os.arch(),
    platform: os.platform(),
    memTotalMb: Math.round(memTotalKb / 1024),
    memAvailableAtStartMb: Math.round(memAvailableKb / 1024),
    llamaRssMb: rssMb,
  };

  try {
    await ensureRuntime();
    primary = startServer(PRIMARY_PORT, '0.0.0.0', serverEnv(dbPrimary));
    await waitForServer(BASE, primary);
    A = new ApiClient(BASE);

    section('Runtime real e independência');
    await check('runtime llama.cpp carregado com o modelo Qwen2.5 1.5B', async () => {
      const health = await (await fetch('http://127.0.0.1:8080/health')).json() as { status?: string };
      assert(health.status === 'ok', `health: ${JSON.stringify(health)}`);
      const props = await (await fetch('http://127.0.0.1:8080/props')).json() as {
        model_alias?: string; model_path?: string; build_info?: string; total_slots?: number; default_generation_settings?: { n_ctx?: number };
      };
      assert(props.model_alias === 'eidra-local-1', `alias: ${props.model_alias}`);
      assert(String(props.model_path).includes('qwen2.5-1.5b-instruct-q4_k_m.gguf'), `model_path: ${props.model_path}`);
      assert(String(props.build_info).startsWith('b13494'), `build: ${props.build_info}`);
      assert(props.default_generation_settings?.n_ctx === 4096, `n_ctx: ${props.default_generation_settings?.n_ctx}`);
      assert(props.total_slots === 1, `slots: ${props.total_slots}`);
      Object.assign(runtimeMeta, { alias: props.model_alias, modelPath: props.model_path, build: props.build_info, context: props.default_generation_settings?.n_ctx, slots: props.total_slots, rssMb });
      return `alias eidra-local-1, Qwen2.5-1.5B-Instruct Q4_K_M, build ${props.build_info}, contexto 4096, 1 slot, RSS ${rssMb ?? '?'} MB`;
    });

    await check('cadastro e seleção do modo Local', async () => {
      const reg = await A!.post<{ user?: { id: string }; error?: string }>('/api/auth/register', { name: 'Local Teste', email, password });
      assert(reg.status === 201 && reg.data.user?.id, `cadastro status ${reg.status}: ${reg.data.error ?? reg.text.slice(0, 100)}`);
      const set = await A!.patch('/api/settings', { default_profile: 'eidra-local', default_model: '', temperature: 0.6, memory_enabled: true, response_style: 'balanced', daily_token_limit: 200000 });
      assert(set.status === 200, `settings status ${set.status}`);
      return 'conta criada, perfil eidra-local salvo';
    });

    await check('painel mostra Local disponível e externos não configurados (sem chaves)', async () => {
      const r = await A!.get<{ providers?: PanelProvider[]; policy?: Record<string, unknown> }>('/api/providers');
      assert(r.status === 200, `status ${r.status}`);
      const providers = r.data.providers ?? [];
      const local = providers.find((p) => p.id === 'local');
      assert(local?.configured === true && local.runtime?.state === 'ok', `local: ${JSON.stringify(local?.runtime?.state)}`);
      assert(local.runtime?.loadedModel === 'qwen2.5-1.5b-instruct-q4_k_m.gguf', `modelo carregado: ${local.runtime?.loadedModel}`);
      assert(String(local.runtime?.version).startsWith('b13494'), `versão: ${local.runtime?.version}`);
      assert(local.runtime?.contextSize === 4096 && local.runtime?.totalSlots === 1, 'contexto/slots');
      assert(local.runtime?.baseUrl === 'http://127.0.0.1:8080', `endpoint: ${local.runtime?.baseUrl}`);
      for (const id of ['groq', 'gemini', 'openrouter']) {
        const p = providers.find((x) => x.id === id);
        assert(p && p.configured === false && p.keyHint === null, `${id} não deveria estar configurado`);
        assert(p.usage.calls === 0, `${id} com chamadas: ${p.usage.calls}`);
      }
      const text = r.text;
      for (const key of Object.values(REAL_KEYS)) if (key) assert(!text.includes(key), 'chave do ambiente vazou no painel sem chaves');
      return '4 provedores; local ok com modelo/versão/contexto/slots; groq/gemini/openrouter configured=false e usage.calls=0';
    });

    await check('botão "Testar conexão" do Local executa chamada real', async () => {
      const r = await A!.post<{ result?: { ok: boolean; model: string; latencyMs: number | null; error?: string }; panel?: { providers?: PanelProvider[] } }>('/api/providers/local/test', {});
      assert(r.status === 200 && r.data.result?.ok === true, `status ${r.status}, result ${JSON.stringify(r.data.result)}`);
      const local = r.data.panel?.providers?.find((p) => p.id === 'local');
      assert(local?.lastTest?.ok === true, 'lastTest não registrado no painel');
      assert((local.runtime?.tokensPerSecond ?? 0) > 0, `tokens/s ausente: ${local?.runtime?.tokensPerSecond}`);
      return `ok em ${r.data.result.latencyMs} ms, modelo ${r.data.result.model}, ${local?.runtime?.tokensPerSecond?.toFixed(1)} tok/s`;
    });

    await check('botão "Testar geração" do Local gera texto real e atualiza o painel', async () => {
      const r = await A!.post<{ result?: { ok: boolean; latencyMs: number | null; model: string; replyPreview?: string; error?: string }; panel?: { providers?: PanelProvider[] } }>('/api/providers/local/generate', { prompt: 'Responda em uma única frase curta em português: para que serve a memória?' });
      assert(r.status === 200 && r.data.result?.ok === true, `status ${r.status}, result ${JSON.stringify(r.data.result)}`);
      const preview = String(r.data.result.replyPreview ?? '');
      assert(preview.trim().length >= 8, `prévia vazia: "${preview}"`);
      const local = r.data.panel?.providers?.find((p) => p.id === 'local');
      assert(local?.runtime?.lastGeneration != null, 'lastGeneration ausente');
      assert((local.runtime?.tokensPerSecond ?? 0) > 0, 'tokens/s ausente');
      return `"${preview.replace(/\s+/g, ' ').slice(0, 90)}" em ${r.data.result.latencyMs} ms, ${local?.runtime?.tokensPerSecond?.toFixed(1)} tok/s, última geração registrada`;
    });

    section('Chat Local: streaming, continuidade, memória, módulos, anexos e código');
    const state: { conv?: string; msg?: string; localConv?: string } = {};

    await check('chat Local transmite streaming real com o modelo carregado', async () => {
      const r = await chat(A!, { module: 'core', content: 'Olá, EIDRA! Explique em duas frases curtas, em português, o que é foco.' });
      assert(r.status === 200 && r.done, `status ${r.status} ${r.errorEvent ?? r.errorText ?? ''}`);
      assert(r.done.profile === 'eidra-local' && r.done.model === 'eidra-local-1', `perfil/modelo ${r.done.profile}/${r.done.model}`);
      assert(r.done.fallback === false, 'fallback não deveria ocorrer no modo Local');
      assert(r.deltas.length >= 2, `apenas ${r.deltas.length} delta(s)`);
      assert(r.deltas.join('').trim() === r.done.content.trim(), 'deltas não formam o texto final');
      assert(r.done.usage.outputTokens > 0 && r.done.usage.inputTokens > 0, `tokens: ${JSON.stringify(r.done.usage)}`);
      assert(r.done.trace.some((t) => /Resposta gerada pelo modelo local/.test(t.title)), 'trace sem geração local');
      state.conv = r.done.conversationId;
      state.msg = r.done.messageId;
      return `${r.deltas.length} deltas em ${(r.totalMs / 1000).toFixed(1)} s, ${r.done.usage.inputTokens}/${r.done.usage.outputTokens} tokens entrada/saída, "${r.done.content.replace(/\s+/g, ' ').slice(0, 90)}…"`;
    });

    await check('continuidade: modelo lembra nome e rotina da mensagem anterior', async () => {
      assert(state.conv, 'conversa ausente');
      const first = await chat(A!, { module: 'core', content: 'Meu nome é Ana e eu estudo 30 minutos por dia. Guarde essas duas informações para a próxima pergunta.', conversationId: state.conv });
      assert(first.status === 200 && first.done, `primeira mensagem falhou: ${first.errorEvent ?? first.errorText ?? ''}`);
      const second = await chat(A!, { module: 'core', content: 'Qual é o meu nome e quanto tempo por dia eu estudo? Responda em uma frase curta.', conversationId: state.conv });
      assert(second.status === 200 && second.done, `segunda mensagem falhou: ${second.errorEvent ?? second.errorText ?? ''}`);
      const answer = second.done.content.toLowerCase();
      assert(answer.includes('ana'), `não lembrou o nome: "${second.done.content.slice(0, 160)}"`);
      assert(/\b30\b/.test(answer), `não lembrou os 30 minutos: "${second.done.content.slice(0, 160)}"`);
      assert(second.done.conversationId === state.conv, 'conversa mudou');
      return `resposta: "${second.done.content.replace(/\s+/g, ' ').slice(0, 110)}…"`;
    });

    await check('memória: /lembrar, listagem, recuperação contextual e não recuperação', async () => {
      const save = await chat(A!, { module: 'mnemo', content: '/lembrar prefiro respostas curtas com exemplos em TypeScript' });
      assert(save.status === 200 && save.done?.memorySaved === true, `status ${save.status}, memorySaved=${save.done?.memorySaved}`);
      const mem = await A!.get<{ memories?: { content: string }[] }>('/api/memories');
      assert(mem.status === 200 && (mem.data.memories ?? []).some((m) => m.content.includes('respostas curtas')), 'memória não listada');
      const recall = await chat(A!, { module: 'mnemo', content: 'o que você lembra sobre respostas curtas e exemplos?' });
      assert(recall.status === 200 && recall.done, `recall falhou: ${recall.errorEvent ?? recall.errorText ?? ''}`);
      // O modelo pode parafrasear (por exemplo, "resposta breve"); exige o sentido e o tema guardados.
      assert(/(curt|breve)/i.test(recall.done.content) && /typescript/i.test(recall.done.content), `resposta não recuperou memória: "${recall.done.content.slice(0, 180)}"`);
      const unrelated = await chat(A!, { module: 'mnemo', content: 'o que você lembra sobre astronomia?' });
      assert(unrelated.status === 200 && unrelated.done, `unrelated falhou: ${unrelated.errorEvent ?? unrelated.errorText ?? ''}`);
      assert(!unrelated.done.content.includes('respostas curtas'), 'memória irrelevante foi recuperada');
      return `recall usou a memória pelo modelo local (${recall.done.usage.outputTokens} tokens de saída); pergunta não relacionada não puxou a memória`;
    });

    await check('nove módulos respondem pelo modelo local com identidade', async () => {
      const parts: string[] = [];
      for (const module of MODULES) {
        const r = await chat(A!, { module, content: 'oi' });
        assert(r.status === 200 && r.done, `módulo ${module}: status ${r.status} ${r.errorEvent ?? r.errorText ?? ''}`);
        assert(r.done.module === module, `módulo ${module} retornou ${r.done.module}`);
        assert(r.done.profile === 'eidra-local' && r.done.model === 'eidra-local-1', `${module}: ${r.done.profile}/${r.done.model}`);
        assert(r.done.fallback === false, `${module}: fallback inesperado`);
        assert(r.done.content.trim().length > 0 && r.done.usage.outputTokens > 0, `${module}: resposta vazia (chars=${r.done.content.length}, tokens=${JSON.stringify(r.done.usage)}, texto="${r.done.content.slice(0, 120)}")`);
        parts.push(`${module}:${r.done.usage.outputTokens}t`);
      }
      return parts.join(' ');
    });

    await check('anexo de texto: modelo local lê data e sala do arquivo', async () => {
      const up = await uploadText(A!, 'memorando.txt', 'Informação do projeto: o encontro acontece em 14 de março, na sala B.');
      assert(up.status === 201 && up.data.file?.id, `upload status ${up.status}: ${up.data.error ?? ''}`);
      const r = await chat(A!, { module: 'mnemo', content: 'Em que data e sala acontece o encontro descrito no anexo? Responda apenas com a data e a sala.', attachmentIds: [up.data.file.id] });
      assert(r.status === 200 && r.done, `status ${r.status} ${r.errorEvent ?? r.errorText ?? ''}`);
      const answer = r.done.content.replace(/\s+/g, ' ').trim();
      assert(/14 de mar[çc]o/i.test(answer) && /sala\s*(é\s*)?B/i.test(answer), `resposta não usou o anexo: "${answer.slice(0, 160)}"`);
      return `resposta "${answer.slice(0, 100)}"`;
    });

    await check('anexo CSV: ferramenta auxiliar calcula a soma exata e o modelo responde', async () => {
      const up = await uploadText(A!, 'vendas.csv', 'produto,valor\ncaderno,100\ncaneta,200\nmochila,300\n', 'text/csv');
      assert(up.status === 201 && up.data.file?.id, `upload status ${up.status}: ${up.data.error ?? ''}`);
      const r = await chat(A!, { module: 'loom', content: 'Qual é a soma da coluna valor da tabela anexada? Responda apenas com o número.', attachmentIds: [up.data.file.id] });
      assert(r.status === 200 && r.done, `status ${r.status} ${r.errorEvent ?? r.errorText ?? ''}`);
      assert(/\b600\b/.test(r.done.content), `esperava 600 na resposta: "${r.done.content.slice(0, 180)}"`);
      return `soma correta 600 na resposta: "${r.done.content.replace(/\s+/g, ' ').slice(0, 100)}"`;
    });

    await check('geração de código no modo Local', async () => {
      const r = await chat(A!, { module: 'forge', content: 'Escreva em TypeScript uma função soma(a: number, b: number): number. Responda somente com o bloco de código.', temperature: 0.2 } as Record<string, unknown>);
      assert(r.status === 200 && r.done, `status ${r.status} ${r.errorEvent ?? r.errorText ?? ''}`);
      assert(r.done.profile === 'eidra-local' && r.done.model === 'eidra-local-1', `${r.done.profile}/${r.done.model}`);
      assert(r.done.usage.outputTokens > 0, 'sem tokens de saída');
      const text = r.done.content;
      assert(/soma\s*\(/.test(text) && /return|=>/.test(text) && /number/.test(text), `código não reconhecido: "${text.slice(0, 200)}"`);
      return `bloco de ${text.length} caracteres em ${(r.totalMs / 1000).toFixed(1)} s: "${text.replace(/\s+/g, ' ').slice(0, 110)}…"`;
    });

    await check('imagem no modo Local declara limite sem enviar nada para fora', async () => {
      const fd = new FormData();
      fd.set('file', new File([png1x1() as unknown as BlobPart], 'pixel.png', { type: 'image/png' }));
      const up = await A!.json<{ file?: { id: string }; error?: string }>('/api/files', { method: 'POST', body: fd as unknown as BodyInit });
      assert(up.status === 201 && up.data.file?.id, `upload PNG status ${up.status}: ${up.data.error ?? ''}`);
      const r = await chat(A!, { module: 'sight', content: 'Descreva a imagem anexada.', attachmentIds: [up.data.file.id] });
      assert(r.status === 200 && r.done, `status ${r.status} ${r.errorEvent ?? r.errorText ?? ''}`);
      assert(/não interpreta imagens/i.test(r.done.content), `resposta sem declaração de limite: "${r.done.content.slice(0, 140)}"`);
      assert(/Nenhuma imagem foi enviada/i.test(r.done.content), 'não afirmou que nada saiu');
      assert(r.done.profile === 'eidra-local' && r.done.fallback === false, `${r.done.profile}/${r.done.fallback}`);
      return 'resposta honesta de limite, perfil local, fallback=false';
    });

    await check('ferramentas nativas do llama.cpp: modelo devolve tool_call real', async () => {
      const adapter = new LocalRuntimeAdapter();
      const res = await adapter.complete({
        model: 'eidra-local-1',
        temperature: 0.1,
        maxTokens: 120,
        messages: [
          { role: 'system', content: 'Você deve usar SEMPRE a ferramenta calcular para qualquer conta matemática. Não calcule de cabeça.' },
          { role: 'user', content: 'Use a ferramenta calcular para resolver 128 * 7.' },
        ],
        tools: [{
          type: 'function',
          function: {
            name: 'calcular',
            description: 'Calcula uma expressão aritmética com precisão exata.',
            parameters: { type: 'object', properties: { expressao: { type: 'string' } }, required: ['expressao'] },
          },
        }],
      });
      const call = res.toolCalls?.find((c) => c.name === 'calcular');
      assert(call, `sem tool_call de calcular (finish=${res.finishReason}, texto="${res.text.slice(0, 100)}")`);
      assert(/128/.test(call.arguments) && /7/.test(call.arguments), `argumentos inesperados: ${call.arguments}`);
      let deltaCount = 0;
      let streamedText = '';
      const deltas = await adapter.complete(
        { model: 'eidra-local-1', temperature: 0.2, maxTokens: 48, messages: [{ role: 'user', content: 'Diga apenas: olá mundo.' }] },
        (d) => {
          deltaCount += 1;
          streamedText += d;
        },
      );
      assert((deltas.usage?.completionTokens ?? 0) > 0, 'sem usage real');
      assert(deltaCount >= 2, `apenas ${deltaCount} delta direto`);
      assert(streamedText.trim() === deltas.text.trim() && deltas.text.trim().length > 0, 'streaming direto divergente');
      return `tool_call ${call.name}(${call.arguments.slice(0, 60)}), finish=${res.finishReason}; streaming direto com ${deltaCount} deltas e ${deltas.usage?.completionTokens} tokens`;
    });

    section('Acesso por rede e interface');
    await check('app responde a User-Agent Android via IP da rede, e runtime segue só em loopback', async () => {
      const ifaces = os.networkInterfaces();
      let ip: string | null = null;
      for (const list of Object.values(ifaces)) {
        for (const info of list ?? []) {
          if (info.family === 'IPv4' && !info.internal) {
            ip = info.address;
            break;
          }
        }
        if (ip) break;
      }
      assert(ip, 'nenhum IPv4 não-loopback disponível nesta máquina');
      const androidUa = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
      const login = await fetch(`http://${ip}:${PRIMARY_PORT}/login`, { headers: { 'user-agent': androidUa } });
      assert(login.status === 200, `login via IP status ${login.status}`);
      const html = await login.text();
      assert(/name="viewport"[^>]*width=device-width/i.test(html), 'sem viewport mobile');
      const page = await fetch(`http://${ip}:${PRIMARY_PORT}/app/chat`, { headers: { 'user-agent': androidUa, cookie: A!.cookie } });
      assert(page.status === 200, `página autenticada via IP status ${page.status}`);
      const appHtml = await page.text();
      assert(/name="viewport"[^>]*width=device-width/i.test(appHtml), 'app sem viewport mobile');
      assert(/EIDRA/i.test(appHtml), 'página sem conteúdo EIDRA');
      let runtimeExposed = false;
      try {
        const probe = await fetch(`http://${ip}:8080/health`, { signal: AbortSignal.timeout(1500) });
        runtimeExposed = probe.ok;
      } catch {
        runtimeExposed = false;
      }
      assert(!runtimeExposed, `runtime respondeu em ${ip}:8080 (deveria escutar só em loopback)`);
      return `login e /app/chat responderam 200 em http://${ip}:${PRIMARY_PORT} com User-Agent Android; runtime recusou conexão em ${ip}:8080 (loopback apenas). Simulação HTTP, sem aparelho físico.`;
    });

    section('Runtime local indisponível com chaves externas presentes');
    await stopServer(primary);
    primary = null;
    const downEnv = serverEnv(dbDown, {
      ...(REAL_KEYS.GROQ_API_KEY ? { GROQ_API_KEY: REAL_KEYS.GROQ_API_KEY } : {}),
      ...(REAL_KEYS.GEMINI_API_KEY ? { GEMINI_API_KEY: REAL_KEYS.GEMINI_API_KEY } : {}),
      ...(REAL_KEYS.OPENROUTER_API_KEY ? { OPENROUTER_API_KEY: REAL_KEYS.OPENROUTER_API_KEY } : {}),
      EIDRA_LOCAL_URL: 'http://127.0.0.1:8099',
      EIDRA_LOCAL_TIMEOUT_MS: '1500',
    });
    // A instância secundária recebe as chaves reais do ambiente (se existirem) para provar que o modo Local não as usa.
    down = startServer(DOWN_PORT, '127.0.0.1', downEnv);
    await waitForServer(DOWN_BASE, down);
    const B = new ApiClient(DOWN_BASE);

    await check('registro e painel: externos configurados, Local indisponível', async () => {
      const reg = await B.post<{ user?: { id: string }; error?: string }>('/api/auth/register', { name: 'Sem Runtime', email: `down-${stamp}@example.com`, password });
      assert(reg.status === 201 && reg.data.user?.id, `cadastro status ${reg.status}: ${reg.data.error ?? ''}`);
      const set = await B.patch('/api/settings', { default_profile: 'eidra-local', default_model: '', temperature: 0.6, memory_enabled: true, response_style: 'balanced', daily_token_limit: 200000 });
      assert(set.status === 200, `settings status ${set.status}`);
      const panel = await B.get<{ providers?: PanelProvider[] }>('/api/providers');
      assert(panel.status === 200, `painel status ${panel.status}`);
      const providers = panel.data.providers ?? [];
      const local = providers.find((p) => p.id === 'local');
      assert(local?.runtime?.state === 'unavailable', `estado local: ${local?.runtime?.state}`);
      assert(local.available === false, 'local não deveria estar disponível');
      const configuredExternal = providers.filter((p) => p.id !== 'local' && p.configured).map((p) => p.id);
      for (const id of configuredExternal) assert(providers.find((p) => p.id === id)?.usage.calls === 0, 'uso externo inicial');
      return `local=${local?.runtime?.state}; externos configurados nesta instância: ${configuredExternal.join(', ') || 'nenhum (chaves ausentes no ambiente)'}`;
    });

    await check('chat no modo Local com runtime morto informa indisponibilidade e não chama externos', async () => {
      const r = await chat(B, { module: 'core', content: 'Responda em uma frase: o que é foco?' });
      assert(r.status === 200 && r.done, `status ${r.status} ${r.errorEvent ?? r.errorText ?? ''}`);
      assert(r.done.profile === 'eidra-local' && r.done.model === 'eidra-local-1', `${r.done.profile}/${r.done.model}`);
      assert(r.done.fallback === false, 'fallback externo sinalizado no modo Local');
      assert(/indispon[ií]vel/i.test(r.done.content), `não informou indisponibilidade: "${r.done.content.slice(0, 160)}"`);
      assert(/Nenhum provedor externo foi acionado/i.test(r.done.content), 'não afirmou que nenhum externo foi acionado');
      assert(r.done.usage.inputTokens === 0 && r.done.usage.outputTokens === 0, `tokens inesperados: ${JSON.stringify(r.done.usage)}`);
      assert(r.done.trace.some((t) => /Runtime local indisponível/.test(t.title)), 'trace sem registro de indisponibilidade');
      state.localConv = r.done.conversationId;
      state.msg = r.done.messageId;
      const page = await B.request(`/app/chat/${r.done.conversationId}`);
      assert(page.status === 200, `página da conversa status ${page.status}`);
      const html = await page.text();
      assert(html.includes('indispon') || html.includes('O **EIDRA Local**'), 'histórico não preservou a resposta de indisponibilidade');
      const panel = await B.get<{ providers?: PanelProvider[] }>('/api/providers');
      const usage = (panel.data.providers ?? []).filter((p) => p.id !== 'local').map((p) => `${p.id}:${p.usage.calls}`).join(',');
      for (const p of (panel.data.providers ?? []).filter((x) => x.id !== 'local')) assert(p.usage.calls === 0, `${p.id} foi chamado: ${p.usage.calls}`);
      return `resposta de indisponibilidade salva, usage 0/0, uso externo após o chat: ${usage}`;
    });

    await check('criar Fio no modo Local sem runtime retorna 503 e não cria projeto nem chama externos', async () => {
      const before = await B.get<{ projects?: unknown[] }>('/api/threads');
      const r = await B.post<{ error?: string }>('/api/threads', { intention: 'Criar um guia rápido sobre foco para estudantes' });
      assert(r.status === 503, `esperava 503, veio ${r.status}: ${r.text.slice(0, 200)}`);
      assert(/Local/i.test(r.data.error ?? r.text) && /indispon/i.test(r.data.error ?? r.text), `erro sem detalhe de indisponibilidade: ${r.text.slice(0, 200)}`);
      assert(/Nenhum provedor externo foi acionado/i.test(r.data.error ?? r.text), 'não afirmou ausência de externos');
      const after = await B.get<{ projects?: unknown[] }>('/api/threads');
      assert((after.data.projects ?? []).length === (before.data.projects ?? []).length, 'projeto foi criado apesar do 503');
      const panel = await B.get<{ providers?: PanelProvider[] }>('/api/providers');
      for (const p of (panel.data.providers ?? []).filter((x) => x.id !== 'local')) assert(p.usage.calls === 0, `${p.id} foi chamado: ${p.usage.calls}`);
      return `HTTP 503 com mensagem clara; projetos antes/depois: ${(before.data.projects ?? []).length}/${(after.data.projects ?? []).length}; externos com 0 chamadas`;
    });

    const passed = checks.filter((c) => c.ok).length;
    const failed = checks.length - passed;
    const report = {
      generatedAt: new Date().toISOString(),
      kind: 'local-real-independence',
      durationMs: Date.now() - started,
      hardware,
      runtime: runtimeMeta,
      baseUrl: BASE,
      downBaseUrl: DOWN_BASE,
      environment: {
        primaryServerWithoutExternalKeys: true,
        downServerHasExternalKeys: Object.fromEntries(Object.entries(REAL_KEYS).map(([k, v]) => [k, Boolean(v)])),
      },
      summary: { total: checks.length, passed, failed },
      checks,
      notes: [
        'Testes reais com llama-server b13494 e Qwen2.5-1.5B-Instruct Q4_K_M carregado; nenhuma resposta foi simulada.',
        'O acesso "Android" é uma requisição HTTP com User-Agent de celular Android e viewport mobile; não houve aparelho físico nem execução do modelo no Android.',
        'As chaves externas do ambiente foram removidas da instância principal e mantidas apenas na instância de runtime morto, para comprovar que o modo Local não aciona provedores externos.',
        'A instância primária escuta em 0.0.0.0 para o teste via IP da rede; o runtime llama.cpp permanece em 127.0.0.1:8080 e recusou conexão pelo IP da rede.',
      ],
    };
    fs.mkdirSync(path.join(process.cwd(), 'reports'), { recursive: true });
    fs.writeFileSync(path.join(process.cwd(), 'reports', 'local-independence-report.json'), JSON.stringify(report, null, 2));
    console.log(`\nResumo: ${passed}/${checks.length} verificações passaram, ${failed} falharam em ${Math.round((Date.now() - started) / 1000)} s.`);
    console.log('Relatório: reports/local-independence-report.json');
    if (failed > 0) {
      for (const c of checks.filter((x) => !x.ok)) console.log(`- FALHA ${c.name}: ${c.detail}`);
      process.exitCode = 1;
    }
  } finally {
    await stopServer(primary);
    await stopServer(down);
    removeDb(dbPrimary);
    removeDb(dbDown);
  }
}

interface PanelProvider {
  id: string;
  configured: boolean;
  keyHint: string | null;
  available: boolean;
  usage: { calls: number; successes: number; failures: number; promptTokens: number; completionTokens: number; totalTokens: number };
  lastTest: { at: string; ok: boolean; latencyMs: number | null; error: string | null } | null;
  runtime: {
    state: string;
    baseUrl: string;
    loadedModel: string | null;
    version: string | null;
    contextSize: number | null;
    totalSlots: number | null;
    tokensPerSecond: number | null;
    maxTokens: number;
    maxConcurrency: number;
    timeoutMs: number;
    lastGeneration: { at: string; completionTokens: number; latencyMs: number } | null;
  } | null;
}

main().catch((error) => {
  console.error('Erro fatal no teste local:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
