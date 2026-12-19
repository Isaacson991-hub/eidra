import { randomUUID } from 'node:crypto';
import { getDb } from './db';
import { todayKey } from './http';

export interface SettingsRow {
  user_id: string;
  default_profile: string;
  default_model: string;
  temperature: number;
  response_style: string;
  memory_enabled: number;
  daily_token_limit: number;
  created_at: number;
  updated_at: number;
}

export function getSettings(userId: string): SettingsRow {
  const db = getDb();
  const row = db.prepare('SELECT * FROM settings WHERE user_id = ?').get(userId) as SettingsRow | undefined;
  if (row) return row;
  const now = Date.now();
  db.prepare(
    `INSERT INTO settings (user_id, default_profile, default_model, temperature, response_style, memory_enabled, daily_token_limit, created_at, updated_at)
     VALUES (?, 'auto', '', 0.7, 'balanced', 1, 200000, ?, ?)`,
  ).run(userId, now, now);
  return db.prepare('SELECT * FROM settings WHERE user_id = ?').get(userId) as SettingsRow;
}

export function addUsage(
  userId: string,
  profile: string,
  model: string,
  tokensIn: number,
  tokensOut: number,
): void {
  if (!tokensIn && !tokensOut) return;
  getDb()
    .prepare(
      `INSERT INTO usage (user_id, day, profile, model, tokens_in, tokens_out, requests)
       VALUES (?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT(user_id, day, profile, model)
       DO UPDATE SET tokens_in = tokens_in + excluded.tokens_in,
                     tokens_out = tokens_out + excluded.tokens_out,
                     requests = requests + 1`,
    )
    .run(userId, todayKey(), profile, model, Math.max(0, tokensIn), Math.max(0, tokensOut));
}

export function getTodayTokens(userId: string): number {
  const row = getDb()
    .prepare('SELECT COALESCE(SUM(tokens_in + tokens_out), 0) AS total FROM usage WHERE user_id = ? AND day = ?')
    .get(userId, todayKey()) as { total: number };
  return row.total;
}

export function addAudit(userId: string, action: string, detail: string): void {
  getDb()
    .prepare('INSERT INTO audit_logs (id, user_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(randomUUID(), userId, action, detail.slice(0, 500), Date.now());
}

export function addRun(input: {
  userId: string;
  projectId?: string | null;
  agent: string;
  module?: string | null;
  title: string;
  status?: string;
  input?: string;
  output?: string;
  profile?: string | null;
  model?: string | null;
  tokensIn?: number;
  tokensOut?: number;
  durationMs?: number;
}): string {
  const id = randomUUID();
  const now = Date.now();
  getDb()
    .prepare(
      `INSERT INTO runs (id, user_id, project_id, agent, module, title, status, input, output, profile, model, tokens_in, tokens_out, duration_ms, created_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      input.userId,
      input.projectId ?? null,
      input.agent,
      input.module ?? null,
      input.title.slice(0, 160),
      input.status ?? 'done',
      (input.input ?? '').slice(0, 2000),
      (input.output ?? '').slice(0, 4000),
      input.profile ?? null,
      input.model ?? null,
      input.tokensIn ?? 0,
      input.tokensOut ?? 0,
      input.durationMs ?? 0,
      now,
      input.status === 'running' ? null : now,
    );
  return id;
}

export function cleanTitle(text: string, max = 56): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (!flat) return 'Nova conversa';
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

// ---------- Memória contextual ----------

const STOP_WORDS = new Set([
  'para','com','uma','umas','uns','dos','das','que','como','qual','quais','onde','quando','porque','sobre','entre','meu','minha','meus','minhas','seu','sua','seus','suas','voce','você','vocês','voces','isso','isto','aquilo','este','esta','esse','essa','mais','menos','muito','muita','pouco','pode','poderia','fazer','faz','feito','ser','sou','somos','sao','são','foi','era','ter','tem','temos','tenho','aqui','ali','entao','então','tambem','também','mas','por','pelo','pela','nos','nas','numa','num','um','do','da','de','em','no','na','ao','à','a','o','e','ou','se','ja','já','nao','não','sim','eu','tu','ele','ela','eles','elas','me','te','lhe','the','and','for','with','that','this','what','how','memory','memoria','memória','lembra','lembrar','lembre','sobre','mim','meu','minhas']);

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ');
}

export function tokenize(text: string): string[] {
  return normalize(text)
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

export interface MemoryRow {
  id: string;
  user_id: string;
  content: string;
  kind: string;
  source: string;
  pinned: number;
  active: number;
  created_at: number;
  updated_at: number;
}

export interface RetrievedMemory {
  id: string;
  content: string;
  kind: string;
  pinned: boolean;
  score: number;
}

/** Recupera apenas memórias ativas e relevantes para a consulta atual. */
export function retrieveMemories(userId: string, query: string, limit = 5): { used: RetrievedMemory[]; memoryEnabled: boolean } {
  const settings = getSettings(userId);
  if (!settings.memory_enabled) return { used: [], memoryEnabled: false };
  const rows = getDb()
    .prepare('SELECT * FROM memories WHERE user_id = ? AND active = 1 ORDER BY pinned DESC, updated_at DESC LIMIT 200')
    .all(userId) as MemoryRow[];
  if (rows.length === 0) return { used: [], memoryEnabled: true };

  const queryTokens = new Set(tokenize(query));
  const scored = rows.map((row) => {
    const rowTokens = new Set(tokenize(row.content));
    let overlap = 0;
    for (const token of queryTokens) {
      if (rowTokens.has(token)) overlap += 1;
    }
    const normalizedQuery = normalize(query);
    const normalizedContent = normalize(row.content);
    if (normalizedQuery.length > 8 && normalizedContent.includes(normalizedQuery)) overlap += 3;
    const recencyDays = (Date.now() - row.updated_at) / 86_400_000;
    const recency = 1 / (1 + recencyDays / 30);
    const score = overlap * 2 + (row.pinned ? 1.5 : 0) + recency * 0.25;
    return {
      id: row.id,
      content: row.content,
      kind: row.kind,
      pinned: Boolean(row.pinned),
      score,
      relevant: overlap > 0,
    };
  });

  const used = scored
    .filter((m) => m.relevant || m.pinned)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ relevant: _relevant, ...rest }) => rest);

  return { used, memoryEnabled: true };
}
