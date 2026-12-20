import type { Metadata } from 'next';
import { Brain, Download, Layers, Lock, Search } from 'lucide-react';
import { MemoryManager, type MemoryItem } from '@/components/MemoryManager';
import { requireUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { resolveSelection } from '@/lib/intelligence';
import { getSettings } from '@/lib/store';

export const metadata: Metadata = { title: 'Memória' };
export const dynamic = 'force-dynamic';

export default async function MemoryPage() {
  const user = await requireUser();
  const settings = getSettings(user.id);
  const selection = resolveSelection(settings);
  const rows = getDb()
    .prepare('SELECT id, content, kind, source, pinned, active, created_at, updated_at FROM memories WHERE user_id = ? ORDER BY active DESC, pinned DESC, updated_at DESC')
    .all(user.id) as MemoryItem[];

  const initialSettings = {
    default_profile: selection.profile,
    default_model: selection.model ?? '',
    temperature: settings.temperature,
    response_style: settings.response_style,
    daily_token_limit: settings.daily_token_limit,
    memory_enabled: Boolean(settings.memory_enabled),
  };

  return (
    <div className="page-wrap">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Memória</p>
          <h1 className="mt-2 text-[30px] font-medium leading-tight tracking-[-0.035em] text-white sm:text-[36px]">Você no controle do que eu lembro.</h1>
          <p className="mt-1.5 max-w-2xl text-[14px] leading-relaxed text-muted">
            A memória da EIDRA tem três camadas. Só a de longo prazo aparece aqui — e só entra nas respostas com a sua autorização.
          </p>
        </div>
        <a href="/api/memories/export" className="btn btn-ghost btn-sm">
          <Download size={14} />
          Exportar em JSON
        </a>
      </div>

      {/* Camadas */}
      <section className="mt-7 grid grid-cols-1 gap-3 md:grid-cols-3">
        {[
          { icon: Layers, title: 'Curto prazo', tag: 'Contexto da conversa', text: 'As últimas mensagens da conversa atual. Fica isolada por conversa e some quando você apaga o histórico.', accent: '#c7f86a' },
          { icon: Brain, title: 'Longo prazo', tag: 'Itens abaixo', text: 'Preferências, projetos e contexto que você guardou com /lembrar, nesta página ou ao corrigir uma resposta.', accent: '#9b8cff' },
          { icon: Search, title: 'Contextual', tag: 'Sob demanda', text: 'A cada pergunta, só as memórias ativas com relação com o assunto são recuperadas. O resto continua fora do prompt.', accent: '#5fe3cf' },
        ].map((layer) => (
          <div key={layer.title} className="panel-flat p-5">
            <div className="flex items-center justify-between">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-line" style={{ color: layer.accent, background: `${layer.accent}10` }}>
                <layer.icon size={17} />
              </span>
              <span className="chip !py-0.5 text-[10.5px]">{layer.tag}</span>
            </div>
            <h2 className="mt-3.5 text-[14.5px] font-medium text-white">{layer.title}</h2>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">{layer.text}</p>
          </div>
        ))}
      </section>

      <div className="mt-5">
        <MemoryManager initialMemories={rows} initialSettings={initialSettings} />
      </div>

      <div className="mt-5 flex items-start gap-2.5 rounded-2xl border border-line bg-white/[0.02] p-4 text-[12.5px] leading-relaxed text-faint">
        <Lock size={14} className="mt-0.5 shrink-0 text-signal" />
        <p>
          As memórias ficam no banco SQLite desta instalação. Provedores externos só recebem as memórias relevantes quando você envia uma mensagem com um provedor ativo. Apagar um item é imediato e irreversível; a ação fica registrada em Auditoria. Itens pausados não são usados, mas continuam visíveis aqui até você apagá-los.
        </p>
      </div>
    </div>
  );
}
