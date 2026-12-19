import { destroySessionCookie, getSessionUser } from '@/lib/auth';
import { addAudit } from '@/lib/store';
import { assertSameOrigin, ok } from '@/lib/http';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  const originError = assertSameOrigin(req);
  if (originError) return originError;
  const user = await getSessionUser();
  await destroySessionCookie();
  if (user) addAudit(user.id, 'auth.logout', 'Sessão encerrada');
  return ok({ ok: true });
}
