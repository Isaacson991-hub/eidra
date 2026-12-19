'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Download,
  FileCode,
  FileText,
  Image as ImageIcon,
  Loader2,
  Lock,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Icon } from '@/components/Icon';
import { Markdown } from '@/components/Markdown';
import { DeleteButton } from '@/components/DeleteButton';
import { DOMAIN_LABELS, STEP_KINDS, getAgent, getModule, stepNeedsApproval } from '@/lib/catalog';
import { formatBytes, timeAgo } from '@/lib/format';
import type { ProjectBundle } from '@/lib/projects';

function stepKindLabel(kind: string): string {
  return STEP_KINDS.find((k) => k.id === kind)?.label ?? kind;
}

function artifactIcon(mime: string) {
  if (mime.startsWith('image/')) return ImageIcon;
  if (/html|javascript|python|json|css|typescript/.test(mime)) return FileCode;
  return FileText;
}

export function ThreadDetail({ initialProject }: { initialProject: ProjectBundle }) {
  const [project, setProject] = useState<ProjectBundle>(initialProject);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [autoRunning, setAutoRunning] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const busy = Boolean(runningId) || autoRunning;
  const doneSteps = project.steps.filter((s) => s.status === 'done').length;
  const pct = project.steps.length > 0 ? (doneSteps / project.steps.length) * 100 : 0;
  const nextPending = project.steps.find((s) => s.status !== 'done') ?? null;
  // O servidor também aplica esta regra; aqui mantemos a interface coerente com planos antigos.
  const needsApproval = (step: ProjectBundle['steps'][number]) => Boolean(step.requires_approval) || stepNeedsApproval(step.kind);

  async function executeStep(stepId: string, approved = false): Promise<ProjectBundle | null> {
    setError('');
    setNotice('');
    setRunningId(stepId);
    try {
      const res = await fetch(`/api/threads/${project.id}/steps/${stepId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(approved ? { approved: true } : {}),
      });
      const data = (await res.json()) as { project?: ProjectBundle; error?: string; fallback?: boolean };
      if (!res.ok || !data.project) {
        setError(data.error ?? 'Não foi possível executar a etapa agora.');
        return null;
      }
      setProject(data.project);
      if (data.fallback) setNotice('O provedor externo não estava disponível. Esta etapa foi entregue pelo motor EIDRA Local.');
      return data.project;
    } catch {
      setError('Sem conexão com o servidor. Tente novamente.');
      return null;
    } finally {
      setRunningId(null);
    }
  }

  async function runSafeSteps() {
    setError('');
    setNotice('');
    setAutoRunning(true);
    let current: ProjectBundle = project;
    try {
      // Executa em sequência apenas etapas que não exigem aprovação, até encontrar uma que exija.
      for (let guard = 0; guard < 10; guard += 1) {
        const next = current.steps.find((s) => s.status !== 'done');
        if (!next) break;
        if (needsApproval(next)) {
          setNotice(`Parei em “${next.title}” porque essa etapa precisa da sua aprovação.`);
          break;
        }
        setRunningId(next.id);
        try {
          const res = await fetch(`/api/threads/${current.id}/steps/${next.id}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          });
          const data = (await res.json()) as { project?: ProjectBundle; error?: string; fallback?: boolean };
          if (!res.ok || !data.project) {
            setError(data.error ?? `Falha ao executar “${next.title}”.`);
            break;
          }
          current = data.project;
          setProject(current);
          if (data.fallback) setNotice('O provedor externo não estava disponível. As etapas foram entregues pelo motor EIDRA Local.');
        } catch {
          setError('Sem conexão com o servidor. Tente novamente.');
          break;
        } finally {
          setRunningId(null);
        }
      }
    } finally {
      setAutoRunning(false);
    }
  }

  const hasSafePending = project.steps.some((s) => s.status !== 'done' && !needsApproval(s));

  return (
    <div className="page-wrap">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/app/threads" className="inline-flex items-center gap-1.5 text-[13px] text-muted transition-colors hover:text-ink">
          <ArrowLeft size={14} />
          Fios de Intenção
        </Link>
        <DeleteButton
          endpoint={`/api/threads/${project.id}`}
          confirmText={`Apagar o Fio "${project.name}" e todas as etapas? Os artefatos gerados continuam em Arquivos.`}
          redirectTo="/app/threads"
          label="Apagar Fio"
        />
      </div>

      {/* Cabeçalho do Fio */}
      <header className="mt-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="chip">{DOMAIN_LABELS[project.domain] ?? 'Projeto'}</span>
          <span className={`chip ${project.status === 'completed' ? 'border-signal/25 text-signal' : project.status === 'in_progress' ? 'border-teal/25 text-teal' : 'border-violet/25 text-violet'}`}>
            {project.status === 'completed' ? 'concluído' : project.status === 'in_progress' ? 'em andamento' : 'planejado'}
          </span>
          <span className="chip">criado {timeAgo(project.created_at)}</span>
        </div>
        <h1 className="mt-3 max-w-3xl text-[28px] font-medium leading-[1.12] tracking-[-0.035em] text-white sm:text-[36px]">{project.name}</h1>
        <blockquote className="mt-4 max-w-3xl rounded-2xl border border-line bg-white/[0.025] px-4 py-3.5 text-[13.5px] leading-relaxed text-muted">
          <span className="mb-1 block text-[10.5px] uppercase tracking-[0.15em] text-faint">Intenção original</span>
          {project.intention}
        </blockquote>
        {project.plan.summary && <p className="mt-4 max-w-3xl text-[14.5px] leading-relaxed text-ink/90">{project.plan.summary}</p>}
      </header>

      <div className="mt-7 grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)]">
        {/* Coluna principal: etapas */}
        <div className="space-y-4">
          <section className="panel p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[16px] font-medium text-white">Etapas do Fio</h2>
                <p className="mt-0.5 text-[12.5px] text-faint">
                  {doneSteps} de {project.steps.length} concluídas · execução em ordem, com aprovação nas etapas de impacto
                </p>
              </div>
              {hasSafePending && !busy && (
                <button type="button" onClick={runSafeSteps} className="btn btn-ghost btn-sm">
                  <Play size={13} />
                  Executar etapas seguras
                </button>
              )}
            </div>
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
              <div className={`h-full rounded-full transition-all duration-500 ${project.status === 'completed' ? 'bg-signal' : 'bg-gradient-to-r from-signal/70 to-teal'}`} style={{ width: `${pct}%` }} />
            </div>
          </section>

          {notice && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-amber/25 bg-amber/[0.07] px-4 py-3 text-[13px] leading-relaxed text-[#ffd9a3]" role="status">
              <Lock size={15} className="mt-0.5 shrink-0" />
              <p>{notice}</p>
            </div>
          )}
          {error && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-rose/25 bg-rose/[0.08] px-4 py-3 text-[13px] leading-relaxed text-[#ffb3bc]" role="alert">
              <AlertTriangle size={15} className="mt-0.5 shrink-0" />
              <p>{error}</p>
            </div>
          )}

          {project.status === 'completed' && (
            <div className="flex items-start gap-3 rounded-2xl border border-signal/25 bg-signal/[0.07] px-4 py-4">
              <CheckCircle2 size={19} className="mt-0.5 shrink-0 text-signal" />
              <div>
                <p className="text-[14px] font-medium text-white">Fio concluído</p>
                <p className="mt-1 text-[13px] leading-relaxed text-muted">
                  Todas as etapas foram executadas e registradas. Revise os artefatos abaixo e use a Auditoria para acompanhar o que foi feito.
                </p>
              </div>
            </div>
          )}

          <ol className="space-y-3">
            {project.steps.map((step, index) => {
              const previousDone = project.steps.slice(0, index).every((s) => s.status === 'done');
              const isRunning = runningId === step.id;
              const agent = getAgent(step.agent);
              const mod = getModule(step.module);
              const canExecute = previousDone && (step.status === 'pending' || step.status === 'failed') && !busy;
              const isNext = nextPending?.id === step.id;
              const approvalRequired = needsApproval(step);
              return (
                <li
                  key={step.id}
                  className={`panel relative p-5 transition-colors ${isRunning ? 'border-signal/35' : isNext && canExecute ? 'border-line2' : ''}`}
                >
                  <div className="flex items-start gap-3.5">
                    <div
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border text-[13px] font-medium ${
                        step.status === 'done'
                          ? 'border-signal/25 bg-signal/[0.1] text-signal'
                          : isRunning
                            ? 'border-signal/40 bg-signal/[0.08] text-signal'
                            : 'border-line bg-white/[0.03] text-faint'
                      }`}
                    >
                      {step.status === 'done' ? <Check size={16} strokeWidth={2.4} /> : isRunning ? <Loader2 size={16} className="spin" /> : <span className="font-mono text-[12px]">{String(index + 1).padStart(2, '0')}</span>}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <h3 className={`text-[15.5px] font-medium leading-snug tracking-[-0.01em] ${step.status === 'done' ? 'text-ink' : 'text-white'}`}>{step.title}</h3>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {approvalRequired ? (
                            <span className="chip border-amber/25 text-[#ffd9a3]"><ShieldCheck size={11} /> aprovação necessária</span>
                          ) : (
                            <span className="chip">etapa segura</span>
                          )}
                        </div>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-faint">
                        <span className="inline-flex items-center gap-1.5" style={{ color: agent.accent }}>
                          <Icon name={agent.icon} size={12} /> {agent.name}
                        </span>
                        <span>·</span>
                        <span>{mod.name}</span>
                        <span>·</span>
                        <span>{stepKindLabel(step.kind)}</span>
                        {step.finished_at && step.status === 'done' && (
                          <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1"><Clock size={11} /> concluída em {new Date(step.finished_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
                          </>
                        )}
                      </div>

                      <p className="mt-2.5 text-[13.5px] leading-relaxed text-muted">{step.description}</p>

                      {step.status === 'running' && (
                        <div className="mt-4">
                          <div className="shimmer h-1 w-full rounded-full" />
                          <p className="mt-2 text-[12px] text-signal">O agente {agent.name} está trabalhando nesta etapa...</p>
                        </div>
                      )}

                      {step.status === 'failed' && step.error && (
                        <p className="mt-3 rounded-xl border border-rose/20 bg-rose/[0.06] px-3 py-2 text-[12.5px] text-[#ffb3bc]">Falha na última tentativa: {step.error}</p>
                      )}

                      {step.status === 'done' && step.output && (
                        <div className="mt-4 rounded-2xl border border-line bg-[#070a0e]/70 p-4 sm:p-5">
                          <Markdown compact>{step.output}</Markdown>
                        </div>
                      )}

                      {(step.status === 'pending' || step.status === 'failed') && (
                        <div className="mt-4 flex flex-wrap items-center gap-3">
                          {canExecute ? (
                            <button
                              type="button"
                              onClick={() => executeStep(step.id, approvalRequired)}
                              className={`btn btn-sm ${approvalRequired ? 'btn-primary' : 'btn-ghost'}`}
                            >
                              {approvalRequired ? <ShieldCheck size={14} /> : <Play size={13} />}
                              {approvalRequired
                                ? step.status === 'failed' ? 'Aprovar e tentar novamente' : 'Aprovar e executar'
                                : step.status === 'failed' ? 'Tentar novamente' : 'Executar etapa'}
                              {approvalRequired && <ArrowRight size={14} />}
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-[12px] text-faint">
                              {!previousDone ? <><Lock size={12} /> Conclua a etapa anterior para liberar esta.</> : busy ? <><Loader2 size={12} className="spin" /> Aguarde a etapa em andamento.</> : <><RotateCcw size={12} /> Indisponível agora.</>}
                            </span>
                          )}
                          {approvalRequired && canExecute && (
                            <span className="text-[11.5px] text-faint">Ao aprovar, o agente executa e registra a entrega.</span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>

        {/* Coluna lateral */}
        <aside className="min-w-0 space-y-4">
          {/* Progresso */}
          <section className="panel p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-[14px] font-medium text-white">Andamento</h2>
              <span className="font-mono text-[12px] text-signal">{Math.round(pct)}%</span>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 text-center">
              {[
                ['Concluídas', doneSteps, 'text-signal'],
                ['Pendentes', project.steps.filter((s) => s.status === 'pending').length, 'text-ink'],
                ['Com aprovação', project.steps.filter((s) => needsApproval(s)).length, 'text-amber'],
              ].map(([label, value, color]) => (
                <div key={String(label)} className="rounded-xl border border-line bg-white/[0.02] py-3">
                  <p className={`text-[20px] font-medium leading-none ${color}`}>{value as number}</p>
                  <p className="mt-1.5 text-[10.5px] text-faint">{label as string}</p>
                </div>
              ))}
            </div>
            <div className="mt-4 space-y-2 border-t border-line pt-4 text-[12px] leading-relaxed text-faint">
              <p className="flex gap-2"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-signal" /> Etapas seguras podem rodar em sequência.</p>
              <p className="flex gap-2"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-amber" /> Etapas com aprovação param e esperam o seu clique.</p>
              <p className="flex gap-2"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-violet" /> Toda execução gera registro em Auditoria.</p>
            </div>
          </section>

          {/* Premissas e riscos */}
          <section className="panel p-5">
            <h2 className="flex items-center gap-2 text-[14px] font-medium text-white"><Sparkles size={14} className="text-teal" /> Premissas</h2>
            <ul className="mt-3 space-y-2.5">
              {project.plan.assumptions.map((item, i) => (
                <li key={i} className="flex items-start gap-2 text-[12.5px] leading-relaxed text-muted">
                  <Circle size={6} className="mt-[7px] shrink-0 fill-faint text-faint" />
                  {item}
                </li>
              ))}
            </ul>
            <h2 className="mt-5 flex items-center gap-2 border-t border-line pt-4 text-[14px] font-medium text-white"><AlertTriangle size={14} className="text-amber" /> Riscos mapeados</h2>
            <ul className="mt-3 space-y-2.5">
              {project.plan.risks.map((item, i) => (
                <li key={i} className="flex items-start gap-2 text-[12.5px] leading-relaxed text-muted">
                  <Circle size={6} className="mt-[7px] shrink-0 fill-amber/70 text-amber/70" />
                  {item}
                </li>
              ))}
            </ul>
          </section>

          {/* Rastro do plano */}
          <section className="panel p-5">
            <h2 className="text-[14px] font-medium text-white">Como este plano foi montado</h2>
            <ol className="mt-3 space-y-3">
              {project.plan.trace.map((t, i) => {
                const agent = getAgent(t.agent);
                return (
                  <li key={i} className="flex items-start gap-3">
                    <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border ${t.status === 'warning' ? 'border-amber/25 text-amber' : 'border-line text-signal'}`} style={t.status === 'warning' ? undefined : { color: agent.accent }}>
                      <Icon name={agent.icon} size={12} />
                    </span>
                    <div>
                      <p className="text-[12.5px] font-medium text-ink">{t.title}</p>
                      {t.detail && <p className="mt-0.5 text-[11.5px] leading-relaxed text-faint">{t.detail}</p>}
                    </div>
                  </li>
                );
              })}
            </ol>
            <p className="mt-4 border-t border-line pt-3 text-[11px] text-faint">
              Motor: {project.profile === 'eidra-local' || !project.profile ? 'EIDRA Local' : `${project.profile}${project.model ? ` · ${project.model}` : ''}`}
            </p>
          </section>

          {/* Artefatos */}
          <section className="panel p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-[14px] font-medium text-white">Artefatos gerados</h2>
              <span className="chip">{project.artifacts.length}</span>
            </div>
            {project.artifacts.length === 0 ? (
              <p className="mt-3 rounded-xl border border-dashed border-line px-3 py-4 text-[12.5px] leading-relaxed text-faint">
                Nenhum artefato ainda. Etapas de construção, conteúdo e dados geram arquivos que aparecem aqui e em Arquivos.
              </p>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {project.artifacts.map((art) => {
                  const ArtIcon = artifactIcon(art.mime);
                  return (
                    <li key={art.id} className="overflow-hidden rounded-2xl border border-line bg-white/[0.02]">
                      {art.mime.startsWith('image/') && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={`/api/files/${art.id}`} alt={art.name} className="max-h-40 w-full object-cover" />
                      )}
                      <div className="flex items-start gap-2.5 p-3">
                        <ArtIcon size={16} className="mt-0.5 shrink-0 text-teal" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-mono text-[11.5px] text-ink">{art.name}</p>
                          <p className="text-[10.5px] text-faint">{formatBytes(art.size)}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <a href={`/api/files/${art.id}`} target="_blank" rel="noreferrer" className="rounded-lg border border-line px-2 py-1 text-[11px] text-muted transition-colors hover:border-line2 hover:text-ink">
                            Abrir
                          </a>
                          <a href={`/api/files/${art.id}?download=1`} className="rounded-lg border border-line p-1.5 text-muted transition-colors hover:border-line2 hover:text-ink" aria-label={`Baixar ${art.name}`} title="Baixar">
                            <Download size={12} />
                          </a>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
