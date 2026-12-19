'use client';

import { useMemo, useState } from 'react';
import { Check, CircleSlash, Loader2, Pause, Pin, Play, Plus, Trash2, X } from 'lucide-react';
import { MEMORY_KINDS } from '@/lib/catalog';
import { timeAgo } from '@/lib/format';

export interface MemoryItem {
  id: string;
  content: string;
  kind: string;
  source: string;
  pinned: number;
  active: number;
  created_at: number;
  updated_at: number;
}

interface SettingsSubset {
  default_profile: string;
  default_model: string;
  temperature: number;
  response_style: string;
  daily_token_limit: number;
  memory_enabled: boolean;
}

const SOURCE_LABELS: Record<string, string> = {
  manual: 'Adicionada por você',
  chat: 'Comando /lembrar',
  feedback: 'Correção de resposta',
};

const KIND_COLORS: Record<string, string> = {
  preference: 'border-signal/25 text-signal',
  project: 'border-teal/25 text-teal',
  fact: 'border-violet/25 text-violet',
};

export function MemoryManager({ initialMemories, initialSettings }: { initialMemories: MemoryItem[]; initialSettings: SettingsSubset }) {
  const [memories, setMemories] = useState<MemoryItem[]>(initialMemories);
  const [settings, setSettings] = useState<SettingsSubset>(initialSettings);
  const [enabled, setEnabled] = useState(initialSettings.memory_enabled);
  const [content, setContent] = useState('');
  const [kind, setKind] = useState('preference');
  const [pinned, setPinned] = useState(false);
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toggling, setToggling] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const activeCount = memories.filter((m) => m.active).length;
  const inactiveCount = memories.length - activeCount;
  const visible = useMemo(() => {
    return memories
      .filter((m) => (filter === 'all' ? true : filter === 'active' ? m.active : !m.active))
      .sort((a, b) => b.pinned - a.pinned || b.updated_at - a.updated_at);
  }, [memories, filter]);

  async function toggleMemory() {
    if (toggling) return;
    setToggling(true);
    setError('');
    setNotice('');
    const next = !enabled;
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...settings, memory_enabled: next }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Não foi possível alterar a configuração agora.');
      } else {
        setEnabled(next);
        setSettings((prev) => ({ ...prev, memory_enabled: next }));
        setNotice(
          next
            ? 'Recuperação automática ativada. A EIDRA voltará a usar memórias relevantes quando você autorizar.'
            : 'Recuperação automática desativada. Nenhuma memória é usada nas respostas. O comando /lembrar continua disponível como ação explícita.',
        );
      }
    } catch {
      setError('Sem conexão com o servidor. Tente novamente.');
    } finally {
      setToggling(false);
    }
  }

  async function addMemory(event: React.FormEvent) {
    event.preventDefault();
    if (adding) return;
    if (content.trim().length < 3) {
      setError('Escreva pelo menos 3 caracteres para guardar uma memória.');
      return;
    }
    setAdding(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/memories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: content.trim(), kind, pinned }),
      });
      const data = (await res.json()) as { memory?: MemoryItem; error?: string };
      if (!res.ok || !data.memory) {
        setError(data.error ?? 'Não foi possível guardar a memória agora.');
      } else {
        setMemories((prev) => [data.memory as MemoryItem, ...prev]);
        setContent('');
        setPinned(false);
        setFilter('all');
        setNotice('Memória guardada. Ela só será usada quando for relevante para a conversa.');
      }
    } catch {
      setError('Sem conexão com o servidor. Tente novamente.');
    } finally {
      setAdding(false);
    }
  }

  async function patchMemory(id: string, patch: { active?: boolean; pinned?: boolean }) {
    if (busyId) return;
    setBusyId(id);
    setError('');
    try {
      const res = await fetch(`/api/memories/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = (await res.json()) as { memory?: MemoryItem; error?: string };
      if (!res.ok || !data.memory) {
        setError(data.error ?? 'Não foi possível atualizar a memória.');
      } else {
        setMemories((prev) => prev.map((m) => (m.id === id ? (data.memory as MemoryItem) : m)));
      }
    } catch {
      setError('Sem conexão com o servidor. Tente novamente.');
    } finally {
      setBusyId(null);
    }
  }

  async function deleteMemory(item: MemoryItem) {
    if (busyId) return;
    if (!window.confirm(`Apagar esta memória para sempre?\n\n"${item.content.slice(0, 140)}${item.content.length > 140 ? '…' : ''}"`)) return;
    setBusyId(item.id);
    setError('');
    try {
      const res = await fetch(`/api/memories/${item.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? 'Não foi possível apagar a memória.');
      } else {
        setMemories((prev) => prev.filter((m) => m.id !== item.id));
        setNotice('Memória apagada. O registro da exclusão está em Auditoria.');
      }
    } catch {
      setError('Sem conexão com o servidor. Tente novamente.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* Controle de recuperação */}
      <section className="panel flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${enabled ? 'border-signal/25 bg-signal/[0.08] text-signal' : 'border-line bg-white/[0.03] text-faint'}`}>
            {enabled ? <Check size={17} /> : <CircleSlash size={17} />}
          </span>
          <div>
            <h2 className="text-[14.5px] font-medium text-white">Recuperação contextual {enabled ? 'ativada' : 'desativada'}</h2>
            <p className="mt-1 max-w-xl text-[12.5px] leading-relaxed text-muted">
              {enabled
                ? 'A cada pergunta, a EIDRA pontua as memórias ativas por palavras em comum, fixação e recência. Só as mais relevantes entram no contexto.'
                : 'Nenhuma memória é injetada nas respostas enquanto isto estiver desligado. Você ainda pode guardar itens manualmente; eles ficam pausados para uso.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Ativar ou desativar recuperação contextual de memória"
          onClick={toggleMemory}
          disabled={toggling}
          className={`relative h-7 w-12 shrink-0 rounded-full border transition-colors disabled:opacity-60 ${enabled ? 'border-signal/40 bg-signal/80' : 'border-line bg-white/[0.07]'}`}
        >
          <span className={`absolute top-1/2 h-5 w-5 -translate-y-1/2 rounded-full bg-white shadow transition-all ${enabled ? 'left-[26px]' : 'left-1'}`} />
        </button>
      </section>

      {notice && (
        <div className="flex items-start justify-between gap-3 rounded-2xl border border-signal/25 bg-signal/[0.06] px-4 py-3 text-[12.5px] leading-relaxed text-[#dff5b5]" role="status">
          <span className="flex items-start gap-2"><Check size={14} className="mt-0.5 shrink-0 text-signal" />{notice}</span>
          <button type="button" onClick={() => setNotice('')} aria-label="Fechar aviso" className="shrink-0 rounded p-0.5 hover:bg-white/[0.06]"><X size={13} /></button>
        </div>
      )}
      {error && (
        <div className="flex items-start justify-between gap-3 rounded-2xl border border-rose/25 bg-rose/[0.08] px-4 py-3 text-[12.5px] leading-relaxed text-[#ffb3bc]" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} aria-label="Fechar erro" className="shrink-0 rounded p-0.5 hover:bg-white/[0.06]"><X size={13} /></button>
        </div>
      )}

      {/* Adicionar */}
      <section className="panel p-5">
        <h2 className="text-[14.5px] font-medium text-white">Guardar uma memória</h2>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">Você decide o que a EIDRA lembra. Preferências de estilo, contexto de projetos e fatos úteis funcionam melhor do que textos longos.</p>
        <form onSubmit={addMemory} className="mt-4">
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={2}
            maxLength={500}
            placeholder="Ex.: prefiro respostas diretas, com exemplos em TypeScript antes da explicação teórica."
            className="field resize-none text-[13.5px]"
            aria-label="Conteúdo da memória"
            disabled={adding}
          />
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label htmlFor="memory-kind" className="text-[12px] text-faint">Tipo</label>
              <select id="memory-kind" value={kind} onChange={(e) => setKind(e.target.value)} className="field !w-auto !py-1.5 !text-[12.5px]">
                {MEMORY_KINDS.map((k) => (
                  <option key={k.id} value={k.id}>{k.label}</option>
                ))}
              </select>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-muted">
              <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--color-signal)]" />
              Fixar (usar como contexto prioritário)
            </label>
            <span className="ml-auto text-[11px] text-faint">{content.length}/500</span>
            <button type="submit" disabled={adding || content.trim().length < 3} className="btn btn-primary btn-sm">
              {adding ? <Loader2 size={14} className="spin" /> : <Plus size={14} />}
              Guardar memória
            </button>
          </div>
        </form>
      </section>

      {/* Lista */}
      <section className="panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[14.5px] font-medium text-white">Memórias guardadas</h2>
            <p className="mt-0.5 text-[12px] text-faint">{activeCount} ativa(s) · {inactiveCount} pausada(s) · limite de 200 ativas</p>
          </div>
          <div className="flex rounded-xl border border-line bg-white/[0.03] p-1">
            {([
              ['all', `Todas (${memories.length})`],
              ['active', `Ativas (${activeCount})`],
              ['inactive', `Pausadas (${inactiveCount})`],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-lg px-2.5 py-1.5 text-[11.5px] transition-colors ${filter === key ? 'bg-white/[0.09] text-ink' : 'text-faint hover:text-muted'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {visible.length === 0 ? (
          <div className="mt-5 rounded-2xl border border-dashed border-line px-4 py-10 text-center">
            <p className="text-[13.5px] text-muted">
              {memories.length === 0
                ? 'Nenhuma memória ainda. Adicione acima ou use /lembrar em uma conversa.'
                : 'Nenhum item neste filtro.'}
            </p>
          </div>
        ) : (
          <ul className="mt-4 space-y-2">
            {visible.map((item) => {
              const busy = busyId === item.id;
              const kindLabel = MEMORY_KINDS.find((k) => k.id === item.kind)?.label ?? item.kind;
              return (
                <li key={item.id} className={`rounded-2xl border p-4 transition-colors ${item.active ? 'border-line bg-white/[0.02]' : 'border-line/60 bg-white/[0.01] opacity-70'}`}>
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`chip !py-0.5 text-[10.5px] ${KIND_COLORS[item.kind] ?? ''}`}>{kindLabel}</span>
                        <span className="chip !py-0.5 text-[10.5px]">{SOURCE_LABELS[item.source] ?? item.source}</span>
                        {item.pinned ? <span className="chip !py-0.5 border-amber/25 text-[10.5px] text-[#ffd9a3]"><Pin size={9} /> fixada</span> : null}
                        {!item.active && <span className="chip !py-0.5 text-[10.5px]"><Pause size={9} /> pausada</span>}
                      </div>
                      <p className="mt-2 whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-ink">{item.content}</p>
                      <p className="mt-2 text-[11px] text-faint">atualizada {timeAgo(item.updated_at)}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => patchMemory(item.id, { pinned: !item.pinned })}
                        disabled={busy}
                        className={`rounded-lg p-2 transition-colors hover:bg-white/[0.06] disabled:opacity-40 ${item.pinned ? 'text-amber' : 'text-faint hover:text-ink'}`}
                        aria-label={item.pinned ? 'Desafixar memória' : 'Fixar memória'}
                        title={item.pinned ? 'Desafixar' : 'Fixar'}
                      >
                        <Pin size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => patchMemory(item.id, { active: !item.active })}
                        disabled={busy || (!item.active && activeCount >= 200)}
                        className="rounded-lg p-2 text-faint transition-colors hover:bg-white/[0.06] hover:text-ink disabled:opacity-40"
                        aria-label={item.active ? 'Pausar memória' : 'Reativar memória'}
                        title={item.active ? 'Pausar (não usar nas respostas)' : 'Reativar'}
                      >
                        {busy ? <Loader2 size={14} className="spin" /> : item.active ? <Pause size={14} /> : <Play size={14} />}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteMemory(item)}
                        disabled={busy}
                        className="rounded-lg p-2 text-faint transition-colors hover:bg-rose/10 hover:text-rose disabled:opacity-40"
                        aria-label="Apagar memória"
                        title="Apagar para sempre"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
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
