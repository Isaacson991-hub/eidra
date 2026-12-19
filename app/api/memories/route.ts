import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getSessionUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { addAudit, getSettings, type MemoryRow } from '@/lib/store';
import { assertSameOrigin, fail, ok, parseBody, rateLimit } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const createSchema = z.object({
  content: z.string().trim().min(3, 'A memória precisa de pelo menos 3 caracteres.').max(500, 'Memória muito longa (máximo 500 caracteres).'),
  kind: z.enum(['preference', 'project', 'fact']).optional().default('preference'),
  pinned: z.boolean().optional().default(false),
});

export async function GET() {
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  const memories = getDb()
    .prepare('SELECT * FROM memories WHERE user_id = ? ORDER BY active DESC, pinned DESC, updated_at DESC')
    .all(user.id) as MemoryRow[];
  const settings = getSettings(user.id);
  return ok({ memories, memoryEnabled: Boolean(settings.memory_enabled) });
}

export async function POST(req: Request) {
  const originError = assertSameOrigin(req);
  if (originError) return originError;
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  if (!rateLimit(`memories:${user.id}`, 30, 60_000)) return fail('Muitas alterações em pouco tempo. Aguarde um instante.', 429);

  const parsed = await parseBody(req, createSchema);
  if ('response' in parsed) return parsed.response;
  const db = getDb();
  const activeCount = (db.prepare('SELECT COUNT(*) AS total FROM memories WHERE user_id = ? AND active = 1').get(user.id) as { total: number }).total;
  if (activeCount >= 200) return fail('Limite de 200 memórias ativas atingido. Apague ou desative algum item.', 409);

  const id = randomUUID();
  const now = Date.now();
  db.prepare(
    `INSERT INTO memories (id, user_id, content, kind, source, pinned, active, created_at, updated_at) VALUES (?, ?, ?, ?, 'manual', ?, 1, ?, ?)`,
  ).run(id, user.id, parsed.data.content, parsed.data.kind, parsed.data.pinned ? 1 : 0, now, now);
  addAudit(user.id, 'memory.create', `Memória adicionada (${parsed.data.kind}): ${parsed.data.content.slice(0, 80)}`);
  const memory = db.prepare('SELECT * FROM memories WHERE id = ?').get(id) as MemoryRow;
  return ok({ memory }, 201);
}
