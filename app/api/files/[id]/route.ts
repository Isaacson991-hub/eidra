import { getSessionUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { addAudit } from '@/lib/store';
import { assertSameOrigin, fail, ok } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface ArtifactRow {
  id: string;
  name: string;
  kind: string;
  mime: string;
  content: string;
}

const INLINE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  const { id } = await params;
  const row = getDb().prepare('SELECT id, name, kind, mime, content FROM artifacts WHERE id = ? AND user_id = ?').get(id, user.id) as ArtifactRow | undefined;
  if (!row) return fail('Arquivo não encontrado.', 404);

  const url = new URL(req.url);
  const download = url.searchParams.get('download') === '1';
  const isImage = row.kind === 'image' && INLINE_IMAGE_TYPES.has(row.mime);

  if (download) {
    const bytes = isImage ? Buffer.from(row.content, 'base64') : Buffer.from(row.content, 'utf-8');
    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(row.name)}"; filename*=UTF-8''${encodeURIComponent(row.name)}`,
        'Content-Length': String(bytes.length),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  if (isImage) {
    const bytes = Buffer.from(row.content, 'base64');
    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Type': row.mime,
        'Content-Length': String(bytes.length),
        'Cache-Control': 'private, max-age=60',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  // Código, HTML e documentos são servidos como texto puro para não executar nada na origem do app.
  return new Response(row.content, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const originError = assertSameOrigin(req);
  if (originError) return originError;
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  const { id } = await params;
  const db = getDb();
  const row = db.prepare('SELECT id, name FROM artifacts WHERE id = ? AND user_id = ?').get(id, user.id) as { id: string; name: string } | undefined;
  if (!row) return fail('Arquivo não encontrado.', 404);
  db.prepare('DELETE FROM artifacts WHERE id = ? AND user_id = ?').run(id, user.id);
  addAudit(user.id, 'file.delete', `Arquivo apagado: ${row.name}`);
  return ok({ ok: true });
}
