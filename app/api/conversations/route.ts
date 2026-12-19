import { getSessionUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { fail, ok } from '@/lib/http';
import { getModule } from '@/lib/catalog';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  const rows = getDb()
    .prepare(
      `SELECT c.id, c.title, c.module, c.updated_at, c.created_at,
        (SELECT content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS preview,
        (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
       FROM conversations c WHERE c.user_id = ? ORDER BY c.updated_at DESC LIMIT 80`,
    )
    .all(user.id) as { id: string; title: string; module: string; updated_at: number; created_at: number; preview: string | null; message_count: number }[];
  return ok({
    conversations: rows.map((r) => ({
      ...r,
      moduleName: getModule(r.module).name,
      preview: (r.preview ?? '').replace(/[#*_>`\-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 140),
    })),
  });
}
