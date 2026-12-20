import { randomUUID } from 'node:crypto';
import { artifactFromOutput, executeStepWithProvider } from '@/lib/ai';
import { getSessionUser } from '@/lib/auth';
import { stepNeedsApproval } from '@/lib/catalog';
import { getDb } from '@/lib/db';
import type { TraceStep } from '@/lib/engine/local';
import { localExecuteStep, type ExecuteStepInput, type PlanStepDraft } from '@/lib/engine/planner';
import { assertSameOrigin, fail, ok, rateLimit } from '@/lib/http';
import { providerErrorSummary, resolveSelection } from '@/lib/intelligence';
import { getProjectBundle, type ProjectRow, type StepRow } from '@/lib/projects';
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
  const selection = resolveSelection(settings);
  let profileId: string = selection.profile;
  let providerLabel: string = selection.providerLabel;
  let modelUsed = selection.model ?? '';
  let blockReason = '';
  if (selection.mode !== 'local' && getTodayTokens(user.id) >= settings.daily_token_limit) {
    blockReason = 'Limite diário de tokens atingido. Esta entrega foi gerada pelo motor EIDRA Local, sem custo de tokens.';
    profileId = 'eidra-local';
    providerLabel = 'EIDRA Local';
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

    const effectiveMode = blockReason ? 'local' : selection.mode;
    const localOnly = effectiveMode === 'local';
    if (!localOnly) {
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
        const result = await executeStepWithProvider(
          { mode: effectiveMode, ...(selection.model ? { model: selection.model } : {}) },
          localInput,
          extraContext,
          settings.temperature,
        );
        output = result.output;
        artifact = result.artifact;
        inputTokens = result.inputTokens;
        outputTokens = result.outputTokens;
        profileId = result.profile;
        providerLabel = result.providerName;
        modelUsed = result.model;
        fallback = result.usedFallback;
        trace.push({ agent: step.agent, title: 'Etapa executada', detail: `${providerLabel} · ${modelUsed}`, ms: Math.round(performance.now() - started), status: 'done' });
      } catch (error) {
        const message = providerErrorSummary(error, 180);
        // Provedor externo falhou: tenta o EIDRA Local generativo antes do auxiliar determinístico.
        try {
          const localResult = await executeStepWithProvider({ mode: 'local' }, localInput, '', settings.temperature);
          output = localResult.output;
          artifact = localResult.artifact;
          inputTokens = localResult.inputTokens;
          outputTokens = localResult.outputTokens;
          profileId = localResult.profile;
          providerLabel = localResult.providerName;
          modelUsed = localResult.model;
          fallback = true;
          trace.push({ agent: 'nucleo', title: 'Fallback para o EIDRA Local', detail: `${message} · entrega gerada pelo modelo local`, ms: Math.round(performance.now() - started), status: 'warning' });
        } catch (localError) {
          const localMessage = providerErrorSummary(localError, 160);
          fallback = true;
          const local = await localExecuteStep(localInput);
          output = `${local.output}\n\n> O provedor ${providerLabel} falhou (${message}) e o EIDRA Local também (${localMessage}). Esta entrega foi gerada pelo plano auxiliar determinístico.`;
          artifact = local.artifact;
          profileId = 'eidra-local';
          providerLabel = 'EIDRA Local (auxiliar)';
          modelUsed = 'eidra-local-auxiliar';
          inputTokens = 0;
          outputTokens = 0;
          trace.push({ agent: 'nucleo', title: 'Plano auxiliar determinístico', detail: `${message}; ${localMessage}`, ms: Math.round(performance.now() - started), status: 'warning' });
        }
      }
    } else {
      // Modo Local: executa exclusivamente com o modelo local generativo.
      if (blockReason) {
        trace.push({ agent: 'nucleo', title: 'Modelo local ativado', detail: blockReason, status: 'warning' });
      }
      try {
        const result = await executeStepWithProvider({ mode: 'local' }, localInput, '', settings.temperature);
        output = result.output;
        artifact = result.artifact;
        inputTokens = result.inputTokens;
        outputTokens = result.outputTokens;
        profileId = result.profile;
        providerLabel = result.providerName;
        modelUsed = result.model;
        fallback = Boolean(blockReason);
        trace.push({ agent: step.agent, title: 'Etapa executada pelo modelo local', detail: `${providerLabel} · ${modelUsed}`, ms: Math.round(performance.now() - started), status: 'done' });
      } catch (error) {
        const message = providerErrorSummary(error, 180);
        console.error('step local unavailable', error);
        db.prepare("UPDATE project_steps SET status = 'failed', error = ?, finished_at = ? WHERE id = ?").run(`EIDRA Local indisponível: ${message}`.slice(0, 240), Date.now(), stepId);
        db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(Date.now(), projectId);
        addAudit(user.id, 'step.failed', `${project.name} · etapa "${step.title}" falhou: EIDRA Local indisponível`);
        return fail(`O EIDRA Local está indisponível agora (${message}). Nenhum provedor externo foi acionado; a etapa ficou marcada como falha e pode ser executada novamente.`, 503);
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

    if (inputTokens || outputTokens) addUsage(user.id, profileId, modelUsed, inputTokens, outputTokens);
    addRun({
      userId: user.id,
      projectId,
      agent: step.agent,
      module: step.module,
      title: `${project.name} · ${step.title}`,
      status: 'done',
      input: step.description,
      output: output.slice(0, 3000),
      profile: profileId,
      model: modelUsed,
      tokensIn: inputTokens,
      tokensOut: outputTokens,
      durationMs: Math.round(performance.now() - started),
    });
    addAudit(user.id, 'step.execute', `${project.name} · etapa ${step.idx + 1} "${step.title}" concluída · ${providerLabel}${fallback ? ' (fallback local)' : ''}`);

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
