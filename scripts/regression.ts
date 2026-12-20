// Testes de regressão ponta a ponta da aplicação EIDRA integrada.
// Uso: BASE_URL=http://127.0.0.1:3100 node scripts/regression.ts
// Requer o servidor de produção rodando (next start). Para o teste de fallback,
// o próprio script sobe uma segunda instância com GROQ_API_KEY inválida.

import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = (process.env.BASE_URL ?? 'http://127.0.0.1:3100').replace(/\/$/, '');
const MODULES = ['core', 'forge', 'muse', 'lens', 'loom', 'envoy', 'mnemo', 'sight', 'voice'];
const CHECK_TIMEOUT_MS = 180_000;

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

const checks: Check[] = [];
let currentSection = '';

function section(name: string) {
  currentSection = name;
  console.log(`\n== ${name} ==`);
}

async function check(name: string, fn: () => Promise<string> | string): Promise<boolean> {
  const fullName = currentSection ? `${currentSection} · ${name}` : name;
  try {
    const detail = await Promise.race([
      Promise.resolve().then(fn),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('tempo esgotado no teste')), CHECK_TIMEOUT_MS)),
    ]);
    checks.push({ name: fullName, ok: true, detail: String(detail) });
    console.log(`PASS  ${fullName} — ${detail}`);
    return true;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    checks.push({ name: fullName, ok: false, detail });
    console.log(`FAIL  ${fullName} — ${detail}`);
    return false;
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

class ApiClient {
  cookie = '';
  private readonly base: string;
  constructor(base = BASE_URL) {
    this.base = base;
  }
  private saveCookies(res: Response): void {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of list) {
      const pair = raw.split(';')[0] ?? '';
      const eq = pair.indexOf('=');
      if (eq < 0) continue;
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      if (name === 'eidra_session') this.cookie = value ? `eidra_session=${value}` : '';
    }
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
    this.saveCookies(res);
    return res;
  }
  async json<T = Record<string, unknown>>(pathname: string, init: RequestInit = {}): Promise<{ status: number; ok: boolean; data: T; text: string }> {
    const res = await this.request(pathname, init);
    const text = await res.text();
    let data = {} as T;
    try {
      data = JSON.parse(text) as T;
    } catch {
      // resposta não JSON
    }
    return { status: res.status, ok: res.ok, data, text };
  }
  async get<T = Record<string, unknown>>(pathname: string) {
    return this.json<T>(pathname);
  }
  async post<T = Record<string, unknown>>(pathname: string, body?: unknown) {
    return this.json<T>(pathname, { method: 'POST', ...(body !== undefined ? { body: body as BodyInit } : {}) });
  }
  async patch<T = Record<string, unknown>>(pathname: string, body: unknown) {
    return this.json<T>(pathname, { method: 'PATCH', body: body as BodyInit });
  }
  async del<T = Record<string, unknown>>(pathname: string) {
    return this.json<T>(pathname, { method: 'DELETE' });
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
  trace: unknown[];
}

interface ChatResult {
  status: number;
  done?: DoneEvent;
  errorText?: string;
  errorEvent?: string;
}

async function chat(client: ApiClient, body: Record<string, unknown>): Promise<ChatResult> {
  const res = await client.request('/api/chat', { method: 'POST', body: JSON.stringify(body) as unknown as BodyInit });
  const raw = await res.text();
  if (!res.ok) return { status: res.status, errorText: raw.slice(0, 300) };
  const events = raw
    .split('\n')
    .filter((l) => l.trim().length > 0)
    .map((l) => {
      try {
        return JSON.parse(l) as Record<string, unknown>;
      } catch {
        return { type: 'raw', line: l };
      }
    });
  const done = events.find((e) => e.type === 'done') as unknown as DoneEvent | undefined;
  const errorEvent = events.find((e) => e.type === 'error') as { message?: string } | undefined;
  return { status: res.status, done, errorEvent: errorEvent?.message };
}

const DEFAULT_SETTINGS = {
  temperature: 0.7,
  response_style: 'balanced',
  memory_enabled: true,
  daily_token_limit: 200000,
};

async function setProfile(client: ApiClient, profile: string, model = '') {
  return client.patch('/api/settings', { ...DEFAULT_SETTINGS, default_profile: profile, default_model: model });
}

async function uploadText(client: ApiClient, name: string, content: string, mime = 'text/plain') {
  const fd = new FormData();
  fd.set('file', new File([content], name, { type: mime }));
  return client.json<{ file?: { id: string; name: string; kind: string } ; error?: string }>('/api/files', { method: 'POST', body: fd as unknown as BodyInit });
}

async function uploadBytes(client: ApiClient, name: string, bytes: Uint8Array, mime: string) {
  const fd = new FormData();
  fd.set('file', new File([bytes as unknown as BlobPart], name, { type: mime }));
  return client.json<{ file?: { id: string; name: string; kind: string }; error?: string }>('/api/files', { method: 'POST', body: fd as unknown as BodyInit });
}

