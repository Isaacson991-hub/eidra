'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AlertTriangle, Check, Cpu, Loader2, Play, Save, ShieldCheck, Sparkles } from 'lucide-react';
import { RESPONSE_STYLES } from '@/lib/catalog';

export interface PanelModel {
  id: string;
  label: string;
  capabilities: {
    streaming: boolean;
    tools: boolean;
    json: boolean;
    vision: boolean;
    audio: boolean;
    maxContext: number;
    maxOutput: number;
  };
}

export interface PanelProvider {
  id: 'local' | 'groq' | 'gemini' | 'openrouter';
  name: string;
  configured: boolean;
  keyHint: string | null;
  status: 'ok' | 'degraded' | 'rate_limited' | 'error' | 'untested' | 'missing_key';
  available: boolean;
  activeModel: string;
  activeModelLabel: string;
  lastTest: { at: string; ok: boolean; latencyMs: number | null; error: string | null } | null;
  avgLatencyMs: number | null;
  lastLatencyMs: number | null;
  recentErrors: { at: string; code: string; message: string; status?: number }[];
  usage: { calls: number; successes: number; failures: number; promptTokens: number; completionTokens: number; totalTokens: number };
  limits: {
    limitRequests?: number;
    remainingRequests?: number;
    limitTokens?: number;
    remainingTokens?: number;
    dailyFreeRemaining?: number;
    dailyFreeLimit?: number;
    note?: string;
  } | null;
  cooldownMsRemaining: number;
  freeOnly: boolean;
  models: PanelModel[];
  notes: string | null;
  runtime?: {
    runtime: string;
    state: 'ok' | 'loading' | 'unavailable' | 'unknown';
    baseUrl: string;
    enabled: boolean;
    loadedModel: string | null;
    modelAlias: string | null;
    version: string | null;
    contextSize: number | null;
    totalSlots: number | null;
    maxConcurrency: number;
    maxTokens: number;
    timeoutMs: number;
    temperature: number | null;
    memoryUsedMb: number | null;
    tokensPerSecond: number | null;
    promptTokensPerSecond: number | null;
    lastGeneration: {
      at: string;
      latencyMs: number;
      promptTokens: number;
      completionTokens: number;
      totalTokens: number;
      tokensPerSecond: number | null;
      promptTokensPerSecond: number | null;
      finishReason: string | null;
    } | null;
    lastProbeAt: string | null;
    lastProbeOk: boolean | null;
    lastProbeError: string | null;
    apiKeyConfigured: boolean;
  } | null;
}

export interface PanelView {
  generatedAt: string;
  policy: { freeOnly: boolean; autoPaidModels: boolean; fallbackToPaid: boolean };
  providers: PanelProvider[];
}

export interface ModelsSettings {
  default_profile: string;
  default_model: string;
  temperature: number;
  response_style: string;
  memory_enabled: boolean;
  daily_token_limit: number;
}

const STATUS_LABELS: Record<string, string> = {
  ok: 'Disponível',
  degraded: 'Instável',
  rate_limited: 'Em espera (429)',
  error: 'Com erro',
  untested: 'Não testado',
  missing_key: 'Sem chave',
};

const ENV_NAMES: Record<string, string> = {
  groq: 'GROQ_API_KEY',
  gemini: 'GEMINI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
};

function profileIdFor(providerId: string): string {
  return providerId === 'local' ? 'eidra-local' : providerId;
}

