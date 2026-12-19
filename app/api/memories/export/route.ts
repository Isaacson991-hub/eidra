import { getSessionUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { fail } from '@/lib/http';
import type { MemoryRow } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  const memories = getDb()
    .prepare('SELECT id, content, kind, source, pinned, active, created_at, updated_at FROM memories WHERE user_id = ? ORDER BY created_at ASC')
    .all(user.id) as Omit<MemoryRow, 'user_id'>[];
  const payload = {
    exportedAt: new Date().toISOString(),
    account: { name: user.name, email: user.email },
    memories: memories.map((m) => ({
      id: m.id,
      content: m.content,
      kind: m.kind,
      source: m.source,
      pinned: Boolean(m.pinned),
      active: Boolean(m.active),
      createdAt: new Date(m.created_at).toISOString(),
    })),
  };
  return new Response(JSON.stringify(payload, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="eidra-memorias.json"',
      'Cache-Control': 'no-store',
    },
  });
}
