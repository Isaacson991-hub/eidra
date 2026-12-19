import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowUpRight, MessageSquare, Plus } from 'lucide-react';
import { DeleteButton } from '@/components/DeleteButton';
import { Icon } from '@/components/Icon';
import { requireUser } from '@/lib/auth';
import { getModule } from '@/lib/catalog';
import { getDb } from '@/lib/db';
import { timeAgo } from '@/lib/format';

export const metadata: Metadata = { title: 'Conversas' };
export const dynamic = 'force-dynamic';

interface Row {
  id: string;
  title: string;
  module: string;
  updated_at: number;
  preview: string | null;
  message_count: number;
}

export default async function ConversationsPage() {
  const user = await requireUser();
  const rows = getDb()
    .prepare(
      `SELECT c.id, c.title, c.module, c.updated_at,
        (SELECT content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS preview,
        (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
       FROM conversations c WHERE c.user_id = ? ORDER BY c.updated_at DESC`,
    )
    .all(user.id) as Row[];

  return (
    <div className="page-wrap">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Histórico</p>
          <h1 className="mt-2 text-[30px] font-medium leading-tight tracking-[-0.035em] text-white sm:text-[36px]">Suas conversas.</h1>
          <p className="mt-1.5 text-[14px] text-muted">Tudo o que você discutiu com a EIDRA, por módulo. A memória de curto prazo vive aqui.</p>
        </div>
        <Link href="/app/chat" className="btn btn-primary btn-sm">
          <Plus size={15} />
          Nova conversa
        </Link>
      </div>

      <section className="mt-7">
        {rows.length === 0 ? (
          <div className="panel flex flex-col items-center px-6 py-16 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-line bg-white/[0.03] text-signal">
              <MessageSquare size={22} />
            </span>
            <h2 className="mt-4 text-[17px] font-medium text-white">Nenhuma conversa ainda</h2>
            <p className="mt-2 max-w-md text-[13.5px] leading-relaxed text-muted">Abra uma conversa, escolha um módulo e traga um objetivo.</p>
            <Link href="/app/chat" className="btn btn-primary btn-sm mt-5">
              <Plus size={14} /> Começar conversa
            </Link>
          </div>
        ) : (
          <ul className="space-y-2">
            {rows.map((c) => {
              const mod = getModule(c.module);
              const preview = (c.preview ?? '').replace(/[#*_>`\-]/g, '').replace(/\s+/g, ' ').trim();
              return (
                <li key={c.id} className="panel-flat group relative flex items-start gap-3 p-4 transition-colors hover:border-line2 sm:gap-4 sm:p-5">
                  <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-line" style={{ color: mod.accent, background: `${mod.accent}0d` }}>
                    <Icon name={mod.icon} size={18} />
                  </span>
                  <Link href={`/app/chat/${c.id}`} className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="truncate text-[14.5px] font-medium text-white transition-colors group-hover:text-signal">{c.title}</h2>
                      <span className="chip !py-0.5 text-[10.5px]">{mod.name}</span>
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-muted">{preview || 'Sem mensagens.'}</p>
                    <p className="mt-2 text-[11.5px] text-faint">{c.message_count} {c.message_count === 1 ? 'mensagem' : 'mensagens'} · {timeAgo(c.updated_at)}</p>
                  </Link>
                  <div className="flex shrink-0 flex-col items-center gap-1 sm:flex-row">
                    <Link href={`/app/chat/${c.id}`} className="rounded-lg p-2 text-faint transition-colors hover:bg-white/[0.05] hover:text-ink" aria-label={`Abrir conversa ${c.title}`} title="Abrir conversa">
                      <ArrowUpRight size={16} />
                    </Link>
                    <DeleteButton
                      endpoint={`/api/conversations/${c.id}`}
                      confirmText={`Apagar a conversa "${c.title}"? As mensagens e o contexto de curto prazo serão removidos. Arquivos enviados continuam em Arquivos.`}
                      iconOnly
                      label="Apagar conversa"
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <p className="mt-8 rounded-2xl border border-line bg-white/[0.02] p-4 text-[12.5px] leading-relaxed text-faint">
        Apagar uma conversa remove as mensagens dela deste banco. Memórias de longo prazo que você guardou com <span className="font-mono text-muted">/lembrar</span> continuam em <Link href="/app/memory" className="text-signal underline underline-offset-4">Memória</Link> até você apagá-las.
      </p>
    </div>
  );
}
