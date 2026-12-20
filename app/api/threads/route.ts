import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { fallbackPlan, planWithProvider } from '@/lib/ai';
import { getSessionUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import type { PlanDraft } from '@/lib/engine/planner';
import type { TraceStep } from '@/lib/engine/local';
import { assertSameOrigin, fail, ok, parseBody, rateLimit } from '@/lib/http';
import { providerErrorSummary, resolveSelection } from '@/lib/intelligence';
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
  const selection = resolveSelection(settings);
  let profileId: string = selection.profile;
  let providerLabel: string = selection.providerLabel;
  let modelUsed = selection.model ?? '';
  let draft: PlanDraft;
  let trace: TraceStep[];
  let inputTokens = 0;
  let outputTokens = 0;
  let fallback = false;
  const started = performance.now();

  let blockReason = '';
  if (selection.mode !== 'local' && getTodayTokens(user.id) >= settings.daily_token_limit) {
    blockReason = `Limite diário de ${settings.daily_token_limit.toLocaleString('pt-BR')} tokens atingido. O plano foi gerado pelo EIDRA Local, sem custo.`;
    profileId = 'eidra-local';
    providerLabel = 'EIDRA Local';
    modelUsed = 'eidra-local-1';
  }

  // O modo Local (e o forçado por limite de tokens) usa exclusivamente o modelo local.
  // Não troca para provedor externo nem usa plano determinístico como se fosse o modelo.
  const effectiveMode = blockReason ? 'local' : selection.mode;
  const localOnly = effectiveMode === 'local';
  try {
    const result = await planWithProvider(
      { mode: effectiveMode, ...(effectiveMode !== 'local' && selection.model ? { model: selection.model } : {}) },
      intention,
      settings.temperature,
    );
    draft = result.plan;
    trace = result.trace;
    inputTokens = result.inputTokens;
    outputTokens = result.outputTokens;
    profileId = result.profile;
    providerLabel = result.providerName;
    modelUsed = result.model;
    fallback = result.usedFallback || Boolean(blockReason);
  } catch (error) {
    const message = providerErrorSummary(error, 180);
    if (localOnly) {
      // Preserva a conversa/banco e informa indisponibilidade sem acionar externos.
      const prefix = blockReason ? `${blockReason} ` : '';
      return fail(`O EIDRA Local está indisponível agora (${message}). ${prefix}Nenhum provedor externo foi acionado. Inicie o runtime local e tente novamente.`, 503);
    }
    // Provedor externo falhou: tenta o modelo local generativo antes de qualquer plano auxiliar.
    try {
      const localResult = await planWithProvider({ mode: 'local' }, intention, settings.temperature);
      draft = localResult.plan;
      trace = [
        { agent: 'nucleo', title: 'Provedor externo indisponível', detail: `${message}. Plano gerado pelo EIDRA Local.`, status: 'warning' },
        ...localResult.trace,
      ];
      inputTokens = localResult.inputTokens;
      outputTokens = localResult.outputTokens;
      profileId = localResult.profile;
      providerLabel = localResult.providerName;
      modelUsed = localResult.model;
      fallback = true;
    } catch (localError) {
      const localMessage = providerErrorSummary(localError, 160);
      const local = fallbackPlan(intention);
      draft = local.plan;
      trace = [
        { agent: 'nucleo', title: 'Provedores indisponíveis', detail: `${providerLabel}: ${message}. EIDRA Local: ${localMessage}. Plano auxiliar determinístico aplicado.`, status: 'warning' },
        ...local.trace,
      ];
      fallback = true;
      profileId = 'eidra-local';
      providerLabel = 'EIDRA Local (plano auxiliar)';
      modelUsed = 'eidra-local-plano-auxiliar';
      inputTokens = 0;
      outputTokens = 0;
    }
  }
  if (blockReason) {
    trace = [{ agent: 'nucleo', title: 'Modelo local ativado', detail: blockReason, status: 'warning' }, ...trace];
  }

  const db = getDb();
  const projectId = randomUUID();
  const now = Date.now();
  const meta = { summary: draft.summary, assumptions: draft.assumptions, risks: draft.risks, trace };

  const insert = db.transaction(() => {
    db.prepare(
      `INSERT INTO projects (id, user_id, name, intention, domain, status, plan, profile, model, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'planned', ?, ?, ?, ?, ?)`,
    ).run(projectId, user.id, draft.name, intention, draft.domain, JSON.stringify(meta), profileId, modelUsed, now, now);
    const stepStmt = db.prepare(
      `INSERT INTO project_steps (id, project_id, idx, title, description, agent, module, kind, requires_approval, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
    );
    draft.steps.forEach((step, idx) => {
      stepStmt.run(randomUUID(), projectId, idx, step.title, step.description, step.agent, step.module, step.kind, step.requires_approval ? 1 : 0);
    });
  });
  insert();

  if (inputTokens || outputTokens) addUsage(user.id, profileId, modelUsed, inputTokens, outputTokens);
  addRun({
    userId: user.id,
    projectId,
    agent: 'nucleo',
    module: 'envoy',
    title: `Fio · ${draft.name}`,
    status: 'done',
    input: intention,
    output: `${draft.summary}\n\nEtapas: ${draft.steps.map((s) => s.title).join(' → ')}`,
    profile: profileId,
    model: modelUsed,
    tokensIn: inputTokens,
    tokensOut: outputTokens,
    durationMs: Math.round(performance.now() - started),
  });
  addAudit(user.id, 'thread.plan', `Fio criado: ${draft.name} · ${draft.steps.length} etapas · ${providerLabel}${fallback ? ' (fallback)' : ''}`);

  return ok({ id: projectId, fallback, profileName: providerLabel }, 201);
}
