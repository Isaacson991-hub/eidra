import Link from 'next/link';
import { ArrowRight, ArrowUpRight, Brain, Check, CircleDot, FolderOpen, MessageSquare, Sparkles, Workflow } from 'lucide-react';
import { Icon } from '@/components/Icon';
import { IntentForm } from '@/components/IntentForm';
import { requireUser } from '@/lib/auth';
import { MODULES, getModule } from '@/lib/catalog';
import { getDb } from '@/lib/db';
import { compactNumber, timeAgo } from '@/lib/format';
import { getSettings, getTodayTokens } from '@/lib/store';

function greeting(): string {
  const hour = Number(
    new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: 'America/Sao_Paulo' }).format(new Date()),
  );
  if (hour < 5) return 'Boa noite';
  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

export default async function DashboardPage() {
  const user = await requireUser();
  const db = getDb();
  const settings = getSettings(user.id);
  const tokensToday = getTodayTokens(user.id);
  const firstName = user.name.split(/\s+/)[0] || user.name;

  const conversations = db
    .prepare(
      `SELECT c.id, c.title, c.module, c.updated_at,
        (SELECT content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS preview
       FROM conversations c WHERE c.user_id = ? ORDER BY c.updated_at DESC LIMIT 4`,
    )
    .all(user.id) as { id: string; title: string; module: string; updated_at: number; preview: string | null }[];

  const projects = db
    .prepare(
      `SELECT p.id, p.name, p.domain, p.status, p.updated_at,
        (SELECT COUNT(*) FROM project_steps s WHERE s.project_id = p.id) AS total_steps,
        (SELECT COUNT(*) FROM project_steps s WHERE s.project_id = p.id AND s.status = 'done') AS done_steps
       FROM projects p WHERE p.user_id = ? ORDER BY p.updated_at DESC LIMIT 3`,
    )
    .all(user.id) as { id: string; name: string; domain: string; status: string; updated_at: number; total_steps: number; done_steps: number }[];

  const counts = {
    conversations: (db.prepare('SELECT COUNT(*) AS n FROM conversations WHERE user_id = ?').get(user.id) as { n: number }).n,
    projects: (db.prepare('SELECT COUNT(*) AS n FROM projects WHERE user_id = ?').get(user.id) as { n: number }).n,
    memories: (db.prepare('SELECT COUNT(*) AS n FROM memories WHERE user_id = ? AND active = 1').get(user.id) as { n: number }).n,
    files: (db.prepare('SELECT COUNT(*) AS n FROM artifacts WHERE user_id = ?').get(user.id) as { n: number }).n,
  };

  const runs = db
    .prepare('SELECT id, agent, title, status, duration_ms, created_at FROM runs WHERE user_id = ? ORDER BY created_at DESC LIMIT 4')
    .all(user.id) as { id: string; agent: string; title: string; status: string; duration_ms: number; created_at: number }[];

  const days: { day: string; label: string; tokens: number }[] = [];
  for (let i = 6; i >= 0; i -= 1) {
    const date = new Date(Date.now() - i * 86_400_000);
    const key = date.toISOString().slice(0, 10);
    const row = db.prepare('SELECT COALESCE(SUM(tokens_in + tokens_out), 0) AS total FROM usage WHERE user_id = ? AND day = ?').get(user.id, key) as { total: number };
    days.push({ day: key, label: new Intl.DateTimeFormat('pt-BR', { weekday: 'short' }).format(date).replace('.', '').slice(0, 3), tokens: row.total });
  }
  const weekTotal = days.reduce((acc, d) => acc + d.tokens, 0);
  const maxDay = Math.max(...days.map((d) => d.tokens), 1);
  const pct = Math.min(100, Math.round((tokensToday / settings.daily_token_limit) * 100));

  return (
    <div className="page-wrap">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Visão geral</p>
          <h1 className="mt-2 text-[30px] font-medium leading-tight tracking-[-0.035em] text-white sm:text-[36px]">
            {greeting()}, {firstName}.
          </h1>
          <p className="mt-1.5 text-[14px] text-muted">O que você quer colocar em movimento?</p>
        </div>
        <Link href="/app/threads" className="btn btn-ghost btn-sm hidden sm:inline-flex">
          Todos os Fios
          <ArrowUpRight size={14} />
        </Link>
      </div>

      {/* Intenção */}
      <section className="relative mt-7 overflow-hidden rounded-[26px] border border-line bg-gradient-to-br from-signal/[0.07] via-panel2/70 to-violet/[0.06] p-4 sm:p-6">
        <div className="glow-signal pointer-events-none absolute -right-16 -top-24 h-64 w-64 opacity-70" />
        <div className="relative mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-signal/15 text-signal">
              <Sparkles size={14} />
            </span>
            <h2 className="text-[14px] font-medium text-white">Novo Fio de Intenção</h2>
          </div>
          <span className="text-[11.5px] text-faint">agentes planejam · você autoriza · a EIDRA executa</span>
        </div>
        <div className="relative">
          <IntentForm variant="hero" />
        </div>
      </section>

      {/* Métricas */}
      <section className="mt-5 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {[
          { href: '/app/conversations', label: 'Conversas', value: counts.conversations, icon: MessageSquare, hint: 'com histórico salvo' },
          { href: '/app/threads', label: 'Fios de Intenção', value: counts.projects, icon: Workflow, hint: 'planos criados' },
          { href: '/app/memory', label: 'Memórias ativas', value: counts.memories, icon: Brain, hint: settings.memory_enabled ? 'recuperação ligada' : 'memória desligada' },
          { href: '/app/files', label: 'Arquivos', value: counts.files, icon: FolderOpen, hint: 'enviados e gerados' },
        ].map((stat) => (
          <Link key={stat.label} href={stat.href} className="panel-flat group p-4 transition-colors hover:border-line2">
            <div className="flex items-center justify-between">
              <stat.icon size={16} className="text-faint transition-colors group-hover:text-signal" />
              <ArrowUpRight size={13} className="text-faint opacity-0 transition-opacity group-hover:opacity-100" />
            </div>
            <p className="mt-3 text-[26px] font-medium leading-none tracking-[-0.03em] text-white">{stat.value}</p>
            <p className="mt-1.5 text-[12.5px] font-medium text-ink">{stat.label}</p>
            <p className="text-[11px] text-faint">{stat.hint}</p>
          </Link>
        ))}
      </section>

      <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        {/* Coluna principal */}
        <div className="min-w-0 space-y-5">
          {/* Fios recentes */}
          <section className="panel p-5">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-[15px] font-medium text-white">Fios recentes</h2>
                <p className="text-[12px] text-faint">Planos que estão virando entregas</p>
              </div>
              <Link href="/app/threads" className="text-[12.5px] text-muted transition-colors hover:text-signal">Ver todos</Link>
            </div>
            {projects.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line px-4 py-8 text-center">
                <Workflow size={20} className="mx-auto text-faint" />
                <p className="mt-2.5 text-[13.5px] text-muted">Nenhum Fio ainda. Descreva uma intenção acima para começar.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {projects.map((p) => {
                  const pctDone = p.total_steps > 0 ? (p.done_steps / p.total_steps) * 100 : 0;
                  return (
                    <Link key={p.id} href={`/app/threads/${p.id}`} className="block rounded-2xl border border-line bg-white/[0.02] p-4 transition-colors hover:border-line2 hover:bg-white/[0.035]">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate text-[14px] font-medium text-ink">{p.name}</p>
                          <p className="mt-0.5 text-[11.5px] text-faint">{p.done_steps} de {p.total_steps} etapas · {timeAgo(p.updated_at)}</p>
                        </div>
                        <span className={`chip shrink-0 ${p.status === 'completed' ? 'border-signal/25 text-signal' : p.status === 'in_progress' ? 'border-teal/25 text-teal' : ''}`}>
                          {p.status === 'completed' ? 'concluído' : p.status === 'in_progress' ? 'em andamento' : 'planejado'}
                        </span>
                      </div>
                      <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-white/[0.06]">
                        <div className={`h-full rounded-full ${p.status === 'completed' ? 'bg-signal' : 'bg-teal'}`} style={{ width: `${pctDone}%` }} />
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </section>

          {/* Módulos */}
          <section className="panel p-5">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-[15px] font-medium text-white">Escolha um módulo</h2>
                <p className="text-[12px] text-faint">Cada um abre uma conversa com foco próprio</p>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {MODULES.map((mod) => (
                <Link
                  key={mod.id}
                  href={`/app/chat?module=${mod.id}`}
                  className="group flex items-center gap-3 rounded-2xl border border-line bg-white/[0.02] px-3.5 py-3 transition-colors hover:border-line2 hover:bg-white/[0.04]"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-line" style={{ color: mod.accent, background: `${mod.accent}10` }}>
                    <Icon name={mod.icon} size={16} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-medium text-ink">{mod.name}</span>
                    <span className="block truncate text-[11px] text-faint">{mod.role}</span>
                  </span>
                  <ArrowUpRight size={13} className="ml-auto shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
                </Link>
              ))}
            </div>
          </section>
        </div>

        {/* Coluna lateral */}
        <div className="min-w-0 space-y-5">
          {/* Consumo */}
          <section className="panel p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-medium text-white">Consumo de tokens</h2>
                <p className="text-[12px] text-faint">Últimos 7 dias · limite diário de {compactNumber(settings.daily_token_limit)}</p>
              </div>
              <Link href="/app/models" className="rounded-lg border border-line p-1.5 text-faint transition-colors hover:text-ink" aria-label="Configurar modelos">
                <ArrowUpRight size={14} />
              </Link>
            </div>
            <div className="mt-4 flex items-end justify-between">
              <div>
                <p className="text-[28px] font-medium leading-none tracking-[-0.03em] text-white">{compactNumber(tokensToday)}</p>
                <p className="mt-1 text-[11.5px] text-faint">tokens hoje · {compactNumber(weekTotal)} na semana</p>
              </div>
              <span className="chip">{pct}% do limite</span>
            </div>
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
              <div className={`h-full rounded-full ${pct >= 100 ? 'bg-rose' : pct >= 80 ? 'bg-amber' : 'bg-signal'}`} style={{ width: `${pct}%` }} />
            </div>

            <div className="mt-5 flex h-[92px] items-end gap-1.5">
              {days.map((d) => (
                <div key={d.day} className="flex h-full flex-1 flex-col items-center justify-end gap-1.5" title={`${d.tokens.toLocaleString('pt-BR')} tokens`}>
                  <div
                    className={`w-full rounded-t-md transition-all ${d.tokens > 0 ? 'bg-gradient-to-t from-signal/35 to-signal' : 'bg-white/[0.06]'}`}
                    style={{ height: d.tokens > 0 ? `${Math.max(8, (d.tokens / maxDay) * 72)}px` : '3px' }}
                  />
                  <span className="text-[10px] text-faint">{d.label}</span>
                </div>
              ))}
            </div>
            {weekTotal === 0 && (
              <p className="mt-3 rounded-xl border border-line bg-white/[0.02] px-3 py-2 text-[11.5px] leading-relaxed text-faint">
                Nenhum token externo usado. O motor EIDRA Local responde sem custo de tokens.
              </p>
            )}
          </section>

          {/* Atividade */}
          <section className="panel p-5">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-[15px] font-medium text-white">Atividade dos agentes</h2>
                <p className="text-[12px] text-faint">Últimas execuções registradas</p>
              </div>
              <Link href="/app/agents" className="text-[12.5px] text-muted transition-colors hover:text-signal">Painel</Link>
            </div>
            {runs.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-center text-[13px] text-muted">
                As execuções aparecem aqui conforme você usa a EIDRA.
              </p>
            ) : (
              <ul className="space-y-3">
                {runs.map((run) => (
                  <li key={run.id} className="flex items-start gap-3">
                    <span className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${run.status === 'done' ? 'bg-signal/12 text-signal' : 'bg-amber/12 text-amber'}`}>
                      {run.status === 'done' ? <Check size={11} strokeWidth={2.4} /> : <CircleDot size={11} />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] text-ink">{run.title}</p>
                      <p className="text-[11px] text-faint">
                        {timeAgo(run.created_at)} · {run.duration_ms < 1000 ? `${Math.max(1, run.duration_ms)} ms` : `${(run.duration_ms / 1000).toFixed(1)} s`}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Conversas recentes */}
          <section className="panel p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-[15px] font-medium text-white">Conversas recentes</h2>
              <Link href="/app/conversations" className="text-[12.5px] text-muted transition-colors hover:text-signal">Histórico</Link>
            </div>
            {conversations.length === 0 ? (
              <p className="text-[13px] text-muted">Nenhuma conversa ainda.</p>
            ) : (
              <ul className="space-y-1">
                {conversations.map((c) => (
                  <li key={c.id}>
                    <Link href={`/app/chat/${c.id}`} className="flex items-start gap-3 rounded-xl px-2.5 py-2.5 transition-colors hover:bg-white/[0.04]">
                      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line" style={{ color: getModule(c.module).accent }}>
                        <Icon name={getModule(c.module).icon} size={14} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-ink">{c.title}</span>
                        <span className="block truncate text-[11.5px] text-faint">{c.preview?.replace(/[#*_>`\-]/g, '').replace(/\s+/g, ' ').trim() || 'Sem mensagens'}</span>
                      </span>
                      <span className="shrink-0 text-[10.5px] text-faint">{timeAgo(c.updated_at)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5 text-[12px] text-faint">
        <span className="inline-flex items-center gap-1.5">
          <Brain size={13} /> Memória {settings.memory_enabled ? 'ativa' : 'desativada'} · recuperação contextual sob demanda
        </span>
        <Link href="/app/memory" className="inline-flex items-center gap-1.5 text-muted transition-colors hover:text-signal">
          Gerenciar memória <ArrowRight size={13} />
        </Link>
      </div>
    </div>
  );
}