async function waitForServer(base: string, timeoutMs = 20_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${base}/login`, { redirect: 'manual' });
      if (res.status < 500) return;
    } catch {
      // ainda subindo
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Servidor ${base} não respondeu em ${timeoutMs} ms.`);
}

function png1x1(): Uint8Array {
  return new Uint8Array(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg==',
      'base64',
    ),
  );
}

async function main() {
  const started = Date.now();
  const stamp = Date.now().toString(36);
  const emailA = `reg-a-${stamp}@example.com`;
  const emailB = `reg-b-${stamp}@example.com`;
  const password = 'SenhaEidra#2026';
  const A = new ApiClient();
  const B = new ApiClient();

  const state: {
    convA?: string;
    msgA?: string;
    fileA?: string;
    imageA?: string;
    projectA?: string;
    firstStepA?: { id: string };
    artifactA?: string;
    conversationsA?: { id: string; message_count: number; preview: string | null }[];
  } = {};

  // ---------- Interface e autenticação ----------
  section('Interface e autenticação');
  await check('página de login carrega com viewport mobile e CSS responsivo', async () => {
    const res = await fetch(`${BASE_URL}/login`);
    assert(res.status === 200, `status ${res.status}`);
    const html = await res.text();
    assert(/name="viewport"[^>]*width=device-width/i.test(html), 'sem meta viewport com width=device-width');
    const cssLinks = [...html.matchAll(/href="(\/_next\/static\/[^"]+\.css[^"]*)"/g)].map((m) => m[1]);
    assert(cssLinks.length > 0, 'nenhum CSS encontrado no HTML');
    let media = false;
    for (const link of cssLinks) {
      const css = await (await fetch(`${BASE_URL}${link}`)).text();
      if (/@media\s*\(/.test(css)) media = true;
    }
    assert(media, 'CSS sem media queries');
    return `viewport presente, ${cssLinks.length} folha(s) CSS com @media (verificação automática, não visual)`;
  });

  await check('rota protegida redireciona para login sem sessão', async () => {
    const res = await fetch(`${BASE_URL}/app/chat`, { redirect: 'manual' });
    assert(res.status >= 300 && res.status < 400, `status ${res.status}`);
    const loc = res.headers.get('location') ?? '';
    assert(loc.includes('/login'), `location inesperado: ${loc}`);
    return `HTTP ${res.status} -> ${loc}`;
  });

  await check('cadastro da conta A', async () => {
    const r = await A.post<{ user?: { id: string; email: string }; error?: string }>('/api/auth/register', { name: 'Regressão A', email: emailA, password });
    assert(r.status === 201 && r.data.user?.id, `status ${r.status}: ${r.data.error ?? r.text.slice(0, 120)}`);
    assert(A.cookie.includes('eidra_session='), 'cookie de sessão não definido');
    return `HTTP 201, conta ${r.data.user.id.slice(0, 8)}…`;
  });

  await check('logout encerra a sessão no servidor', async () => {
    const out = await A.post('/api/auth/logout');
    assert(out.status === 200, `logout status ${out.status}`);
    const after = await A.get('/api/conversations');
    assert(after.status === 401, `esperava 401 após logout, veio ${after.status}`);
    return 'logout 200 e rota protegida voltou a responder 401';
  });

  await check('login da conta A', async () => {
    const r = await A.post<{ user?: { id: string } ; error?: string }>('/api/auth/login', { email: emailA, password });
    assert(r.status === 200 && r.data.user?.id, `status ${r.status}: ${r.data.error ?? ''}`);
    return 'HTTP 200 com cookie de sessão restaurado';
  });

  await check('cadastro duplicado é recusado', async () => {
    const dup = new ApiClient();
    const r = await dup.post('/api/auth/register', { name: 'Duplicada', email: emailA, password });
    assert(r.status === 409, `esperava 409, veio ${r.status}`);
    return 'HTTP 409 para e-mail já cadastrado';
  });

  await check('cadastro da conta B', async () => {
    const r = await B.post<{ user?: { id: string }; error?: string }>('/api/auth/register', { name: 'Regressão B', email: emailB, password });
    assert(r.status === 201 && r.data.user?.id, `status ${r.status}: ${r.data.error ?? ''}`);
    return 'HTTP 201';
  });

  // ---------- Painel Multi-Provider ----------
  section('Painel Multi-Provider');
  await check('painel lista os 4 provedores e não vaza chaves completas', async () => {
    const r = await A.get<{
      providers?: { id: string; configured: boolean; keyHint: string | null; freeOnly: boolean; models: unknown[] }[];
      policy?: { freeOnly: boolean; autoPaidModels: boolean; fallbackToPaid: boolean };
    }>('/api/providers');
    assert(r.status === 200, `status ${r.status}`);
    const ids = (r.data.providers ?? []).map((p) => p.id);
    assert(ids.join(',') === 'local,groq,gemini,openrouter', `ids: ${ids.join(',')}`);
    assert(r.data.policy?.freeOnly === true && r.data.policy?.autoPaidModels === false && r.data.policy?.fallbackToPaid === false, 'política de gratuidade incorreta');
    const envByProvider: Record<string, string | undefined> = {
      local: undefined,
      groq: process.env.GROQ_API_KEY,
      gemini: process.env.GEMINI_API_KEY,
      openrouter: process.env.OPENROUTER_API_KEY,
    };
    const envKeys = Object.values(envByProvider).filter((k): k is string => Boolean(k));
    for (const p of r.data.providers ?? []) {
      // keyHint só pode ser nulo, '••••' ou '••••' + os 4 últimos caracteres da chave.
      const key = envByProvider[p.id];
      if (p.keyHint !== null) {
        assert(/^••••.{0,4}$/.test(p.keyHint), `formato de keyHint inesperado em ${p.id}`);
        if (key && key.length > 4) assert(p.keyHint === `••••${key.slice(-4)}`, `keyHint não corresponde aos 4 últimos de ${p.id}`);
      } else {
        assert(!key, `keyHint nulo com chave configurada em ${p.id}`);
      }
      for (const k of envKeys) assert(!r.text.includes(k), `chave completa encontrada na resposta do painel (${p.id})`);
    }
    return `4 provedores, política somente gratuita, keyHint curto, nenhuma chave completa na resposta`;
  });

  await check('teste de conexão do provedor Local', async () => {
    const r = await A.post<{ result?: { ok: boolean; model: string; latencyMs: number | null }; panel?: unknown }>('/api/providers/local/test', {});
    assert(r.status === 200 && r.data.result?.ok === true, `status ${r.status}, resultado ${JSON.stringify(r.data.result)}`);
    return `ok em ${r.data.result.latencyMs ?? 0} ms (${r.data.result.model})`;
  });

  await check('teste de conexão real do provedor Groq', async () => {
    const r = await A.post<{ result?: { ok: boolean; model: string; latencyMs: number | null; error?: string }; panel?: unknown }>('/api/providers/groq/test', {});
    assert(r.status === 200, `status ${r.status}`);
    assert(r.data.result?.ok === true, `Groq falhou: ${r.data.result?.error ?? JSON.stringify(r.data.result)}`);
    return `ok em ${r.data.result.latencyMs ?? 0} ms (${r.data.result.model})`;
  });

  await check('teste de provedor desconhecido retorna 404', async () => {
    const r = await A.post('/api/providers/inexistente/test', {});
    assert(r.status === 404, `status ${r.status}`);
    return 'HTTP 404';
  });

  await check('configuração recusa modelo fora do catálogo gratuito', async () => {
    const r = await setProfile(A, 'groq', 'openai/gpt-4.1-mini');
    assert(r.status === 422, `esperava 422, veio ${r.status}: ${r.text.slice(0, 120)}`);
    return 'HTTP 422 para modelo pago/inexistente no catálogo gratuito';
  });

  // ---------- Chat local, histórico, módulos e memória (conta A) ----------
  section('Chat local, histórico, memória e nove módulos');
  let localProfileOk = false;
  await check('seleciona o modo Local nas configurações', async () => {
    const r = await setProfile(A, 'eidra-local');
    assert(r.status === 200, `status ${r.status}: ${r.text.slice(0, 120)}`);
    localProfileOk = true;
    return 'PATCH /api/settings 200';
  });

  await check('chat local responde com EIDRA Local', async () => {
    assert(localProfileOk, 'perfil local não foi salvo');
    const r = await chat(A, { module: 'core', content: 'Olá, EIDRA' });
    assert(r.status === 200 && r.done, `status ${r.status} ${r.errorText ?? r.errorEvent ?? ''}`);
    assert(r.done.profile === 'eidra-local' && r.done.model === 'eidra-local-1', `perfil/modelo: ${r.done.profile}/${r.done.model}`);
    assert(r.done.content.trim().length > 0, 'resposta vazia');
    state.convA = r.done.conversationId;
    return `conversa ${r.done.conversationId.slice(0, 8)}…, ${r.done.content.length} caracteres`;
  });

  await check('histórico preserva a conversa e continua nela', async () => {
    assert(state.convA, 'conversa A ausente');
    const r = await chat(A, { module: 'core', content: 'Explique em uma frase o que é foco.', conversationId: state.convA });
    assert(r.status === 200 && r.done, `status ${r.status}`);
    assert(r.done.conversationId === state.convA, 'conversa mudou');
    assert(r.done.content.trim().length > 0, 'resposta vazia');
    state.msgA = r.done.messageId;
    const list = await A.get<{ conversations?: { id: string; message_count: number; preview: string | null }[] }>('/api/conversations');
    assert(list.status === 200, `lista status ${list.status}`);
    state.conversationsA = list.data.conversations ?? [];
    const found = state.conversationsA.find((c) => c.id === state.convA);
    assert(found, 'conversa A não aparece no histórico');
    assert(found.message_count >= 4, `message_count=${found.message_count}`);
    const page = await A.request(`/app/chat/${state.convA}`);
    assert(page.status === 200, `página da conversa status ${page.status}`);
    const html = await page.text();
    assert(html.includes('Olá, EIDRA') || html.includes('Ol&#x27;&aacute;'), 'histórico não aparece na página da conversa');
    return `message_count=${found.message_count}, página /app/chat/[id] 200 com histórico renderizado`;
  });

  await check('nove módulos respondem pelo orquestrador com identidade', async () => {
    assert(localProfileOk, 'perfil local não foi salvo');
    const results: string[] = [];
    for (const module of MODULES) {
      const r = await chat(A, { module, content: 'oi' });
      assert(r.status === 200 && r.done, `módulo ${module}: status ${r.status} ${r.errorEvent ?? ''}`);
      assert(r.done.module === module, `módulo ${module} retornou ${r.done.module}`);
      assert(r.done.content.trim().length > 0, `módulo ${module} respondeu vazio`);
      results.push(`${module}:${r.done.profile}`);
    }
    return results.join(' ');
  });

  await check('memória contextual: /lembrar guarda e a conversa recupera', async () => {
    const save = await chat(A, { module: 'mnemo', content: '/lembrar prefiro respostas curtas com exemplos em TypeScript' });
    assert(save.status === 200 && save.done?.memorySaved === true, `status ${save.status}, memorySaved=${save.done?.memorySaved}`);
    const mem = await A.get<{ memories?: { content: string }[] }>('/api/memories');
    assert(mem.status === 200 && (mem.data.memories ?? []).some((m) => m.content.includes('respostas curtas')), 'memória não aparece em /api/memories');
    // A recuperação é contextual: a pergunta precisa ter relação com o conteúdo guardado.
    const recall = await chat(A, { module: 'mnemo', content: 'o que você lembra sobre respostas curtas e exemplos?' });
    // O modelo pode parafrasear a memória (por exemplo, "resposta breve"); exige o sentido e o tema guardados.
    const recalled = Boolean(recall.done && /(curt|breve)/i.test(recall.done.content) && /typescript/i.test(recall.done.content));
    assert(recalled, `resposta não recuperou a memória: ${recall.done?.content.slice(0, 160) ?? 'sem done'}`);
    // Uma pergunta sem relação não deve puxar a memória para o contexto.
    const unrelated = await chat(A, { module: 'mnemo', content: 'o que você lembra sobre astronomia?' });
    assert(unrelated.done && !unrelated.done.content.includes('respostas curtas'), 'memória irrelevante foi recuperada');
    return 'comando /lembrar, listagem, recuperação contextual e não-recuperação de memória irrelevante OK';
  });

  await check('feedback grava avaliação e corrige memória', async () => {
    assert(state.msgA, 'mensagem A ausente');
    const r = await A.post<{ ok?: boolean; feedback?: string; memorySaved?: boolean }>(`/api/messages/${state.msgA}/feedback`, { rating: 'down', correction: 'prefiro listas curtas e diretas', saveAsMemory: true });
    assert(r.status === 200 && r.data.ok === true && r.data.memorySaved === true, `status ${r.status}: ${r.text.slice(0, 160)}`);
    const mem = await A.get<{ memories?: { content: string; source: string }[] }>('/api/memories');
    assert((mem.data.memories ?? []).some((m) => m.source === 'feedback' && m.content.includes('listas curtas')), 'memória de feedback ausente');
    const bad = await A.post(`/api/messages/${state.msgA}x/feedback`, { rating: 'up' });
    assert(bad.status === 404, `mensagem inexistente esperava 404, veio ${bad.status}`);
    return 'feedback "down" salvo, correção virou memória, mensagem inexistente 404';
  });

  // ---------- Anexos ----------
  section('Anexos');
  await check('upload de texto e resumo local com anexo', async () => {
    const up = await uploadText(A, 'notas.txt', 'Bloco de notas: reunião de sexta às 10h. Pauta: orçamento e cronograma.');
    assert(up.status === 201 && up.data.file?.id, `upload status ${up.status}: ${up.data.error ?? ''}`);
    state.fileA = up.data.file.id;
    const r = await chat(A, { module: 'mnemo', content: 'Resuma o arquivo anexado', attachmentIds: [state.fileA] });
    assert(r.status === 200 && r.done && r.done.content.trim().length > 0, `chat com anexo status ${r.status} ${r.errorEvent ?? ''}`);
    const page = await A.request(`/app/chat/${r.done.conversationId}`);
    const html = await page.text();
    assert(html.includes('notas.txt'), 'anexo não aparece na conversa renderizada');
    return `arquivo ${state.fileA.slice(0, 8)}… enviado, resumo local respondeu ${r.done.content.length} caracteres e anexo ficou no histórico`;
  });

  await check('upload valida imagem pelo conteúdo real', async () => {
    const fake = await uploadBytes(A, 'falsa.png', new TextEncoder().encode('isto não é uma imagem'), 'image/png');
    assert(fake.status === 415, `esperava 415 para imagem inválida, veio ${fake.status}`);
    const ok = await uploadBytes(A, 'pixel.png', png1x1(), 'image/png');
    assert(ok.status === 201 && ok.data.file?.id, `upload PNG status ${ok.status}: ${ok.data.error ?? ''}`);
    state.imageA = ok.data.file.id;
    return 'arquivo falso 415; PNG 1x1 válido aceito (201)';
  });

  await check('imagem anexada e modo Local declara limite com honestidade', async () => {
    assert(state.imageA, 'imagem A ausente');
    const r = await chat(A, { module: 'sight', content: 'Descreva a imagem anexada.', attachmentIds: [state.imageA] });
    assert(r.status === 200 && r.done, `status ${r.status}`);
    assert(/Local|imagem/i.test(r.done.content), 'resposta local sobre imagem inesperada');
    assert(/não interpreta imagens|nao interpreta imagens/i.test(r.done.content), `esperava declaração de limite, veio: ${r.done.content.slice(0, 120)}`);
    return 'EIDRA Local informou que não interpreta imagens (sem fingir visão)';
  });

  // ---------- Fios de Intenção, aprovação, execução e artefatos (conta A, local) ----------
  section('Fios de Intenção, aprovação, execução e artefatos');
  await check('cria Fio de Intenção com etapas e agentes', async () => {
    assert(localProfileOk, 'perfil local não foi salvo');
    const r = await A.post<{ id?: string; fallback?: boolean; profileName?: string; error?: string }>('/api/threads', {
      intention: 'Criar um guia rápido de produtividade para equipes pequenas com checklist',
    });
    assert(r.status === 201 && r.data.id, `status ${r.status}: ${r.data.error ?? r.text.slice(0, 160)}`);
    state.projectA = r.data.id;
    const get = await A.get<{ project?: { steps?: { id: string; idx: number; kind: string; requires_approval: number; status: string }[]; profile: string } }>(`/api/threads/${state.projectA}`);
    assert(get.status === 200 && get.data.project, `GET fio status ${get.status}`);
    const steps = get.data.project.steps ?? [];
    assert(steps.length >= 3, `etapas insuficientes: ${steps.length}`);
    state.firstStepA = { id: steps[0].id };
    return `fio ${state.projectA.slice(0, 8)}… com ${steps.length} etapas, motor ${get.data.project.profile}`;
  });

  await check('etapa fora de ordem é bloqueada pelo servidor', async () => {
    assert(state.projectA, 'fio A ausente');
    const get = await A.get<{ project?: { steps?: { id: string; idx: number }[] } }>(`/api/threads/${state.projectA}`);
    const second = get.data.project?.steps?.[1];
    assert(second, 'segunda etapa ausente');
    const r = await A.post(`/api/threads/${state.projectA}/steps/${second.id}`, { approved: true });
    assert(r.status === 409, `esperava 409, veio ${r.status}`);
    return 'HTTP 409: servidor exige concluir a etapa anterior';
  });

  await check('aprovação humana é exigida e execução gera artefatos', async () => {
    assert(state.projectA, 'fio A ausente');
    let project = (await A.get<{ project?: ProjectView }>(`/api/threads/${state.projectA}`)).data.project;
    assert(project, 'projeto não carregou');
    let approvalSeen = false;
    for (const step of [...(project.steps ?? [])]) {
      if (step.status === 'done' || step.status === 'rejected') continue;
      const first = await A.post<{ project?: ProjectView; error?: string }>(`/api/threads/${state.projectA}/steps/${step.id}`, {});
      if (first.status === 409) {
        assert(/aprovação/i.test(first.data.error ?? ''), `409 inesperado na etapa ${step.idx + 1}: ${first.data.error ?? ''}`);
        approvalSeen = true;
        const approved = await A.post<{ project?: ProjectView; error?: string; fallback?: boolean }>(`/api/threads/${state.projectA}/steps/${step.id}`, { approved: true });
        assert(approved.status === 200 && approved.data.project, `etapa ${step.idx + 1} aprovada falhou (${approved.status}): ${approved.data.error ?? ''}`);
        project = approved.data.project;
      } else {
        assert(first.status === 200 && first.data.project, `etapa ${step.idx + 1} falhou (${first.status}): ${first.data.error ?? ''}`);
        project = first.data.project;
      }
    }
    assert(approvalSeen, 'nenhuma etapa exigiu aprovação explícita');
    assert((project.steps ?? []).every((s) => s.status === 'done'), 'há etapas não concluídas');
    assert(project.status === 'completed', `status do fio: ${project.status}`);
    const artifacts = project.artifacts ?? [];
    assert(artifacts.length >= 1, 'nenhum artefato gerado');
    state.artifactA = artifacts[0].id;
    const file = await A.request(`/api/files/${state.artifactA}`);
    assert(file.status === 200, `download do artefato status ${file.status}`);
    const content = await file.text();
    assert(content.trim().length > 0, 'artefato vazio');
    return `aprovação exigida em pelo menos 1 etapa, ${project.steps?.length ?? 0} etapas concluídas, ${artifacts.length} artefato(s), ${content.length} caracteres no primeiro`;
  });

  // ---------- Isolamento entre contas ----------
  section('Isolamento entre contas');
  await check('conta B não acessa conversa, memória, arquivo, fio ou etapa da conta A', async () => {
    assert(state.convA && state.projectA && state.fileA && state.msgA, 'recursos da conta A ausentes');
    const results: string[] = [];
    const convDelete = await B.del(`/api/conversations/${state.convA}`);
    assert(convDelete.status === 404, `B apagou conversa de A? status ${convDelete.status}`);
    results.push('DELETE conversa 404');
    const chatOnA = await chat(B, { module: 'core', content: 'oi', conversationId: state.convA });
    assert(chatOnA.status === 404, `B entrou na conversa de A? status ${chatOnA.status}`);
    results.push('chat na conversa de A 404');
    const convListB = await B.get<{ conversations?: { id: string }[] }>('/api/conversations');
    assert(!(convListB.data.conversations ?? []).some((c) => c.id === state.convA), 'conversa de A listada para B');
    results.push('lista de conversas sem A');
    const memB = await B.get<{ memories?: { content: string }[] }>('/api/memories');
    assert(!(memB.data.memories ?? []).some((m) => m.content.includes('respostas curtas')), 'memória de A visível para B');
    results.push('memórias isoladas');
    const fileB = await B.request(`/api/files/${state.fileA}`);
    assert(fileB.status === 404, `B baixou arquivo de A? status ${fileB.status}`);
    results.push('arquivo de A 404');
    const filesB = await B.get<{ files?: { id: string }[] }>('/api/files');
    assert(!(filesB.data.files ?? []).some((f) => f.id === state.fileA), 'arquivo de A listado para B');
    results.push('lista de arquivos sem A');
    const projectB = await B.get(`/api/threads/${state.projectA}`);
    assert(projectB.status === 404, `B leu fio de A? status ${projectB.status}`);
    results.push('fio de A 404');
    const stepB = await B.post(`/api/threads/${state.projectA}/steps/${state.firstStepA?.id ?? 'x'}`, { approved: true });
    assert(stepB.status === 404, `B executou etapa de A? status ${stepB.status}`);
    results.push('etapa de A 404');
    const fbB = await B.post(`/api/messages/${state.msgA}/feedback`, { rating: 'up' });
    assert(fbB.status === 404, `B avaliou mensagem de A? status ${fbB.status}`);
    results.push('feedback em mensagem de A 404');
    return results.join('; ');
  });

  // ---------- Chat com cada provedor real (conta B) ----------
  section('Chat real por provedor (conta B)');
  await check('chat manual com Groq', async () => {
    const set = await setProfile(B, 'groq', 'openai/gpt-oss-20b');
    assert(set.status === 200, `settings status ${set.status}: ${set.text.slice(0, 120)}`);
    const r = await chat(B, { module: 'core', content: 'Responda apenas: ok' });
    assert(r.status === 200 && r.done, `status ${r.status} ${r.errorEvent ?? r.errorText ?? ''}`);
    assert(r.done.profile === 'groq', `perfil ${r.done.profile}`);
    assert(r.done.content.trim().length > 0, 'resposta vazia');
    return `${r.done.model} → "${r.done.content.trim().slice(0, 40)}" (${r.done.usage.inputTokens + r.done.usage.outputTokens} tokens)`;
  });

  await check('chat manual com Gemini', async () => {
    const set = await setProfile(B, 'gemini', 'gemini-3.5-flash-lite');
    assert(set.status === 200, `settings status ${set.status}: ${set.text.slice(0, 120)}`);
    const r = await chat(B, { module: 'core', content: 'Responda apenas: ok' });
    assert(r.status === 200 && r.done, `status ${r.status} ${r.errorEvent ?? r.errorText ?? ''}`);
    assert(r.done.profile === 'gemini', `perfil ${r.done.profile}`);
    assert(r.done.content.trim().length > 0, 'resposta vazia');
    return `${r.done.model} → "${r.done.content.trim().slice(0, 40)}" (${r.done.usage.inputTokens + r.done.usage.outputTokens} tokens)`;
  });

  await check('chat manual com OpenRouter (:free)', async () => {
    // O modelo padrão nvidia/nemotron-3-ultra-550b-a55b:free está degradado no provedor Nvidia
    // do OpenRouter (HTTP 400 "DEGRADED function cannot be invoked", verificado em 20/12/2026).
    // Para testar a integração manual com o OpenRouter, usa outro modelo :free verificado do catálogo.
    const set = await setProfile(B, 'openrouter', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free');
    assert(set.status === 200, `settings status ${set.status}: ${set.text.slice(0, 120)}`);
    const r = await chat(B, { module: 'core', content: 'Responda apenas: ok' });
    assert(r.status === 200 && r.done, `status ${r.status} ${r.errorEvent ?? r.errorText ?? ''}`);
    assert(r.done.profile === 'openrouter', `perfil ${r.done.profile}`);
    assert(r.done.content.trim().length > 0, 'resposta vazia');
    assert(r.done.model.endsWith(':free') || r.done.model.includes(':free'), `modelo não gratuito: ${r.done.model}`);
    return `${r.done.model} → "${r.done.content.trim().slice(0, 40)}" (${r.done.usage.inputTokens + r.done.usage.outputTokens} tokens)`;
  });

  await check('chat com anexo de texto em provedor real (Groq)', async () => {
    const set = await setProfile(B, 'groq', 'openai/gpt-oss-20b');
    assert(set.status === 200, `settings status ${set.status}`);
    const up = await uploadText(B, 'agenda.txt', 'Informação do projeto: o encontro acontece em 14 de março, na sala B.');
    assert(up.status === 201 && up.data.file?.id, `upload status ${up.status}`);
    const r = await chat(B, { module: 'mnemo', content: 'Em que data e sala acontece o encontro descrito no anexo? Responda apenas com data e sala.', attachmentIds: [up.data.file.id] });
    assert(r.status === 200 && r.done, `status ${r.status} ${r.errorEvent ?? ''}`);
    const answer = r.done.content.replace(/\s+/g, ' ').trim();
    assert(/14 de mar[çc]o/i.test(answer) && /sala B/i.test(answer), `resposta não usou o anexo: ${answer.slice(0, 120)}`);
    return `modelo leu o anexo e respondeu "${answer.slice(0, 60)}"`;
  });

  await check('chat com anexo de imagem em provedor com visão (Gemini)', async () => {
    const set = await setProfile(B, 'gemini', 'gemini-3.5-flash-lite');
    assert(set.status === 200, `settings status ${set.status}`);
    const up = await uploadBytes(B, 'pixel.png', png1x1(), 'image/png');
    assert(up.status === 201 && up.data.file?.id, `upload status ${up.status}`);
    const r = await chat(B, { module: 'core', content: 'Descreva a imagem anexada em uma frase curta.', attachmentIds: [up.data.file.id] });
    assert(r.status === 200 && r.done, `status ${r.status} ${r.errorEvent ?? ''}`);
    assert(r.done.content.trim().length > 0, 'resposta vazia');
    assert(r.done.profile === 'gemini' || r.done.fallback === true, `perfil ${r.done.profile}, fallback ${r.done.fallback}`);
    return `perfil ${r.done.profile}${r.done.fallback ? ' (com fallback)' : ''}, modelo ${r.done.model}`;
  });

  await check('chat automático escolhe provedor gratuito para tarefa de código', async () => {
    const set = await setProfile(B, 'auto');
    assert(set.status === 200, `settings status ${set.status}`);
    const r = await chat(B, { module: 'forge', content: 'Escreva uma função TypeScript que soma dois números e explique em uma frase.' });
    assert(r.status === 200 && r.done, `status ${r.status} ${r.errorEvent ?? ''}`);
    assert(r.done.profile !== 'eidra-local', `tarefa de código caiu no local sem necessidade: ${r.done.profile}`);
    assert(['groq', 'gemini', 'openrouter'].includes(r.done.profile), `perfil inesperado ${r.done.profile}`);
    assert(r.done.content.trim().length > 0, 'resposta vazia');
    return `roteado para ${r.done.profile} / ${r.done.model}${r.done.fallback ? ' (com fallback)' : ''}`;
  });

  // ---------- Fallback automático real (servidor com Groq inválida) ----------
  section('Fallback automático');
  const fallbackHolder: { proc: ChildProcess | null } = { proc: null };
  try {
    await check('chat automático faz fallback quando o primeiro provedor falha', async () => {
      const fallbackDb = path.join(process.cwd(), 'data', `eidra-regression-fallback-${stamp}.db`);
      const nextBin = path.join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next');
      const fallbackServer = spawn(process.execPath, [nextBin, 'start', '-p', '3101', '-H', '127.0.0.1'], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          DATABASE_PATH: fallbackDb,
          GROQ_API_KEY: 'chave-invalida-de-teste-regressao',
        },
        stdio: 'ignore',
      });
      fallbackHolder.proc = fallbackServer;
      const base = 'http://127.0.0.1:3101';
      await waitForServer(base);
      const C = new ApiClient(base);
      const reg = await C.post<{ user?: { id: string }; error?: string }>('/api/auth/register', {
        name: 'Regressão C',
        email: `reg-c-${stamp}@example.com`,
        password,
      });
      assert(reg.status === 201, `cadastro C status ${reg.status}: ${reg.data.error ?? ''}`);
      const r = await chat(C, { module: 'forge', content: 'Escreva uma função TypeScript que soma dois números.' });
      assert(r.status === 200 && r.done, `status ${r.status} ${r.errorEvent ?? r.errorText ?? ''}`);
      assert(r.done.fallback === true, `fallback não foi sinalizado (perfil ${r.done.profile}, modelo ${r.done.model})`);
      assert(r.done.profile !== 'groq' && r.done.profile !== 'eidra-local', `perfil final inesperado: ${r.done.profile}`);
      assert(r.done.content.trim().length > 0, 'resposta vazia após fallback');
      return `Groq (chave inválida) falhou; fallback automático respondeu com ${r.done.profile} / ${r.done.model}`;
    });
  } finally {
    const proc = fallbackHolder.proc;
    if (proc) proc.kill('SIGTERM');
  }

  // ---------- Páginas autenticadas e interface mobile ----------
  section('Páginas autenticadas e interface');
  await check('todas as páginas principais abrem autenticadas', async () => {
    const pages = ['/app', '/app/chat', '/app/models', '/app/memory', '/app/threads', '/app/files', '/app/conversations', '/app/agents', '/app/audit', `/app/threads/${state.projectA}`];
    for (const p of pages) {
      const res = await A.request(p);
      assert(res.status === 200, `${p} status ${res.status}`);
      const html = await res.text();
      assert(/name="viewport"[^>]*width=device-width/i.test(html), `${p} sem viewport mobile`);
      for (const key of [process.env.GROQ_API_KEY, process.env.GEMINI_API_KEY, process.env.OPENROUTER_API_KEY]) {
        if (key) assert(!html.includes(key), `${p} contém chave completa`);
      }
    }
    return `${pages.length} páginas 200, viewport mobile presente e nenhuma chave completa no HTML`;
  });

  await check('página de Modelos mostra o painel e os testes sem chaves completas', async () => {
    const res = await A.request('/app/models');
    assert(res.status === 200, `status ${res.status}`);
    const html = await res.text();
    assert(html.includes('Painel de provedores'), 'painel de provedores ausente na página de Modelos');
    assert(html.includes('Testar conexão'), 'botão de teste ausente');
    for (const key of [process.env.GROQ_API_KEY, process.env.GEMINI_API_KEY, process.env.OPENROUTER_API_KEY]) {
      if (key) assert(!html.includes(key), 'chave completa encontrada no HTML de Modelos');
    }
    return 'Painel, botões de teste e política de gratuidade renderizados no HTML do servidor';
  });

  // ---------- Relatório ----------
  const passed = checks.filter((c) => c.ok).length;
  const failed = checks.length - passed;
  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE_URL,
    durationMs: Date.now() - started,
    summary: { total: checks.length, passed, failed },
    checks,
    notes: [
      'Verificação de interface mobile é automática (viewport + CSS com @media + páginas autenticadas 200); não houve inspeção visual em dispositivo.',
      'O teste de fallback usa uma segunda instância do servidor com GROQ_API_KEY inválida para forçar a falha do primeiro provedor.',
    ],
  };
  fs.mkdirSync(path.join(process.cwd(), 'reports'), { recursive: true });
  fs.writeFileSync(path.join(process.cwd(), 'reports', 'integration-regression.json'), JSON.stringify(report, null, 2));
  console.log(`\nResumo: ${passed}/${checks.length} verificações passaram, ${failed} falharam em ${Math.round((Date.now() - started) / 1000)} s.`);
  console.log('Relatório: reports/integration-regression.json');
  if (failed > 0) {
    console.log('Falhas:');
    for (const c of checks.filter((x) => !x.ok)) console.log(`- ${c.name}: ${c.detail}`);
    process.exitCode = 1;
  }
}

interface ProjectView {
  id: string;
  name: string;
  status: string;
  profile: string | null;
  steps?: { id: string; idx: number; status: string; kind: string; requires_approval: number }[];
  artifacts?: { id: string; name: string; kind: string; mime: string }[];
}

main().catch((error) => {
  console.error('Erro fatal na regressão:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
