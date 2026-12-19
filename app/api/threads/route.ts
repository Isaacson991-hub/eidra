import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { fallbackPlan, planWithProvider } from '@/lib/ai';
import { getSessionUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import type { PlanDraft } from '@/lib/engine/planner';
import type { TraceStep } from '@/lib/engine/local';
import { assertSameOrigin, fail, ok, parseBody, rateLimit } from '@/lib/http';
import { providerErrorSummary, resolveProfile } from '@/lib/providers';
import { addAudit, addRun, addUsage, getSettings, getTodayTokens } from '@/lib/store';

export const runtime = 'nodejs';
export const maxDuration = 120;

const schema = z.object({
  intention: z.string().trim().min(8, 'Descreva a intenção com pelo menos 8 caracteres.').max(2000, 'Intenção muito longa (máximo 2.000 caracteres).'),
});

export async function POST(req: Request) {
  const originError = assertSameOrigin(req);
  if (originError) return originError;
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  if (!rateLimit(`threads:${user.id}`, 8, 60_000)) return fail('Muitos planos em pouco tempo. Aguarde um instante.', 429);

  const parsed = await parseBody(req, schema);
  if ('response' in parsed) return parsed.response;
  const intention = parsed.data.intention;

  const settings = getSettings(user.id);
  const resolved = resolveProfile(settings);
  let profileUsed = resolved.profile;
  let modelUsed = resolved.model;
  let draft: PlanDraft;
  let trace: TraceStep[];
  let inputTokens = 0;
  let outputTokens = 0;
  let fallback = false;
  const started = performance.now();

  let providerBlock = '';
  if (profileUsed.kind === 'local') {
    if (resolved.fallbackFrom) providerBlock = `O provedor ${resolved.fallbackFrom} não está configurado. O plano foi gerado pelo EIDRA Local.`;
  } else if (getTodayTokens(user.id) >= settings.daily_token_limit) {
    providerBlock = `Limite diário de tokens atingido. O plano foi gerado pelo EIDRA Local, sem custo.`;
    profileUsed = resolveProfile({ default_profile: 'eidra-local', default_model: '' }).profile;
    modelUsed = 'eidra-local-1';
  }

  if (profileUsed.kind !== 'local' && !providerBlock) {
    try {
      const result = await planWithProvider(profileUsed, modelUsed, intention, settings.temperature);
      draft = result.plan;
      trace = result.trace;
      inputTokens = result.inputTokens;
      outputTokens = result.outputTokens;
    } catch (error) {
      const message = providerErrorSummary(error, 180);
      const local = fallbackPlan(intention);
      draft = local.plan;
      trace = [{ agent: 'nucleo', title: 'Provedor indisponível', detail: `${profileUsed.name} falhou (${message}). Plano gerado no motor local.`, status: 'warning' }, ...local.trace];
      fallback = true;
      profileUsed = resolveProfile({ default_profile: 'eidra-local', default_model: '' }).profile;
      modelUsed = 'eidra-local-1';
      inputTokens = 0;
      outputTokens = 0;
    }
  } else {
    const local = fallbackPlan(intention);
    draft = local.plan;
    trace = providerBlock ? [{ agent: 'nucleo', title: 'Motor local ativado', detail: providerBlock, status: 'warning' }, ...local.trace] : local.trace;
    fallback = Boolean(providerBlock);
  }

  const db = getDb();
  const projectId = randomUUID();
  const now = Date.now();
  const meta = { summary: draft.summary, assumptions: draft.assumptions, risks: draft.risks, trace };

  const insert = db.transaction(() => {
    db.prepare(
      `INSERT INTO projects (id, user_id, name, intention, domain, status, plan, profile, model, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'planned', ?, ?, ?, ?, ?)`,
    ).run(projectId, user.id, draft.name, intention, draft.domain, JSON.stringify(meta), profileUsed.id, modelUsed, now, now);
    const stepStmt = db.prepare(
      `INSERT INTO project_steps (id, project_id, idx, title, description, agent, module, kind, requires_approval, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
    );
    draft.steps.forEach((step, idx) => {
      stepStmt.run(randomUUID(), projectId, idx, step.title, step.description, step.agent, step.module, step.kind, step.requires_approval ? 1 : 0);
    });
  });
  insert();

  if (inputTokens || outputTokens) addUsage(user.id, profileUsed.id, modelUsed, inputTokens, outputTokens);
  addRun({
    userId: user.id,
    projectId,
    agent: 'nucleo',
    module: 'envoy',
    title: `Fio · ${draft.name}`,
    status: 'done',
    input: intention,
    output: `${draft.summary}\n\nEtapas: ${draft.steps.map((s) => s.title).join(' → ')}`,
    profile: profileUsed.id,
    model: modelUsed,
    tokensIn: inputTokens,
    tokensOut: outputTokens,
    durationMs: Math.round(performance.now() - started),
  });
  addAudit(user.id, 'thread.plan', `Fio criado: ${draft.name} · ${draft.steps.length} etapas · ${profileUsed.name}${fallback ? ' (fallback local)' : ''}`);

  return ok({ id: projectId, fallback, profileName: profileUsed.name }, 201);
}
