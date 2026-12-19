import { z } from 'zod';
import { getSessionUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { addAudit, type MemoryRow } from '@/lib/store';
import { assertSameOrigin, fail, ok, parseBody } from '@/lib/http';

export const runtime = 'nodejs';

const patchSchema = z.object({
  content: z.string().trim().min(3, 'A memória precisa de pelo menos 3 caracteres.').max(500, 'Memória muito longa.').optional(),
  active: z.boolean().optional(),
  pinned: z.boolean().optional(),
});

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const originError = assertSameOrigin(req);
  if (originError) return originError;
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  const { id } = await params;
  const parsed = await parseBody(req, patchSchema);
  if ('response' in parsed) return parsed.response;

  const db = getDb();
  const existing = db.prepare('SELECT * FROM memories WHERE id = ? AND user_id = ?').get(id, user.id) as MemoryRow | undefined;
  if (!existing) return fail('Memória não encontrada.', 404);

  const next = {
    content: parsed.data.content ?? existing.content,
    active: parsed.data.active === undefined ? existing.active : parsed.data.active ? 1 : 0,
    pinned: parsed.data.pinned === undefined ? existing.pinned : parsed.data.pinned ? 1 : 0,
  };
  if (next.active === 1 && !existing.active) {
    const activeCount = (db.prepare('SELECT COUNT(*) AS total FROM memories WHERE user_id = ? AND active = 1').get(user.id) as { total: number }).total;
    if (activeCount >= 200) return fail('Limite de 200 memórias ativas atingido. Apague ou desative algum item.', 409);
  }
  db.prepare('UPDATE memories SET content = ?, active = ?, pinned = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
    next.content,
    next.active,
    next.pinned,
    Date.now(),
    id,
    user.id,
  );
  addAudit(user.id, 'memory.update', `Memória atualizada: ${next.content.slice(0, 60)}`);
  return ok({ memory: db.prepare('SELECT * FROM memories WHERE id = ?').get(id) as MemoryRow });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const originError = assertSameOrigin(req);
  if (originError) return originError;
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  const { id } = await params;
  const db = getDb();
  const existing = db.prepare('SELECT id, content FROM memories WHERE id = ? AND user_id = ?').get(id, user.id) as { id: string; content: string } | undefined;
  if (!existing) return fail('Memória não encontrada.', 404);
  db.prepare('DELETE FROM memories WHERE id = ? AND user_id = ?').run(id, user.id);
  addAudit(user.id, 'memory.delete', `Memória apagada: ${existing.content.slice(0, 60)}`);
  return ok({ ok: true });
}
