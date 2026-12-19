import { z } from 'zod';
import { createSessionCookie, verifyPassword } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { addAudit } from '@/lib/store';
import { assertSameOrigin, fail, ok, parseBody, rateLimit } from '@/lib/http';

export const runtime = 'nodejs';

const schema = z.object({
  email: z.string().trim().toLowerCase().max(140).email('E-mail inválido.'),
  password: z.string().min(1, 'Informe sua senha.').max(200),
});

export async function POST(req: Request) {
  const originError = assertSameOrigin(req);
  if (originError) return originError;

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
  if (!rateLimit(`login:${ip}`, 12, 5 * 60 * 1000)) return fail('Muitas tentativas de login. Aguarde alguns minutos.', 429);

  const parsed = await parseBody(req, schema);
  if ('response' in parsed) return parsed.response;
  const { email, password } = parsed.data;

  const db = getDb();
  const user = db.prepare('SELECT id, name, email, password_hash FROM users WHERE email = ?').get(email) as
    | { id: string; name: string; email: string; password_hash: string }
    | undefined;

  if (!user || !verifyPassword(password, user.password_hash)) {
    return fail('E-mail ou senha incorretos.', 401);
  }

  await createSessionCookie(user.id);
  addAudit(user.id, 'auth.login', 'Login realizado');
  return ok({ user: { id: user.id, name: user.name, email: user.email } });
}
