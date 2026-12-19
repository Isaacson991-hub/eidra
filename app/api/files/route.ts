import { randomUUID } from 'node:crypto';
import { getSessionUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { addAudit } from '@/lib/store';
import { assertSameOrigin, fail, ok, rateLimit } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BYTES = 4 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const TEXT_EXT = /\.(txt|csv|tsv|md|markdown|json|log|xml|ya?ml|js|mjs|ts|tsx|jsx|py|css|html?|sql|sh)$/i;

function safeName(name: string): string {
  return name.replace(/[\\/]/g, '_').replace(/[\u0000-\u001f<>"]/g, '').trim().slice(0, 120) || 'arquivo';
}

/** Detecta o tipo real da imagem pelos primeiros bytes, sem confiar no nome ou MIME enviado. */
function detectImageMime(buffer: Buffer): string | null {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 6) {
    const head = buffer.subarray(0, 6).toString('latin1');
    if (head === 'GIF87a' || head === 'GIF89a') return 'image/gif';
  }
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

export async function GET() {
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  const files = getDb()
    .prepare(
      `SELECT a.id, a.name, a.kind, a.mime, a.size, a.project_id, a.conversation_id, a.created_at, p.name AS project_name
       FROM artifacts a LEFT JOIN projects p ON p.id = a.project_id
       WHERE a.user_id = ? ORDER BY a.created_at DESC LIMIT 200`,
    )
    .all(user.id);
  return ok({ files });
}

export async function POST(req: Request) {
  const originError = assertSameOrigin(req);
  if (originError) return originError;
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  if (!rateLimit(`files:${user.id}`, 20, 60_000)) return fail('Muitos envios em pouco tempo. Aguarde um instante.', 429);

  const declaredLength = Number(req.headers.get('content-length') ?? '0');
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BYTES + 512 * 1024) {
    return fail('Arquivo grande demais. O limite é 4 MB.', 413);
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail('Envio inválido. Use o campo "file".', 400);
  }
  const raw = form.get('file');
  if (!raw || typeof raw === 'string') return fail('Selecione um arquivo para enviar.', 400);
  const file = raw as File;
  if (file.size === 0) return fail('O arquivo está vazio.', 400);
  if (file.size > MAX_BYTES) return fail('Arquivo grande demais. O limite é 4 MB.', 413);

  const originalName = safeName(file.name || 'arquivo');
  const mime = (file.type || '').toLowerCase();
  const isImage = IMAGE_TYPES.has(mime) || /\.(png|jpe?g|webp|gif)$/i.test(originalName);
  const isText = mime.startsWith('text/') || ['application/json', 'application/xml', 'application/javascript', 'application/x-yaml'].includes(mime) || TEXT_EXT.test(originalName);

  if (isImage) {
    const buffer = Buffer.from(await file.arrayBuffer());
    const detected = detectImageMime(buffer);
    if (!detected) return fail('O arquivo não é uma imagem PNG, JPEG, WebP ou GIF válida.', 415);
    const id = randomUUID();
    const now = Date.now();
    getDb()
      .prepare('INSERT INTO artifacts (id, user_id, name, kind, mime, size, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, user.id, originalName, 'image', detected, buffer.length, buffer.toString('base64'), now);
    addAudit(user.id, 'file.upload', `Imagem enviada: ${originalName}`);
    return ok({ file: { id, name: originalName, kind: 'image', mime: detected, size: buffer.length, created_at: now } }, 201);
  }

  if (!isText) {
    return fail('Tipo não suportado nesta instalação. Envie imagens (PNG, JPEG, WebP, GIF), CSV, JSON, TXT, MD ou código-fonte em texto.', 415);
  }
  const content = await file.text();
  if (content.length > 600_000) return fail('Texto grande demais. O limite é 600.000 caracteres.', 413);
  const id = randomUUID();
  const now = Date.now();
  const size = Buffer.byteLength(content);
  getDb()
    .prepare('INSERT INTO artifacts (id, user_id, name, kind, mime, size, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, user.id, originalName, 'upload', mime || 'text/plain', size, content, now);
  addAudit(user.id, 'file.upload', `Arquivo enviado: ${originalName}`);
  return ok({ file: { id, name: originalName, kind: 'upload', mime: mime || 'text/plain', size, created_at: now } }, 201);
}
