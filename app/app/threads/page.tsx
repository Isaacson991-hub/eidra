import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowUpRight, CircleDot, Workflow } from 'lucide-react';
import { DeleteButton } from '@/components/DeleteButton';
import { IntentForm } from '@/components/IntentForm';
import { requireUser } from '@/lib/auth';
import { DOMAIN_LABELS, type ProjectDomain } from '@/lib/catalog';
import { getDb } from '@/lib/db';
import { timeAgo } from '@/lib/format';

export const metadata: Metadata = { title: 'Fios de Intenção' };
export const dynamic = 'force-dynamic';

interface Row {
  id: string;
  name: string;
  intention: string;
  domain: ProjectDomain;
  status: string;
  updated_at: number;
  total_steps: number;
  done_steps: number;
}

export default async function ThreadsPage() {
  const user = await requireUser();
  const rows = getDb()
    .prepare(
      `SELECT p.id, p.name, p.intention, p.domain, p.status, p.updated_at,
        (SELECT COUNT(*) FROM project_steps s WHERE s.project_id = p.id) AS total_steps,
        (SELECT COUNT(*) FROM project_steps s WHERE s.project_id = p.id AND s.status = 'done') AS done_steps
       FROM projects p WHERE p.user_id = ? ORDER BY p.updated_at DESC`,
    )
    .all(user.id) as Row[];

  return (
    <div className="page-wrap">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Fios de Intenção</p>
          <h1 className="mt-2 text-[30px] font-medium leading-tight tracking-[-0.035em] text-white sm:text-[36px]">Da intenção ao entregável.</h1>
          <p className="mt-1.5 max-w-xl text-[14px] leading-relaxed text-muted">
            Descreva um resultado. A EIDRA divide em etapas com agentes especializados, aponta riscos e executa só o que você autorizar.
          </p>
        </div>
        <span className="chip"><Workflow size={12} /> {rows.length} {rows.length === 1 ? 'Fio' : 'Fios'}</span>
      </div>

      <section id="novo" className="mt-7 scroll-mt-24">
        <IntentForm variant="hero" />
      </section>

      <section className="mt-8">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[15px] font-medium text-white">Seus Fios</h2>
          <span className="text-[12px] text-faint">mais recentes primeiro</span>
        </div>

        {rows.length === 0 ? (
          <div className="panel flex flex-col items-center px-6 py-14 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-signal/25 bg-signal/[0.08] text-signal">
              <Workflow size={22} />
            </span>
            <h3 className="mt-4 text-[17px] font-medium text-white">Nenhum Fio de Intenção ainda</h3>
            <p className="mt-2 max-w-md text-[13.5px] leading-relaxed text-muted">
              Use o campo acima. Um bom ponto de partida é descrever o resultado que você quer ter em mãos, não a tarefa isolada.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {rows.map((p) => {
              const pct = p.total_steps > 0 ? (p.done_steps / p.total_steps) * 100 : 0;
              return (
                <article key={p.id} className="panel group relative p-5 transition-colors hover:border-line2">
                  <div className="flex items-start justify-between gap-3">
                    <Link href={`/app/threads/${p.id}`} className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="chip">{DOMAIN_LABELS[p.domain] ?? 'Projeto'}</span>
                        <span className={`chip ${p.status === 'completed' ? 'border-signal/25 text-signal' : p.status === 'in_progress' ? 'border-teal/25 text-teal' : ''}`}>
                          {p.status === 'completed' ? 'concluído' : p.status === 'in_progress' ? 'em andamento' : 'planejado'}
                        </span>
                      </div>
                      <h3 className="mt-3 text-[16px] font-medium leading-snug tracking-[-0.015em] text-white group-hover:text-signal">{p.name}</h3>
                      <p className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-muted">{p.intention}</p>
                    </Link>
                    <div className="flex shrink-0 items-center gap-1">
                      <DeleteButton endpoint={`/api/threads/${p.id}`} confirmText={`Apagar o Fio "${p.name}" e todas as etapas? Os artefatos gerados continuam em Arquivos.`} iconOnly label="Apagar Fio" />
                    </div>
                  </div>
                  <div className="mt-4 flex items-center gap-3">
                    <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                      <div className={`h-full rounded-full ${p.status === 'completed' ? 'bg-signal' : 'bg-teal'}`} style={{ width: `${pct}%` }} />
                    </div>
                    <span className="text-[11.5px] text-faint">{p.done_steps}/{p.total_steps} etapas</span>
                    <span className="text-[11.5px] text-faint">· {timeAgo(p.updated_at)}</span>
                  </div>
                  <Link href={`/app/threads/${p.id}`} className="mt-4 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted transition-colors hover:text-signal">
                    {p.done_steps > 0 ? 'Continuar Fio' : 'Abrir plano'}
                    <ArrowUpRight size={13} />
                  </Link>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <div className="mt-8 flex items-start gap-2.5 rounded-2xl border border-line bg-white/[0.02] p-4 text-[12.5px] leading-relaxed text-faint">
        <CircleDot size={14} className="mt-0.5 shrink-0 text-signal" />
        <p>
          Etapas de análise rodam direto. Etapas que geram artefatos ou têm maior impacto mostram o selo <span className="text-muted">“aprovação necessária”</span> e só executam quando você clica em <span className="text-muted">Aprovar e executar</span>. Cada execução fica registrada na Auditoria.
        </p>
      </div>
    </div>
  );
}
