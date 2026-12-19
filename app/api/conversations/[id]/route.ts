import { getSessionUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { addAudit } from '@/lib/store';
import { assertSameOrigin, fail, ok } from '@/lib/http';

export const runtime = 'nodejs';

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const originError = assertSameOrigin(req);
  if (originError) return originError;
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  const { id } = await params;
  const db = getDb();
  const row = db.prepare('SELECT id, title FROM conversations WHERE id = ? AND user_id = ?').get(id, user.id) as { id: string; title: string } | undefined;
  if (!row) return fail('Conversa não encontrada.', 404);
  db.prepare('DELETE FROM conversations WHERE id = ? AND user_id = ?').run(id, user.id);
  addAudit(user.id, 'conversation.delete', `Conversa apagada: ${row.title}`);
  return ok({ ok: true });
}
