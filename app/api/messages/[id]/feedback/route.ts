import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getSessionUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { addAudit } from '@/lib/store';
import { assertSameOrigin, fail, ok, parseBody, rateLimit } from '@/lib/http';

export const runtime = 'nodejs';

const schema = z.object({
  rating: z.enum(['up', 'down']),
  correction: z.string().trim().max(1200, 'Correção muito longa.').optional().default(''),
  saveAsMemory: z.boolean().optional().default(false),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const originError = assertSameOrigin(req);
  if (originError) return originError;
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  if (!rateLimit(`feedback:${user.id}`, 40, 60_000)) return fail('Muitas ações em pouco tempo. Aguarde um instante.', 429);

  const { id } = await params;
  const parsed = await parseBody(req, schema);
  if ('response' in parsed) return parsed.response;
  const { rating, correction, saveAsMemory } = parsed.data;

  const db = getDb();
  const message = db
    .prepare(
      `SELECT m.id, m.role, m.conversation_id FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE m.id = ? AND c.user_id = ?`,
    )
    .get(id, user.id) as { id: string; role: string; conversation_id: string } | undefined;
  if (!message) return fail('Mensagem não encontrada.', 404);
  if (message.role !== 'assistant') return fail('Só é possível avaliar respostas da EIDRA.', 400);

  db.prepare('UPDATE messages SET feedback = ?, correction = ? WHERE id = ?').run(rating, correction || null, id);

  let memorySaved = false;
  if (saveAsMemory && correction.length >= 3) {
    const activeCount = (db.prepare('SELECT COUNT(*) AS total FROM memories WHERE user_id = ? AND active = 1').get(user.id) as { total: number }).total;
    if (activeCount < 200) {
      db.prepare(
        `INSERT INTO memories (id, user_id, content, kind, source, pinned, active, created_at, updated_at)
         VALUES (?, ?, ?, 'preference', 'feedback', 0, 1, ?, ?)`,
      ).run(randomUUID(), user.id, `Preferência corrigida pelo usuário: ${correction}`, Date.now(), Date.now());
      memorySaved = true;
    }
  }

  addAudit(user.id, 'message.feedback', `${rating === 'up' ? 'Resposta útil' : 'Resposta corrigida'}${memorySaved ? ' · correção guardada como memória' : ''}`);
  return ok({ ok: true, feedback: rating, memorySaved });
}