function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function ModelsForm({ initialSettings, panel: initialPanel }: { initialSettings: ModelsSettings; panel: PanelView }) {
  const router = useRouter();
  const [profile, setProfile] = useState(initialSettings.default_profile);
  const [model, setModel] = useState(initialSettings.default_model);
  const [temperature, setTemperature] = useState(initialSettings.temperature);
  const [style, setStyle] = useState(initialSettings.response_style);
  const [memoryEnabled, setMemoryEnabled] = useState(initialSettings.memory_enabled);
  const [tokenLimit, setTokenLimit] = useState(String(initialSettings.daily_token_limit));
  const [panel, setPanel] = useState(initialPanel);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [testNote, setTestNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [genNote, setGenNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');

  const selectedProvider = profile === 'auto' || profile === 'eidra-local'
    ? null
    : panel.providers.find((p) => profileIdFor(p.id) === profile) ?? null;
  const configuredExternal = panel.providers.filter((p) => p.id !== 'local' && p.configured);
  const localOnly = configuredExternal.length === 0;

  function chooseProfile(id: string) {
    setProfile(id);
    setModel('');
    setSaved('');
    setTestNote(null);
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

  async function testLocalGeneration() {
    if (generating || testingId) return;
    setGenerating(true);
    setGenNote(null);
    setSaved('');
    try {
      const res = await fetch('/api/providers/local/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as {
        error?: string;
        result?: { ok: boolean; latencyMs: number | null; model: string; error?: string; replyPreview?: string };
        panel?: PanelView;
      };
      if (!res.ok || !data.result) {
        setGenNote({ ok: false, text: data.error ?? 'Não foi possível gerar agora.' });
      } else {
        if (data.panel) setPanel(data.panel);
        const r = data.result;
        setGenNote({
          ok: r.ok,
          text: r.ok
            ? `Geração real OK em ${r.latencyMs ?? 0} ms (${r.model})${r.replyPreview ? `: “${r.replyPreview}”` : ''}`
            : `Falhou: ${r.error ?? 'erro sem detalhe'}.`,
        });
        router.refresh();
      }
    } catch {
      setGenNote({ ok: false, text: 'Sem conexão com o servidor. Tente novamente.' });
    } finally {
      setGenerating(false);
    }
  }

  async function testProvider(provider: PanelProvider) {
    if (testingId) return;
    setTestingId(provider.id);
    setTestNote(null);
    setSaved('');
    try {
      const res = await fetch(`/api/providers/${provider.id}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(provider.id === 'local' ? {} : { model: provider.activeModel }),
      });
      const data = (await res.json()) as {
        error?: string;
        result?: { ok: boolean; latencyMs: number | null; model: string; error?: string; replyPreview?: string };
        panel?: PanelView;
      };
      if (!res.ok || !data.result) {
        setTestNote({ ok: false, text: data.error ?? 'Não foi possível testar agora.' });
      } else {
        if (data.panel) setPanel(data.panel);
        const r = data.result;
        setTestNote({
          ok: r.ok,
          text: r.ok
            ? `${provider.name}: conexão e autenticação OK com ${r.model}${r.latencyMs !== null ? ` em ${r.latencyMs} ms` : ''}.`
            : `${provider.name}: falhou (${r.error ?? 'erro sem detalhe'}).`,
        });
        router.refresh();
      }
    } catch {
      setTestNote({ ok: false, text: 'Sem conexão com o servidor. Tente novamente.' });
    } finally {
      setTestingId(null);
    }
  }

  return (
    <div className="space-y-5">
      <form onSubmit={save} className="space-y-5">
        {/* Motor */}
        <section className="panel p-5">
          <div className="mb-4">
            <h2 className="text-[15px] font-medium text-white">Motor padrão</h2>
            <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
              A EIDRA roteia cada tarefa por provedor, complexidade, disponibilidade, limites gratuitos, recursos e latência. Nenhum modelo pago é usado automaticamente nem em fallback.
            </p>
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
                  Usa o roteador inteligente: escolhe o melhor provedor gratuito disponível para a tarefa e faz fallback para outro provedor gratuito ou para o EIDRA Local. Hoje há <span className="text-ink">{configuredExternal.length} provedor(es) externo(s)</span> configurado(s).
                </span>
              </span>
            </button>

            {panel.providers.map((p) => {
              const pid = profileIdFor(p.id);
              const isLocal = p.id === 'local';
              const selectable = isLocal || p.configured;
              const active = profile === pid;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => selectable && chooseProfile(pid)}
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
                        <span className={`chip !py-0.5 text-[10.5px] ${p.runtime?.state === 'ok' ? 'border-teal/25 text-teal' : p.runtime?.state === 'loading' || p.runtime?.state === 'unavailable' ? 'border-rose/25 text-rose' : 'border-line2 text-muted'}`}>
                          {p.runtime?.state === 'ok'
                            ? 'Runtime ativo · 0 tokens'
                            : p.runtime?.state === 'loading'
                              ? 'Carregando modelo'
                              : p.runtime?.state === 'unavailable'
                                ? 'Runtime indisponível'
                                : 'Modelo local · 0 tokens'}
                        </span>
                      ) : p.configured ? (
                        <span className="chip !py-0.5 border-signal/25 text-[10.5px] text-signal">Configurado</span>
                      ) : (
                        <span className="chip !py-0.5 text-[10.5px]">Sem chave</span>
                      )}
                      <span className="chip !py-0.5 text-[10.5px]">{STATUS_LABELS[p.status] ?? p.status}</span>
                    </span>
                    <span className="mt-1 block text-[12.5px] leading-relaxed text-muted">
                      {isLocal
                        ? 'Modelo generativo próprio (Qwen2.5 1.5B via llama.cpp) executado no servidor: conversa, módulos, agentes e Fios de Intenção sem chave de API e sem enviar dados para fora. Ferramentas determinísticas auxiliam cálculos e tabelas.'
                        : p.id === 'groq'
                          ? 'Modelos abertos gratuitos com baixa latência (GPT OSS 20B/120B, Qwen 3.8, ALLaM).'
                          : p.id === 'gemini'
                            ? 'Família Gemini Flash gratuita, com visão e contexto longo. Modelos não verificados ficam marcados no catálogo.'
                            : 'Somente modelos :free com preço zero. A cota diária gratuita aparece no painel quando a API informa.'}
                    </span>
                    {!isLocal && !p.configured && (
                      <span className="mt-2 block font-mono text-[11px] text-faint">Para ativar, defina {ENV_NAMES[p.id]} nas variáveis de ambiente do servidor e reinicie.</span>
                    )}
                    {!isLocal && p.configured && (
                      <span className="mt-2 block font-mono text-[11px] text-faint">modelo ativo: {p.activeModel}</span>
                    )}
                    {isLocal && p.runtime && (
                      <span className="mt-2 block font-mono text-[11px] text-faint">
                        runtime: {p.runtime.baseUrl} · modelo carregado: {p.runtime.loadedModel ?? 'desconhecido'}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-4">
            <label htmlFor="default-model" className="label">Modelo manual (opcional)</label>
            <select
              id="default-model"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              disabled={!selectedProvider}
              className="field font-mono text-[13px] disabled:opacity-50"
            >
              <option value="">
                {selectedProvider ? `Padrão do provedor: ${selectedProvider.activeModelLabel} (${selectedProvider.activeModel})` : 'Automático e Local escolhem o modelo sozinhos'}
              </option>
              {selectedProvider?.models.map((m) => (
                <option key={m.id} value={m.id}>{m.label} — {m.id}</option>
              ))}
            </select>
            <p className="mt-2 text-[11.5px] leading-relaxed text-faint">
              {!selectedProvider
                ? 'No modo Automático o roteador escolhe entre o modelo local e os modelos gratuitos externos. No modo Local o modelo é o carregado no runtime local (eidra-local-1).'
                : 'A lista mostra apenas modelos gratuitos do catálogo. O roteador recusa qualquer modelo pago.'}
            </p>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-white/[0.02] px-4 py-3 text-[12.5px]">
            <Cpu size={14} className="text-signal" />
            <span className="text-muted">Como vai responder agora:</span>
            <span className="font-medium text-ink">
              {profile === 'auto' ? 'Automático (roteamento inteligente)' : profile === 'eidra-local' ? 'EIDRA Local' : selectedProvider?.name ?? profile}
            </span>
            <span className="font-mono text-[11.5px] text-faint">
              · {profile === 'eidra-local' ? `eidra-local-1 (${panel.providers.find((p) => p.id === 'local')?.runtime?.loadedModel ?? 'modelo local'})` : profile === 'auto' ? 'modelo gratuito escolhido por tarefa' : model || selectedProvider?.activeModel || 'padrão'}
            </span>
            {localOnly && <span className="text-faint">(nenhum provedor externo configurado)</span>}
          </div>
          <div className="mt-3 flex items-start gap-2 text-[11.5px] leading-relaxed text-faint">
            <ShieldCheck size={13} className="mt-0.5 shrink-0 text-signal" />
            Política ativa: somente modelos gratuitos, sem fallback pago, sem exposição de chaves e sem registrar prompts privados na telemetria.
          </div>
        </section>

        {/* Comportamento */}
        <section className="panel p-5">
          <h2 className="text-[15px] font-medium text-white">Comportamento</h2>
          <p className="mt-1 text-[12.5px] text-muted">Ajusta o estilo das respostas em todos os provedores, inclusive o EIDRA Local, e a profundidade esperada.</p>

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
              Ao atingir o limite, a EIDRA para de chamar provedores externos e passa a responder com o EIDRA Local (modelo local), sem custo nem envio de dados para fora. O contador zera a cada dia (UTC).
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

      {/* Painel de provedores */}
      <section className="panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-medium text-white">Painel de provedores</h2>
            <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
              Status, disponibilidade, último teste, latência média, erros recentes e consumo por provedor. As chaves nunca saem do servidor: só os 4 últimos caracteres aparecem.
            </p>
          </div>
          <span className="chip !py-1 text-[10.5px]">{panel.policy.freeOnly ? 'Somente camada gratuita' : 'Política desconhecida'}</span>
        </div>

        {testNote && (
          <div
            className={`mt-4 flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-[12.5px] leading-relaxed ${testNote.ok ? 'border-signal/25 bg-signal/[0.06] text-[#dff5b5]' : 'border-rose/25 bg-rose/[0.08] text-[#ffb3bc]'}`}
            role="status"
          >
            {testNote.ok ? <Check size={14} className="mt-0.5 shrink-0 text-signal" /> : <AlertTriangle size={14} className="mt-0.5 shrink-0" />}
            {testNote.text}
          </div>
        )}
        {genNote && (
          <div
            className={`mt-2 flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-[12.5px] leading-relaxed ${genNote.ok ? 'border-signal/25 bg-signal/[0.06] text-[#dff5b5]' : 'border-rose/25 bg-rose/[0.08] text-[#ffb3bc]'}`}
            role="status"
          >
            {genNote.ok ? <Check size={14} className="mt-0.5 shrink-0 text-signal" /> : <AlertTriangle size={14} className="mt-0.5 shrink-0" />}
            {genNote.text}
          </div>
        )}

        <div className="mt-4 space-y-3">
          {panel.providers.map((p) => (
            <div key={p.id} className="rounded-2xl border border-line bg-white/[0.02] p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[13.5px] font-medium text-white">{p.name}</h3>
                    <span className={`chip !py-0.5 text-[10.5px] ${p.available ? 'border-signal/25 text-signal' : 'border-rose/25 text-rose'}`}>
                      {p.available ? 'Disponível' : 'Indisponível'}
                    </span>
                    <span className="chip !py-0.5 text-[10.5px]">{STATUS_LABELS[p.status] ?? p.status}</span>
                  </div>
                  <p className="mt-1.5 break-all font-mono text-[11px] text-faint">
                    modelo ativo: {p.activeModel}
                    {p.keyHint ? ` · chave final ${p.keyHint}` : p.id === 'local' ? ' · sem chave' : ''}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => testProvider(p)}
                    disabled={testingId !== null || generating || !p.configured}
                    className="btn btn-ghost btn-sm disabled:opacity-50"
                  >
                    {testingId === p.id ? <Loader2 size={13} className="spin" /> : <Play size={13} />}
                    {testingId === p.id ? 'Testando...' : 'Testar conexão'}
                  </button>
                  {p.id === 'local' && (
                    <button
                      type="button"
                      onClick={testLocalGeneration}
                      disabled={testingId !== null || generating || !p.configured}
                      className="btn btn-ghost btn-sm disabled:opacity-50"
                    >
                      {generating ? <Loader2 size={13} className="spin" /> : <Play size={13} />}
                      {generating ? 'Gerando...' : 'Testar geração'}
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-xl border border-line bg-black/20 px-3 py-2">
                  <p className="text-[10px] uppercase tracking-[0.08em] text-faint">Último teste</p>
                  <p className="mt-0.5 text-[11.5px] text-ink">
                    {p.lastTest ? `${p.lastTest.ok ? 'OK' : 'Falhou'} · ${formatWhen(p.lastTest.at)}` : 'Ainda não testado'}
                  </p>
                  {p.lastTest && !p.lastTest.ok && p.lastTest.error && (
                    <p className="mt-1 line-clamp-2 break-words text-[10.5px] text-rose">{p.lastTest.error}</p>
                  )}
                </div>
                <div className="rounded-xl border border-line bg-black/20 px-3 py-2">
                  <p className="text-[10px] uppercase tracking-[0.08em] text-faint">Latência média</p>
                  <p className="mt-0.5 font-mono text-[11.5px] text-ink">{p.avgLatencyMs !== null ? `${p.avgLatencyMs} ms` : '—'}</p>
                  <p className="text-[10.5px] text-faint">última: {p.lastLatencyMs !== null ? `${p.lastLatencyMs} ms` : '—'}</p>
                </div>
                <div className="rounded-xl border border-line bg-black/20 px-3 py-2">
                  <p className="text-[10px] uppercase tracking-[0.08em] text-faint">Chamadas</p>
                  <p className="mt-0.5 font-mono text-[11.5px] text-ink">{p.usage.calls} ({p.usage.successes} ok / {p.usage.failures} falhas)</p>
                  <p className="text-[10.5px] text-faint">{p.usage.totalTokens.toLocaleString('pt-BR')} tokens</p>
                </div>
                <div className="rounded-xl border border-line bg-black/20 px-3 py-2">
                  <p className="text-[10px] uppercase tracking-[0.08em] text-faint">Limites</p>
                  <p className="mt-0.5 text-[11px] leading-snug text-ink">
                    {p.limits?.dailyFreeRemaining !== undefined || p.limits?.dailyFreeLimit !== undefined
                      ? `Cota grátis: ${p.limits?.dailyFreeRemaining ?? '?'}/${p.limits?.dailyFreeLimit ?? '?'}`
                      : p.limits?.remainingRequests !== undefined
                        ? `Requisições restantes: ${p.limits.remainingRequests}${p.limits.limitRequests !== undefined ? `/${p.limits.limitRequests}` : ''}`
                        : p.limits?.remainingTokens !== undefined
                          ? `Tokens restantes: ${p.limits.remainingTokens}`
                          : 'Sem dados de limite'}
                  </p>
                  {p.cooldownMsRemaining > 0 && (
                    <p className="text-[10.5px] text-rose">Em espera por {Math.ceil(p.cooldownMsRemaining / 1000)} s</p>
                  )}
                </div>
              </div>

              {p.id === 'local' && p.runtime && (
                <div className="mt-3 rounded-xl border border-line bg-black/20 p-3">
                  <p className="text-[10px] uppercase tracking-[0.08em] text-faint">Runtime local ({p.runtime.runtime})</p>
                  <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11.5px] leading-snug sm:grid-cols-3">
                    <p className="text-muted">Estado: <span className="text-ink">{p.runtime.state === 'ok' ? 'pronto' : p.runtime.state === 'loading' ? 'carregando' : p.runtime.state === 'unavailable' ? 'indisponível' : 'não verificado'}</span></p>
                    <p className="break-all text-muted">Modelo: <span className="font-mono text-ink">{p.runtime.loadedModel ?? '—'}</span></p>
                    <p className="text-muted">Alias: <span className="font-mono text-ink">{p.runtime.modelAlias ?? '—'}</span></p>
                    <p className="break-all text-muted">Versão: <span className="font-mono text-ink">{p.runtime.version ?? '—'}</span></p>
                    <p className="text-muted">Contexto máx.: <span className="font-mono text-ink">{p.runtime.contextSize ?? '—'}</span></p>
                    <p className="text-muted">Temperatura: <span className="font-mono text-ink">{p.runtime.temperature !== null ? p.runtime.temperature.toFixed(2) : '—'}</span></p>
                    <p className="text-muted">Tokens/s: <span className="font-mono text-ink">{p.runtime.tokensPerSecond !== null ? p.runtime.tokensPerSecond.toFixed(1) : '—'}</span></p>
                    <p className="text-muted">Prompt tok/s: <span className="font-mono text-ink">{p.runtime.promptTokensPerSecond !== null ? p.runtime.promptTokensPerSecond.toFixed(1) : '—'}</span></p>
                    <p className="text-muted">Limite saída: <span className="font-mono text-ink">{p.runtime.maxTokens} tokens</span></p>
                    <p className="text-muted">Concorrência: <span className="font-mono text-ink">{p.runtime.maxConcurrency}{p.runtime.totalSlots !== null ? ` (slots: ${p.runtime.totalSlots})` : ''}</span></p>
                    <p className="text-muted">Timeout: <span className="font-mono text-ink">{Math.round(p.runtime.timeoutMs / 1000)} s</span></p>
                    <p className="text-muted">Chave interna: <span className="text-ink">{p.runtime.apiKeyConfigured ? 'configurada' : 'não usada'}</span></p>
                    <p className="break-all text-muted sm:col-span-3">Endpoint: <span className="font-mono text-ink">{p.runtime.baseUrl}</span></p>
                  </div>
                  {p.runtime.lastGeneration && (
                    <p className="mt-2 text-[11px] text-faint">
                      Última geração: {p.runtime.lastGeneration.completionTokens} tokens de saída, {p.runtime.lastGeneration.promptTokens} de entrada em {p.runtime.lastGeneration.latencyMs} ms ({formatWhen(p.runtime.lastGeneration.at)}).
                    </p>
                  )}
                  {p.runtime.lastProbeAt && (
                    <p className="mt-1 text-[11px] text-faint">
                      Última verificação de saúde: {p.runtime.lastProbeOk ? 'OK' : 'falhou'} em {formatWhen(p.runtime.lastProbeAt)}{p.runtime.lastProbeError ? ` · ${p.runtime.lastProbeError}` : ''}.
                    </p>
                  )}
                  {p.runtime.memoryUsedMb !== null && (
                    <p className="mt-1 text-[11px] text-faint">Memória informada pelo runtime: {p.runtime.memoryUsedMb} MB.</p>
                  )}
                  {p.runtime.state !== 'ok' && (
                    <p className="mt-2 text-[11px] leading-relaxed text-amber">
                      Inicie o modelo no servidor com <code className="font-mono">npm run local:start</code>. No modo Local, a EIDRA informa a indisponibilidade e não aciona provedores externos.
                    </p>
                  )}
                </div>
              )}
              {p.limits?.note && <p className="mt-2 text-[11px] leading-relaxed text-faint">{p.limits.note}</p>}
              {p.notes && <p className="mt-1.5 text-[11px] leading-relaxed text-faint">{p.notes}</p>}

              {p.recentErrors.length > 0 && (
                <details className="mt-2.5">
                  <summary className="cursor-pointer text-[11.5px] text-muted">Erros recentes ({p.recentErrors.length})</summary>
                  <ul className="mt-2 space-y-1.5">
                    {p.recentErrors.slice(0, 5).map((e, i) => (
                      <li key={`${e.at}-${i}`} className="rounded-lg border border-line bg-black/20 px-2.5 py-1.5 text-[11px] leading-relaxed text-muted">
                        <span className="font-mono text-[10.5px] text-rose">{e.code}{e.status ? ` (${e.status})` : ''}</span>{' '}
                        <span className="text-faint">{formatWhen(e.at)}</span> · {e.message}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
