import { getSessionUser } from '@/lib/auth';
import { assertSameOrigin, fail, ok, rateLimit } from '@/lib/http';
import { getPanelView, runLocalGeneration } from '@/lib/intelligence';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/** Teste de geração real no EIDRA Local (modelo carregado no runtime llama.cpp). */
export async function POST(req: Request) {
  const originError = assertSameOrigin(req);
  if (originError) return originError;
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  if (!rateLimit(`local-generate:${user.id}`, 8, 60_000)) {
    return fail('Muitos testes de geração em pouco tempo. Aguarde um instante.', 429);
  }

  let prompt: string | undefined;
  const bodyText = await req.text().catch(() => '');
  if (bodyText && bodyText.length <= 2000) {
    try {
      const body = JSON.parse(bodyText) as { prompt?: unknown };
      if (typeof body.prompt === 'string' && body.prompt.trim()) prompt = body.prompt.trim().slice(0, 800);
    } catch {
      // corpo opcional
    }
  }

  const result = await runLocalGeneration(prompt);
  return ok({ result, panel: getPanelView() });
}
