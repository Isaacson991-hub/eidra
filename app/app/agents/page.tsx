import type { Metadata } from 'next';
import { Check, CircleDot, Clock, Users, Zap } from 'lucide-react';
import { Icon } from '@/components/Icon';
import { requireUser } from '@/lib/auth';
import { AGENTS, MODULES, getAgent, getModule } from '@/lib/catalog';
import { getDb } from '@/lib/db';
import { compactNumber, timeAgo } from '@/lib/format';

export const metadata: Metadata = { title: 'Agentes' };
export const dynamic = 'force-dynamic';

interface RunRow {
  id: string;
  agent: string;
  module: string | null;
  title: string;
  status: string;
  profile: string | null;
  model: string | null;
  tokens_in: number;
  tokens_out: number;
  duration_ms: number;
  created_at: number;
}

const PROFILE_NAMES: Record<string, string> = {
  'eidra-local': 'EIDRA Local',
  openai: 'OpenAI (legado)',
  anthropic: 'Anthropic (legado)',
  groq: 'Groq',
  gemini: 'Gemini',
  openrouter: 'OpenRouter',
  auto: 'Automático',
};

export default async function AgentsPage() {
  const user = await requireUser();
  const db = getDb();
  const runs = db
    .prepare('SELECT id, agent, module, title, status, profile, model, tokens_in, tokens_out, duration_ms, created_at FROM runs WHERE user_id = ? ORDER BY created_at DESC LIMIT 60')
    .all(user.id) as RunRow[];

  const agentCounts = new Map<string, { total: number; tokens: number }>();
  for (const run of runs) {
    const current = agentCounts.get(run.agent) ?? { total: 0, tokens: 0 };
    current.total += 1;
    current.tokens += run.tokens_in + run.tokens_out;
    agentCounts.set(run.agent, current);
  }

  const totals = db.prepare('SELECT COUNT(*) AS total, SUM(CASE WHEN status = ? THEN 1 ELSE 0 END) AS done FROM runs WHERE user_id = ?').get('done', user.id) as { total: number; done: number | null };
  const totalTokens = db.prepare('SELECT COALESCE(SUM(tokens_in + tokens_out), 0) AS total FROM runs WHERE user_id = ?').get(user.id) as { total: number };
  const successRate = totals.total > 0 ? Math.round(((totals.done ?? 0) / totals.total) * 100) : 100;

  return (
    <div className="page-wrap">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Painel de agentes</p>
          <h1 className="mt-2 text-[30px] font-medium leading-tight tracking-[-0.035em] text-white sm:text-[36px]">Um conselho, não um oráculo.</h1>
          <p className="mt-1.5 max-w-xl text-[14px] leading-relaxed text-muted">
            Cada agente tem um papel definido. Eles colaboram no planejamento, na execução e na revisão — e cada participação fica registrada.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="chip"><Users size={12} /> {AGENTS.length} agentes</span>
          <span className="chip"><Zap size={12} /> {compactNumber(totalTokens.total)} tokens em execuções</span>
        </div>
      </div>

      {/* Resumo */}
      <section className="mt-7 grid grid-cols-3 gap-2.5">
        {[
          { label: 'Execuções registradas', value: totals.total, icon: Zap },
          { label: 'Concluídas sem falha', value: `${successRate}%`, icon: Check },
          { label: 'Tokens em execuções', value: compactNumber(totalTokens.total), icon: Clock },
        ].map((item) => (
          <div key={item.label} className="panel-flat p-4">
            <item.icon size={15} className="text-faint" />
            <p className="mt-2.5 text-[24px] font-medium leading-none tracking-[-0.03em] text-white">{item.value}</p>
            <p className="mt-1.5 text-[11.5px] text-faint">{item.label}</p>
          </div>
        ))}
      </section>

      {/* Roster */}
      <section className="mt-8">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[15px] font-medium text-white">Especialistas</h2>
          <span className="text-[12px] text-faint">o papel de cada um no conselho</span>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {AGENTS.map((agent) => {
            const modules = MODULES.filter((m) => m.agent === agent.id);
            const stats = agentCounts.get(agent.id);
            return (
              <article key={agent.id} className="panel-flat p-5">
                <div className="flex items-start justify-between gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-2xl border border-line" style={{ color: agent.accent, background: `${agent.accent}10` }}>
                    <Icon name={agent.icon} size={19} />
                  </span>
                  <span className="chip !py-0.5 text-[10.5px]"><span className="h-1.5 w-1.5 rounded-full" style={{ background: agent.accent }} /> pronto</span>
                </div>
                <h3 className="mt-3.5 text-[15.5px] font-medium text-white">{agent.name}</h3>
                <p className="text-[11px] font-medium uppercase tracking-[0.12em]" style={{ color: agent.accent }}>{agent.role}</p>
                <p className="mt-2 text-[13px] leading-relaxed text-muted">{agent.description}</p>
                <div className="mt-3.5 flex flex-wrap gap-1.5">
                  {modules.map((m) => (
                    <span key={m.id} className="chip !py-0.5 text-[10.5px]">{m.name}</span>
                  ))}
                  <span className="chip !py-0.5 text-[10.5px]">Fios de Intenção</span>
                </div>
                <p className="mt-3 border-t border-line pt-3 text-[11px] text-faint">
                  {stats ? `${stats.total} execução(ões) recente(s)${stats.tokens > 0 ? ` · ${compactNumber(stats.tokens)} tokens` : ''}` : 'Sem execuções recentes'}
                </p>
              </article>
            );
          })}
        </div>
      </section>

      {/* Como o conselho trabalha */}
      <section className="panel mt-8 p-5 sm:p-6">
        <h2 className="text-[15px] font-medium text-white">Como o conselho trabalha em um Fio de Intenção</h2>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ['01', 'Objetivo', 'O Núcleo recebe a intenção e identifica o domínio e as restrições.'],
            ['02', 'Plano', 'O Estrategista decompõe em 4–6 etapas verificáveis, com agentes e módulos.'],
            ['03', 'Crítica', 'O Crítico revisa premissas, riscos, ordem e pontos de aprovação antes de executar.'],
            ['04', 'Entrega', 'O Executor roda cada etapa autorizada e registra saída, artefato, tokens e tempo.'],
          ].map(([n, title, text]) => (
            <div key={n} className="rounded-2xl border border-line bg-white/[0.02] p-4">
              <p className="font-mono text-[11px] text-signal">{n}</p>
              <p className="mt-1.5 text-[13.5px] font-medium text-ink">{title}</p>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Execuções recentes */}
      <section className="mt-8">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[15px] font-medium text-white">Execuções recentes</h2>
          <span className="text-[12px] text-faint">últimas {Math.min(runs.length, 60)}</span>
        </div>
        {runs.length === 0 ? (
          <div className="panel flex flex-col items-center px-6 py-12 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-line bg-white/[0.03] text-signal"><Zap size={20} /></span>
            <h3 className="mt-3.5 text-[15px] font-medium text-white">Nenhuma execução registrada ainda</h3>
            <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-muted">Envie uma mensagem no chat ou execute uma etapa de um Fio para ver os agentes em ação aqui.</p>
          </div>
        ) : (
          <ul className="space-y-2">
            {runs.map((run) => {
              const agent = getAgent(run.agent);
              const mod = run.module ? getModule(run.module) : null;
              return (
                <li key={run.id} className="panel-flat flex items-start gap-3 p-4">
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line" style={{ color: agent.accent, background: `${agent.accent}0d` }}>
                    <Icon name={agent.icon} size={16} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <p className="truncate text-[13.5px] font-medium text-ink">{run.title}</p>
                      {run.status !== 'done' && <span className="chip !py-0.5 border-amber/25 text-amber"><CircleDot size={10} /> {run.status === 'running' ? 'em execução' : run.status}</span>}
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-faint">
                      <span>{agent.name}{mod ? ` · ${mod.name}` : ''}</span>
                      <span>·</span>
                      <span>{timeAgo(run.created_at)}</span>
                      <span>·</span>
                      <span>{run.duration_ms < 1000 ? `${Math.max(1, run.duration_ms)} ms` : `${(run.duration_ms / 1000).toFixed(1)} s`}</span>
                      {run.tokens_in + run.tokens_out > 0 && (
                        <>
                          <span>·</span>
                          <span>{(run.tokens_in + run.tokens_out).toLocaleString('pt-BR')} tokens</span>
                        </>
                      )}
                      <span>·</span>
                      <span>{run.profile ? PROFILE_NAMES[run.profile] ?? run.profile : 'EIDRA'}{run.profile !== 'eidra-local' && run.model ? ` (${run.model})` : ''}</span>
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
