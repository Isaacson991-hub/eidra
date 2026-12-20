import { z } from 'zod';
import { getSessionUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { addAudit, getSettings, type SettingsRow } from '@/lib/store';
import { assertSameOrigin, fail, ok, parseBody } from '@/lib/http';
import { isModelFree, profileToMode, validModelFor } from '@/lib/intelligence';

export const runtime = 'nodejs';

const schema = z.object({
  default_profile: z.enum(['auto', 'eidra-local', 'groq', 'gemini', 'openrouter'], { message: 'Perfil inválido.' }),
  default_model: z.string().trim().max(140, 'Nome de modelo muito longo.').optional().default(''),
  temperature: z.number().min(0, 'Temperatura mínima: 0.').max(1.5, 'Temperatura máxima: 1,5.'),
  response_style: z.enum(['concise', 'balanced', 'detailed'], { message: 'Estilo inválido.' }),
  memory_enabled: z.boolean(),
  daily_token_limit: z.number().int().min(1000, 'Limite mínimo: 1.000 tokens.').max(50_000_000, 'Limite máximo: 50.000.000 tokens.'),
});

export async function PATCH(req: Request) {
  const originError = assertSameOrigin(req);
  if (originError) return originError;
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  const parsed = await parseBody(req, schema);
  if ('response' in parsed) return parsed.response;
  const data = parsed.data;

  // Somente modelos gratuitos do catálogo podem ser salvos como modelo manual.
  const mode = profileToMode(data.default_profile);
  let storedModel = '';
  if (mode !== 'auto' && mode !== 'local' && data.default_model) {
    if (!isModelFree(mode, data.default_model)) {
      return fail('Este modelo não está no catálogo gratuito do provedor escolhido. Selecione um modelo listado no painel.', 422);
    }
    storedModel = validModelFor(mode, data.default_model) ?? '';
  }

  getSettings(user.id);
  getDb()
    .prepare(
      `UPDATE settings SET default_profile = ?, default_model = ?, temperature = ?, response_style = ?, memory_enabled = ?, daily_token_limit = ?, updated_at = ? WHERE user_id = ?`,
    )
    .run(data.default_profile, storedModel, data.temperature, data.response_style, data.memory_enabled ? 1 : 0, data.daily_token_limit, Date.now(), user.id);

  addAudit(user.id, 'settings.update', `Modelo padrão: ${data.default_profile}${storedModel ? ` (${storedModel})` : ''} · memória ${data.memory_enabled ? 'ativa' : 'desativada'}`);
  const settings = getDb().prepare('SELECT * FROM settings WHERE user_id = ?').get(user.id) as SettingsRow;
  return ok({ settings });
}
