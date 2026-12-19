import { getSessionUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { addAudit } from '@/lib/store';
import { assertSameOrigin, fail, ok } from '@/lib/http';
import { getProjectBundle } from '@/lib/projects';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  const { id } = await params;
  const project = getProjectBundle(user.id, id);
  if (!project) return fail('Fio de Intenção não encontrado.', 404);
  return ok({ project });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const originError = assertSameOrigin(req);
  if (originError) return originError;
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  const { id } = await params;
  const db = getDb();
  const row = db.prepare('SELECT id, name FROM projects WHERE id = ? AND user_id = ?').get(id, user.id) as { id: string; name: string } | undefined;
  if (!row) return fail('Fio de Intenção não encontrado.', 404);
  db.prepare('DELETE FROM projects WHERE id = ? AND user_id = ?').run(id, user.id);
  addAudit(user.id, 'thread.delete', `Fio apagado: ${row.name}`);
  return ok({ ok: true });
}
