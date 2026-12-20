import { getSessionUser } from '@/lib/auth';
import { assertSameOrigin, fail, ok, rateLimit } from '@/lib/http';
import { getPanelView, isValidProviderId, runProviderTest } from '@/lib/intelligence';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Testa conexão e autenticação do provedor escolhido com uma chamada curta. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const originError = assertSameOrigin(req);
  if (originError) return originError;
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  if (!rateLimit(`provider-test:${user.id}`, 12, 60_000)) return fail('Muitos testes em pouco tempo. Aguarde um instante.', 429);

  const { id } = await params;
  if (!isValidProviderId(id)) return fail('Provedor desconhecido.', 404);

  let model: string | undefined;
  const bodyText = await req.text().catch(() => '');
  if (bodyText && bodyText.length <= 2000) {
    try {
      const body = JSON.parse(bodyText) as { model?: unknown };
      if (typeof body.model === 'string' && body.model.trim()) model = body.model.trim();
    } catch {
      // corpo opcional
    }
  }

  const result = await runProviderTest(id, model);
  return ok({ result, panel: getPanelView() });
}
