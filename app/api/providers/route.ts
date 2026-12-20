import { getSessionUser } from '@/lib/auth';
import { fail, ok } from '@/lib/http';
import { getPanelView, refreshLocalRuntime } from '@/lib/intelligence';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Painel de provedores: dados sanitizados, sem chaves completas. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  // Atualiza estado do runtime local (health/props) sem gerar tokens.
  await refreshLocalRuntime();
  return ok(getPanelView());
}
