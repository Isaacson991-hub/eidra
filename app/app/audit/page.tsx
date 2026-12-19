import type { Metadata } from 'next';
import {
  AlertTriangle,
  Brain,
  FileText,
  LogIn,
  LogOut,
  MessageSquare,
  Play,
  ScrollText,
  ShieldCheck,
  SlidersHorizontal,
  ThumbsUp,
  Trash2,
  Upload,
  UserPlus,
  Workflow,
} from 'lucide-react';
import { requireUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { formatDateTime, timeAgo } from '@/lib/format';

export const metadata: Metadata = { title: 'Auditoria' };
export const dynamic = 'force-dynamic';

interface AuditRow {
  id: string;
  action: string;
  detail: string | null;
  created_at: number;
}

type IconType = React.ComponentType<{ size?: number; className?: string }>;

function actionMeta(action: string): { label: string; icon: IconType; color: string } {
  if (action === 'auth.register') return { label: 'Conta criada', icon: UserPlus, color: '#c7f86a' };
  if (action === 'auth.login') return { label: 'Login', icon: LogIn, color: '#5fe3cf' };
  if (action === 'auth.logout') return { label: 'Logout', icon: LogOut, color: '#8b97a0' };
  if (action === 'chat.message') return { label: 'Mensagem respondida', icon: MessageSquare, color: '#c7f86a' };
  if (action === 'message.feedback') return { label: 'Feedback', icon: ThumbsUp, color: '#9b8cff' };
  if (action.startsWith('memory.')) return { label: action === 'memory.create' ? 'Memória criada' : action === 'memory.update' ? 'Memória atualizada' : 'Memória apagada', icon: Brain, color: action === 'memory.delete' ? '#ff7b8a' : '#b9a7ff' };
  if (action === 'file.upload') return { label: 'Arquivo enviado', icon: Upload, color: '#79d8ff' };
  if (action === 'file.delete') return { label: 'Arquivo apagado', icon: Trash2, color: '#ff7b8a' };
  if (action === 'settings.update') return { label: 'Configurações alteradas', icon: SlidersHorizontal, color: '#ffbf69' };
  if (action === 'thread.plan') return { label: 'Fio planejado', icon: Workflow, color: '#5fe3cf' };
  if (action === 'thread.delete') return { label: 'Fio apagado', icon: Trash2, color: '#ff7b8a' };
  if (action === 'step.execute') return { label: 'Etapa executada', icon: Play, color: '#c7f86a' };
  if (action === 'step.failed') return { label: 'Etapa falhou', icon: AlertTriangle, color: '#ffbf69' };
  if (action === 'conversation.delete') return { label: 'Conversa apagada', icon: Trash2, color: '#ff7b8a' };
  return { label: 'Registro', icon: FileText, color: '#8b97a0' };
}

export default async function AuditPage() {
  const user = await requireUser();
  const logs = getDb()
    .prepare('SELECT id, action, detail, created_at FROM audit_logs WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 200')
    .all(user.id) as AuditRow[];

  return (
    <div className="page-wrap">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Auditoria</p>
          <h1 className="mt-2 text-[30px] font-medium leading-tight tracking-[-0.035em] text-white sm:text-[36px]">Tudo o que aconteceu, registrado.</h1>
          <p className="mt-1.5 max-w-2xl text-[14px] leading-relaxed text-muted">
            Ações relevantes feitas por você ou pela EIDRA em sua conta. A trilha ajuda a entender o que foi guardado, executado ou apagado.
          </p>
        </div>
        <span className="chip"><ScrollText size={12} /> últimos {logs.length} registros</span>
      </div>

      <section className="mt-7 grid gap-3 sm:grid-cols-3">
        {[
          { icon: ShieldCheck, title: 'O que entra', text: 'Ações como mensagens, criação de planos, execução de etapas, memórias, arquivos e mudanças de configuração.' },
          { icon: MessageSquare, title: 'O que não entra', text: 'O texto completo das conversas, senhas, chaves de API ou conteúdo de arquivos. Detalhes são resumidos.' },
          { icon: Trash2, title: 'Retenção', text: 'Os registros ficam nesta instalação e são apagados junto com a conta. Exclusões de memória e arquivo ficam registradas.' },
        ].map((item) => (
          <div key={item.title} className="panel-flat p-5">
            <item.icon size={17} className="text-signal" />
            <h2 className="mt-3 text-[14px] font-medium text-white">{item.title}</h2>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">{item.text}</p>
          </div>
        ))}
      </section>

      <section className="mt-7">
        {logs.length === 0 ? (
          <div className="panel flex flex-col items-center px-6 py-14 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-line bg-white/[0.03] text-signal"><ScrollText size={22} /></span>
            <h2 className="mt-4 text-[16px] font-medium text-white">Nenhum registro ainda</h2>
            <p className="mt-2 max-w-md text-[13px] leading-relaxed text-muted">Use a EIDRA e volte aqui para acompanhar as ações registradas.</p>
          </div>
        ) : (
          <div className="panel overflow-hidden">
            <ul className="divide-y divide-line">
              {logs.map((log) => {
                const meta = actionMeta(log.action);
                const Icon = meta.icon;
                return (
                  <li key={log.id} className="flex items-start gap-3 px-4 py-4 transition-colors hover:bg-white/[0.02] sm:gap-4 sm:px-5">
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-line" style={{ color: meta.color, background: `${meta.color}0d` }}>
                      <Icon size={15} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <p className="text-[13px] font-medium text-ink">{meta.label}</p>
                        <span className="font-mono text-[10.5px] text-faint">{log.action}</span>
                      </div>
                      {log.detail && <p className="mt-1 break-words text-[12.5px] leading-relaxed text-muted">{log.detail}</p>}
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-[11.5px] text-muted">{timeAgo(log.created_at)}</p>
                      <p className="mt-0.5 hidden text-[10.5px] text-faint sm:block">{formatDateTime(log.created_at)}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>

      <p className="mt-5 text-[11.5px] leading-relaxed text-faint">
        Conta: {user.name} · {user.email}. Compromisso de transparência: você pode exportar suas memórias em JSON na página Memória e apagar conversas, Fios, arquivos e memórias individualmente.
      </p>
    </div>
  );
}
