'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AlertTriangle, Check, Cpu, Loader2, Save, Sparkles } from 'lucide-react';
import { RESPONSE_STYLES } from '@/lib/catalog';

export interface ProfileInfo {
  id: string;
  name: string;
  description: string;
  configured: boolean;
  kind: 'local' | 'openai' | 'anthropic';
  defaultModel: string;
  keyEnv: string | null;
}

export interface ModelsSettings {
  default_profile: string;
  default_model: string;
  temperature: number;
  response_style: string;
  memory_enabled: boolean;
  daily_token_limit: number;
}

export function ModelsForm({ initialSettings, profiles }: { initialSettings: ModelsSettings; profiles: ProfileInfo[] }) {
  const router = useRouter();
  const [profile, setProfile] = useState(initialSettings.default_profile);
  const [model, setModel] = useState(initialSettings.default_model);
  const [temperature, setTemperature] = useState(initialSettings.temperature);
  const [style, setStyle] = useState(initialSettings.response_style);
  const [memoryEnabled, setMemoryEnabled] = useState(initialSettings.memory_enabled);
  const [tokenLimit, setTokenLimit] = useState(String(initialSettings.daily_token_limit));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');

  const localProfile = profiles.find((p) => p.id === 'eidra-local');
  const configuredExternal = profiles.find((p) => p.id !== 'eidra-local' && p.configured);
  const selected = profile === 'auto' ? null : profiles.find((p) => p.id === profile);
  // Reflete o que o servidor realmente usará: provedor sem chave cai para o motor local.
  const resolved = selected?.configured ? selected : configuredExternal ?? localProfile;
  const effectiveModel = resolved && resolved.kind !== 'local' ? model.trim() || resolved.defaultModel : 'eidra-local-1';
  const effectiveName = resolved?.name ?? 'EIDRA Local';

  function chooseProfile(id: string) {
    setProfile(id);
    setSaved('');
    if (id === 'eidra-local') setModel('');
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const limit = Number(tokenLimit);
    if (!Number.isFinite(limit) || limit < 1000 || limit > 50_000_000) {
      setError('O limite diário de tokens deve ficar entre 1.000 e 50.000.000.');
      return;
    }
    setSaving(true);
    setError('');
    setSaved('');
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          default_profile: profile,
          default_model: model.trim(),
          temperature,
          response_style: style,
          memory_enabled: memoryEnabled,
          daily_token_limit: Math.round(limit),
        }),
      });
      const data = (await res.json()) as { error?: string; settings?: ModelsSettings };
      if (!res.ok || !data.settings) {
        setError(data.error ?? 'Não foi possível salvar as configurações.');
      } else {
        setProfile(data.settings.default_profile);
        setModel(data.settings.default_model);
        setTemperature(data.settings.temperature);
        setStyle(data.settings.response_style);
        setMemoryEnabled(Boolean(data.settings.memory_enabled));
        setTokenLimit(String(data.settings.daily_token_limit));
        setSaved('Configurações salvas. Elas valem para as próximas mensagens e planos.');
        router.refresh();
      }
    } catch {
      setError('Sem conexão com o servidor. Tente novamente.');
    } finally {
      setSaving(false);
    }
  }

  const localOnly = resolved?.id === 'eidra-local' && !configuredExternal;

  return (
    <form onSubmit={save} className="space-y-5">
      {/* Motor */}
      <section className="panel p-5">
        <div className="mb-4">
          <h2 className="text-[15px] font-medium text-white">Motor padrão</h2>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">A EIDRA não depende de um único modelo. Escolha o motor; se ele falhar ou faltar chave, ela avisa e usa o EIDRA Local.</p>
        </div>
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => chooseProfile('auto')}
            className={`flex w-full items-start gap-3 rounded-2xl border p-4 text-left transition-colors ${profile === 'auto' ? 'border-signal/45 bg-signal/[0.055]' : 'border-line bg-white/[0.02] hover:border-line2'}`}
            aria-pressed={profile === 'auto'}
          >
            <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${profile === 'auto' ? 'border-signal bg-signal' : 'border-line2'}`}>
              {profile === 'auto' && <span className="h-1.5 w-1.5 rounded-full bg-[#0a0d07]" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-[13.5px] font-medium text-white">Automático</span>
                <span className="chip !py-0.5 border-signal/25 text-[10.5px] text-signal">Recomendado</span>
              </span>
              <span className="mt-1 block text-[12.5px] leading-relaxed text-muted">
                Usa o primeiro provedor externo configurado. Se nenhum estiver disponível, usa o EIDRA Local. Hoje isso significa: <span className="text-ink">{configuredExternal ? configuredExternal.name : 'EIDRA Local'}</span>.
              </span>
            </span>
          </button>

          {profiles.map((p) => {
            const isLocal = p.id === 'eidra-local';
            const selectable = isLocal || p.configured;
            const active = profile === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => selectable && chooseProfile(p.id)}
                disabled={!selectable}
                aria-pressed={active}
                className={`flex w-full items-start gap-3 rounded-2xl border p-4 text-left transition-colors ${
                  active ? 'border-signal/45 bg-signal/[0.055]' : selectable ? 'border-line bg-white/[0.02] hover:border-line2' : 'cursor-not-allowed border-line/60 bg-white/[0.01] opacity-60'
                }`}
              >
                <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${active ? 'border-signal bg-signal' : 'border-line2'}`}>
                  {active && <span className="h-1.5 w-1.5 rounded-full bg-[#0a0d07]" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-[13.5px] font-medium text-white">{p.name}</span>
                    {isLocal ? (
                      <span className="chip !py-0.5 border-teal/25 text-[10.5px] text-teal">Sempre disponível · 0 tokens</span>
                    ) : p.configured ? (
                      <span className="chip !py-0.5 border-signal/25 text-[10.5px] text-signal">Configurado</span>
                    ) : (
                      <span className="chip !py-0.5 text-[10.5px]">Sem chave</span>
                    )}
                  </span>
                  <span className="mt-1 block text-[12.5px] leading-relaxed text-muted">{p.description}</span>
                  {!isLocal && !p.configured && (
                    <span className="mt-2 block font-mono text-[11px] text-faint">Para ativar, defina {p.keyEnv} nas variáveis de ambiente do servidor e reinicie.</span>
                  )}
                  {!isLocal && p.configured && (
                    <span className="mt-2 block font-mono text-[11px] text-faint">modelo padrão: {p.defaultModel}</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-4">
          <label htmlFor="default-model" className="label">Modelo personalizado (opcional)</label>
          <input
            id="default-model"
            type="text"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            maxLength={140}
            disabled={profile === 'eidra-local'}
            placeholder={resolved && resolved.kind !== 'local' ? resolved.defaultModel : 'O EIDRA Local usa eidra-local-1'}
            className="field font-mono text-[13px] disabled:opacity-50"
          />
          <p className="mt-2 text-[11.5px] leading-relaxed text-faint">
            {profile === 'eidra-local'
              ? 'O motor local não usa nome de modelo externo.'
              : 'Deixe vazio para usar o modelo padrão do provedor. O nome precisa existir na conta do provedor escolhido.'}
          </p>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-white/[0.02] px-4 py-3 text-[12.5px]">
          <Cpu size={14} className="text-signal" />
          <span className="text-muted">Como vai responder agora:</span>
          <span className="font-medium text-ink">{effectiveName}</span>
          <span className="font-mono text-[11.5px] text-faint">· {effectiveModel}</span>
          {localOnly && <span className="text-faint">(nenhum provedor externo configurado)</span>}
        </div>
      </section>

      {/* Comportamento */}
      <section className="panel p-5">
        <h2 className="text-[15px] font-medium text-white">Comportamento</h2>
        <p className="mt-1 text-[12.5px] text-muted">Ajusta o estilo das respostas nos provedores externos e a profundidade esperada.</p>

        <div className="mt-4">
          <p className="label">Estilo de resposta</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {RESPONSE_STYLES.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStyle(s.id)}
                aria-pressed={style === s.id}
                className={`rounded-2xl border p-3.5 text-left transition-colors ${style === s.id ? 'border-signal/45 bg-signal/[0.055]' : 'border-line bg-white/[0.02] hover:border-line2'}`}
              >
                <span className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-ink">{s.label}</span>
                  {style === s.id && <Check size={14} className="text-signal" />}
                </span>
                <span className="mt-1 block text-[11.5px] leading-relaxed text-faint">{s.hint}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="mt-5">
          <div className="flex items-center justify-between">
            <label htmlFor="temperature" className="label !mb-0">Temperatura</label>
            <span className="font-mono text-[12px] text-signal">{temperature.toFixed(2)}</span>
          </div>
          <input
            id="temperature"
            type="range"
            min={0}
            max={1.5}
            step={0.05}
            value={temperature}
            onChange={(e) => setTemperature(Number(e.target.value))}
            className="mt-2.5 w-full accent-[var(--color-signal)]"
          />
          <div className="mt-1 flex justify-between text-[11px] text-faint">
            <span>0 · mais previsível</span>
            <span>0,7 · equilibrado</span>
            <span>1,5 · mais exploratório</span>
          </div>
        </div>
      </section>

      {/* Memória e custo */}
      <section className="panel p-5">
        <h2 className="text-[15px] font-medium text-white">Memória e custo</h2>
        <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <Sparkles size={16} className="mt-0.5 shrink-0 text-violet" />
            <div>
              <p className="text-[13.5px] font-medium text-ink">Usar memórias relevantes nas respostas</p>
              <p className="mt-1 max-w-xl text-[12.5px] leading-relaxed text-muted">Quando desligado, nenhuma memória é recuperada automaticamente. Itens guardados continuam disponíveis em Memória, e /lembrar continua funcionando como comando explícito.</p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={memoryEnabled}
            aria-label="Ativar ou desativar uso de memórias"
            onClick={() => setMemoryEnabled((v) => !v)}
            className={`relative h-7 w-12 shrink-0 rounded-full border transition-colors ${memoryEnabled ? 'border-signal/40 bg-signal/80' : 'border-line bg-white/[0.07]'}`}
          >
            <span className={`absolute top-1/2 h-5 w-5 -translate-y-1/2 rounded-full bg-white shadow transition-all ${memoryEnabled ? 'left-[26px]' : 'left-1'}`} />
          </button>
        </div>

        <div className="mt-5 border-t border-line pt-4">
          <label htmlFor="token-limit" className="label">Limite diário de tokens externos</label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="token-limit"
              type="number"
              min={1000}
              max={50_000_000}
              step={1000}
              value={tokenLimit}
              onChange={(e) => setTokenLimit(e.target.value)}
              className="field !w-[190px] font-mono text-[13px]"
            />
            <span className="text-[12px] text-faint">tokens por dia (entrada + saída)</span>
          </div>
          <p className="mt-2 text-[11.5px] leading-relaxed text-faint">
            Ao atingir o limite, a EIDRA para de chamar provedores externos e passa a responder com o motor local, sem custo. O contador zera a cada dia (UTC). O motor local não consome tokens.
          </p>
        </div>
      </section>

      {saved && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-signal/25 bg-signal/[0.06] px-4 py-3 text-[12.5px] leading-relaxed text-[#dff5b5]" role="status">
          <Check size={14} className="mt-0.5 shrink-0 text-signal" />
          {saved}
        </div>
      )}
      {error && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-rose/25 bg-rose/[0.08] px-4 py-3 text-[12.5px] leading-relaxed text-[#ffb3bc]" role="alert">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          {error}
        </div>
      )}

      <div className="flex items-center justify-end gap-3">
        <button type="submit" disabled={saving} className="btn btn-primary px-5">
          {saving ? <Loader2 size={15} className="spin" /> : <Save size={15} />}
          {saving ? 'Salvando...' : 'Salvar configurações'}
        </button>
      </div>
    </form>
  );
}
