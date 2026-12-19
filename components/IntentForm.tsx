'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Loader2, Sparkles } from 'lucide-react';

const STAGES = [
  'Lendo a intenção e identificando o domínio...',
  'O Estrategista está decompondo o objetivo em etapas...',
  'O Crítico está revisando premissas, riscos e ordem...',
  'Registrando o plano e os pontos de aprovação...',
];

const PRESETS = [
  'Criar um app de finanças para freelancers',
  'Produzir um artigo sobre foco profundo',
  'Montar um plano de análise de vendas em CSV',
];

export function IntentForm({ variant = 'hero', initialValue = '' }: { variant?: 'hero' | 'compact'; initialValue?: string }) {
  const router = useRouter();
  const [intention, setIntention] = useState(initialValue);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [stage, setStage] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!loading) return;
    setStage(0);
    const timer = setInterval(() => setStage((s) => Math.min(s + 1, STAGES.length - 1)), 2400);
    return () => clearInterval(timer);
  }, [loading]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (intention.trim().length < 8) {
      setError('Descreva a intenção com um pouco mais de detalhe (mínimo 8 caracteres).');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/threads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ intention: intention.trim() }),
      });
      const data = (await res.json()) as { id?: string; error?: string };
      if (!res.ok || !data.id) {
        setError(data.error ?? 'Não foi possível montar o plano agora. Tente novamente.');
        setLoading(false);
        return;
      }
      router.push(`/app/threads/${data.id}`);
    } catch {
      setError('Sem conexão com o servidor. Tente novamente.');
      setLoading(false);
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  const hero = variant === 'hero';

  return (
    <form onSubmit={submit} id="novo" className="scroll-mt-24">
      <div className={`relative rounded-[22px] border border-line bg-[#070a0e]/80 transition-colors focus-within:border-signal/40 ${hero ? 'p-4 sm:p-5' : 'p-3.5'}`}>
        <div className="flex items-start gap-3">
          <span className="mt-1 hidden h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-signal/25 bg-signal/[0.08] text-signal sm:flex">
            <Sparkles size={16} />
          </span>
          <textarea
            ref={textareaRef}
            value={intention}
            onChange={(e) => setIntention(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={hero ? 3 : 2}
            maxLength={2000}
            disabled={loading}
            placeholder="Descreva o resultado que você quer alcançar. Ex.: criar um app para organizar minhas finanças."
            className={`w-full resize-none overflow-hidden bg-transparent text-ink outline-none placeholder:text-faint disabled:opacity-60 ${hero ? 'min-h-[76px] text-[15px] leading-relaxed' : 'min-h-[52px] text-[14px] leading-relaxed'}`}
            aria-label="Intenção do novo Fio"
          />
        </div>

        {hero && !loading && (
          <div className="mt-3 flex flex-wrap gap-1.5 sm:pl-11">
            {PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setIntention(preset);
                  textareaRef.current?.focus();
                }}
                className="rounded-full border border-line bg-white/[0.025] px-3 py-1.5 text-[11.5px] text-muted transition-colors hover:border-line2 hover:text-ink"
              >
                {preset}
              </button>
            ))}
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 sm:pl-11">
          <p className="text-[11.5px] text-faint">
            {loading ? STAGES[stage] : `Você autoriza cada etapa de impacto · ${intention.length}/2000`}
          </p>
          <button type="submit" disabled={loading} className="btn btn-primary btn-sm px-4 sm:ml-auto">
            {loading ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}
            {loading ? 'Montando plano...' : 'Criar plano'}
            {!loading && <ArrowRight size={14} />}
          </button>
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-2.5 rounded-xl border border-rose/25 bg-rose/[0.08] px-3.5 py-2.5 text-[13px] text-[#ffb3bc]">
          {error}
        </p>
      )}
    </form>
  );
}
