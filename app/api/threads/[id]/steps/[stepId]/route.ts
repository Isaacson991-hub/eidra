import { randomUUID } from 'node:crypto';
import { artifactFromOutput, executeStepWithProvider } from '@/lib/ai';
import { getSessionUser } from '@/lib/auth';
import { stepNeedsApproval } from '@/lib/catalog';
import { getDb } from '@/lib/db';
import type { TraceStep } from '@/lib/engine/local';
import { localExecuteStep, type ExecuteStepInput, type PlanStepDraft } from '@/lib/engine/planner';
import { assertSameOrigin, fail, ok, rateLimit } from '@/lib/http';
import { getProjectBundle, type ProjectRow, type StepRow } from '@/lib/projects';
import { providerErrorSummary, resolveProfile } from '@/lib/providers';
import { hasWebSearch, searchWeb } from '@/lib/research';
import { addAudit, addRun, addUsage, getSettings, getTodayTokens, retrieveMemories } from '@/lib/store';

export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(req: Request, { params }: { params: Promise<{ id: string; stepId: string }> }) {
  const originError = assertSameOrigin(req);
  if (originError) return originError;
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  if (!rateLimit(`step:${user.id}`, 24, 60_000)) return fail('Muitas execuções em pouco tempo. Aguarde um instante.', 429);

  const { id: projectId, stepId } = await params;
  const db = getDb();
  const project = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(projectId, user.id) as ProjectRow | undefined;
  if (!project) return fail('Fio de Intenção não encontrado.', 404);
  const step = db.prepare('SELECT * FROM project_steps WHERE id = ? AND project_id = ?').get(stepId, projectId) as StepRow | undefined;
  if (!step) return fail('Etapa não encontrada.', 404);
  if (step.status !== 'pending' && step.status !== 'failed') return fail('Esta etapa já foi executada.', 409);

  const bodyText = await req.text().catch(() => '');
  let approved = false;
  if (bodyText && bodyText.length <= 2000) {
    try {
      approved = (JSON.parse(bodyText) as { approved?: unknown })?.approved === true;
    } catch {
      approved = false;
    }
  }
  const previousPending = (db.prepare("SELECT COUNT(*) AS total FROM project_steps WHERE project_id = ? AND idx < ? AND status != 'done'").get(projectId, step.idx) as { total: number }).total;
  const approvalRequired = stepNeedsApproval(step.kind, Boolean(step.requires_approval));
  if (previousPending > 0) return fail('Conclua a etapa anterior antes de executar esta.', 409);
  if (approvalRequired && !approved) return fail('Esta etapa precisa da sua aprovação explícita para executar.', 409);

  const settings = getSettings(user.id);
  const resolved = resolveProfile(settings);
  let profileUsed = resolved.profile;
  let modelUsed = resolved.model;
  let blockReason = '';
  if (profileUsed.kind === 'local') {
    if (resolved.fallbackFrom) blockReason = `O provedor ${resolved.fallbackFrom} não está configurado.`;
  } else if (getTodayTokens(user.id) >= settings.daily_token_limit) {
    blockReason = 'Limite diário de tokens atingido.';
    profileUsed = resolveProfile({ default_profile: 'eidra-local', default_model: '' }).profile;
    modelUsed = 'eidra-local-1';
  }

  const now = Date.now();
  db.prepare("UPDATE project_steps SET status = 'running', error = NULL, started_at = ?, finished_at = NULL WHERE id = ?").run(now, stepId);
  db.prepare("UPDATE projects SET status = 'in_progress', updated_at = ? WHERE id = ?").run(now, projectId);

  const started = performance.now();
  try {
    const previousRows = db
      .prepare("SELECT title, output FROM project_steps WHERE project_id = ? AND idx < ? AND status = 'done' ORDER BY idx ASC")
      .all(projectId, step.idx) as { title: string; output: string | null }[];
    const memories = retrieveMemories(user.id, `${project.intention} ${step.title} ${step.description}`, 5).used.map((m) => ({ content: m.content }));
    const stepDraft: PlanStepDraft = {
      title: step.title,
      description: step.description,
      agent: step.agent,
      module: step.module,
      kind: step.kind,
      requires_approval: approvalRequired,
    };
    const localInput: ExecuteStepInput = {
      intention: project.intention,
      projectName: project.name,
      domain: project.domain,
      idx: step.idx,
      step: stepDraft,
      previous: previousRows,
      memories,
    };

    let output = '';
    let artifact: { name: string; kind: 'code' | 'document' | 'data'; mime: string; content: string } | undefined;
    let inputTokens = 0;
    let outputTokens = 0;
    let fallback = false;
    const trace: TraceStep[] = [];

    if (profileUsed.kind !== 'local' && !blockReason) {
      let extraContext = '';
      const sourcesStart = performance.now();
      if (step.kind === 'research' && hasWebSearch()) {
        const sources = await searchWeb(`${project.intention} ${step.description}`, 4);
        if (sources.length > 0) {
          extraContext = sources.map((s, i) => `[${i + 1}] ${s.title} — ${s.url}\n${s.snippet}`).join('\n\n');
          trace.push({ agent: 'pesquisador', title: 'Busca web', detail: `${sources.length} fonte(s) consultada(s)`, ms: Math.round(performance.now() - sourcesStart), status: 'done' });
        }
      }
      try {
        const result = await executeStepWithProvider(profileUsed, modelUsed, localInput, extraContext, settings.temperature);
        output = result.output;
        artifact = result.artifact;
        inputTokens = result.inputTokens;
        outputTokens = result.outputTokens;
        trace.push({ agent: step.agent, title: 'Etapa executada', detail: `${profileUsed.name} · ${modelUsed}`, ms: Math.round(performance.now() - started), status: 'done' });
      } catch (error) {
        const message = providerErrorSummary(error, 180);
        fallback = true;
        const local = await localExecuteStep(localInput);
        output = `${local.output}\n\n> O provedor ${profileUsed.name} falhou (${message}). Esta entrega foi gerada pelo motor EIDRA Local.`;
        artifact = local.artifact;
        profileUsed = resolveProfile({ default_profile: 'eidra-local', default_model: '' }).profile;
        modelUsed = 'eidra-local-1';
        inputTokens = 0;
        outputTokens = 0;
        trace.push({ agent: 'nucleo', title: 'Fallback para o motor local', detail: message, ms: Math.round(performance.now() - started), status: 'warning' });
      }
    } else {
      const local = await localExecuteStep(localInput);
      output = blockReason ? `${local.output}\n\n> ${blockReason} Esta entrega foi gerada pelo motor EIDRA Local, sem custo de tokens.` : local.output;
      artifact = local.artifact;
      if (blockReason) {
        fallback = true;
        profileUsed = resolveProfile({ default_profile: 'eidra-local', default_model: '' }).profile;
        modelUsed = 'eidra-local-1';
        trace.push({ agent: 'nucleo', title: 'Motor local ativado', detail: blockReason, ms: Math.round(performance.now() - started), status: 'warning' });
      } else {
        trace.push({ agent: step.agent, title: 'Etapa executada no motor local', detail: 'Conteúdo gerado de forma determinística', ms: Math.round(performance.now() - started), status: 'done' });
      }
    }

    if (!output.trim()) throw new Error('A execução não produziu saída.');

    // Garante artefato para conteúdo mesmo em fallback de provedor
    if (!artifact) artifact = artifactFromOutput(step.kind, project.name, step.title, output);

    const finished = Date.now();
    const save = db.transaction(() => {
      db.prepare("UPDATE project_steps SET status = 'done', output = ?, finished_at = ?, error = NULL WHERE id = ?").run(output, finished, stepId);
      if (artifact) {
        db.prepare('INSERT INTO artifacts (id, user_id, project_id, name, kind, mime, size, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
          randomUUID(),
          user.id,
          projectId,
          artifact.name,
          artifact.kind,
          artifact.mime,
          Buffer.byteLength(artifact.content),
          artifact.content,
          finished,
        );
      }
      const remaining = db.prepare("SELECT COUNT(*) AS total FROM project_steps WHERE project_id = ? AND status NOT IN ('done')").get(projectId) as { total: number };
      const nextStatus = remaining.total === 0 ? 'completed' : 'in_progress';
      db.prepare('UPDATE projects SET status = ?, updated_at = ? WHERE id = ?').run(nextStatus, finished, projectId);
    });
    save();

    if (inputTokens || outputTokens) addUsage(user.id, profileUsed.id, modelUsed, inputTokens, outputTokens);
    addRun({
      userId: user.id,
      projectId,
      agent: step.agent,
      module: step.module,
      title: `${project.name} · ${step.title}`,
      status: 'done',
      input: step.description,
      output: output.slice(0, 3000),
      profile: profileUsed.id,
      model: modelUsed,
      tokensIn: inputTokens,
      tokensOut: outputTokens,
      durationMs: Math.round(performance.now() - started),
    });
    addAudit(user.id, 'step.execute', `${project.name} · etapa ${step.idx + 1} "${step.title}" concluída · ${profileUsed.name}${fallback ? ' (fallback local)' : ''}`);

    return ok({ project: getProjectBundle(user.id, projectId), fallback });
  } catch (error) {
    console.error('step execute error', error);
    const message = error instanceof Error ? error.message.slice(0, 200) : 'Erro desconhecido';
    db.prepare("UPDATE project_steps SET status = 'failed', error = ?, finished_at = ? WHERE id = ?").run(message, Date.now(), stepId);
    db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(Date.now(), projectId);
    addAudit(user.id, 'step.failed', `${project.name} · etapa "${step.title}" falhou: ${message}`);
    return fail('Não foi possível executar a etapa agora. O erro foi registrado e você pode tentar novamente.', 500);
  }
}
