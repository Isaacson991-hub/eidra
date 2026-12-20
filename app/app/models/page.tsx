import type { Metadata } from 'next';
import { Cpu, KeyRound, ShieldCheck, Terminal } from 'lucide-react';
import { ModelsForm, type ModelsSettings } from '@/components/ModelsForm';
import { requireUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { compactNumber } from '@/lib/format';
import { getPanelView, refreshLocalRuntime, resolveSelection } from '@/lib/intelligence';
import { getSettings, getTodayTokens } from '@/lib/store';

export const metadata: Metadata = { title: 'Modelos' };
export const dynamic = 'force-dynamic';

const PROFILE_NAMES: Record<string, string> = {
  'eidra-local': 'EIDRA Local',
  local: 'EIDRA Local',
  openai: 'OpenAI (legado)',
  anthropic: 'Anthropic (legado)',
  groq: 'Groq',
  gemini: 'Gemini',
  openrouter: 'OpenRouter',
  auto: 'Automático',
};

const ENV_NAMES: Record<string, string> = {
  groq: 'GROQ_API_KEY',
  gemini: 'GEMINI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
};

export default async function ModelsPage() {
  const user = await requireUser();
  const settings = getSettings(user.id);
  const todayTokens = getTodayTokens(user.id);
  const selection = resolveSelection(settings);
  await refreshLocalRuntime();
  const panel = getPanelView();
  const providers = panel.providers;

  const initialSettings: ModelsSettings = {
    default_profile: selection.profile,
    default_model: selection.model ?? '',
    temperature: settings.temperature,
    response_style: settings.response_style,
    memory_enabled: Boolean(settings.memory_enabled),
    daily_token_limit: settings.daily_token_limit,
  };

  const usage = getDb()
    .prepare(
      `SELECT profile, model, SUM(tokens_in) AS tokens_in, SUM(tokens_out) AS tokens_out, SUM(requests) AS requests
       FROM usage WHERE user_id = ? GROUP BY profile, model ORDER BY SUM(tokens_in + tokens_out) DESC LIMIT 20`,
    )
    .all(user.id) as { profile: string; model: string; tokens_in: number; tokens_out: number; requests: number }[];
  const totalTokens = usage.reduce((acc, row) => acc + row.tokens_in + row.tokens_out, 0);
  const totalRequests = usage.reduce((acc, row) => acc + row.requests, 0);
  const configuredCount = providers.filter((p) => p.id !== 'local' && p.configured).length;

  return (
    <div className="page-wrap">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Modelos e consumo</p>
          <h1 className="mt-2 text-[30px] font-medium leading-tight tracking-[-0.035em] text-white sm:text-[36px]">Seu motor, suas regras.</h1>
          <p className="mt-1.5 max-w-2xl text-[14px] leading-relaxed text-muted">
            A infraestrutura Multi-Provider escolhe entre o EIDRA Local (modelo generativo próprio em llama.cpp) e os provedores externos gratuitos Groq, Gemini e OpenRouter por tarefa, complexidade, disponibilidade, limites gratuitos, recursos e latência. As chaves ficam apenas no servidor, em variáveis de ambiente.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="chip"><Cpu size={12} /> {providers.length} motores disponíveis</span>
          <span className="chip"><KeyRound size={12} /> {configuredCount} provedor(es) externo(s) configurado(s)</span>
          <span className="chip"><ShieldCheck size={12} /> somente modelos gratuitos</span>
        </div>
      </div>

      <div className="mt-7 grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        <div className="min-w-0">
          <ModelsForm initialSettings={initialSettings} panel={panel} />
        </div>

        <aside className="min-w-0 space-y-5">
          {/* Consumo */}
          <section className="panel p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-medium text-white">Consumo de tokens</h2>
                <p className="mt-0.5 text-[12px] text-faint">Total registrado nesta instalação</p>
              </div>
              <span className="chip">{compactNumber(totalTokens)} tokens</span>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl border border-line bg-white/[0.02] px-2 py-3">
                <p className="text-[19px] font-medium leading-none text-white">{compactNumber(todayTokens)}</p>
                <p className="mt-1.5 text-[10.5px] text-faint">hoje</p>
              </div>
              <div className="rounded-xl border border-line bg-white/[0.02] px-2 py-3">
                <p className="text-[19px] font-medium leading-none text-white">{compactNumber(totalTokens)}</p>
                <p className="mt-1.5 text-[10.5px] text-faint">acumulado</p>
              </div>
              <div className="rounded-xl border border-line bg-white/[0.02] px-2 py-3">
                <p className="text-[19px] font-medium leading-none text-white">{totalRequests}</p>
                <p className="mt-1.5 text-[10.5px] text-faint">requisições</p>
              </div>
            </div>

            {usage.length === 0 ? (
              <p className="mt-4 rounded-2xl border border-dashed border-line px-4 py-5 text-[12.5px] leading-relaxed text-faint">
                Nenhum token externo consumido ainda. O EIDRA Local responde sem custo. O consumo aparece aqui quando um provedor externo é usado.
              </p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-[12px]">
                  <thead>
                    <tr className="border-b border-line text-[10.5px] uppercase tracking-[0.1em] text-faint">
                      <th className="py-2 pr-3 font-medium">Motor · modelo</th>
                      <th className="px-2 py-2 text-right font-medium">Req.</th>
                      <th className="py-2 pl-2 text-right font-medium">Tokens</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usage.map((row) => (
                      <tr key={`${row.profile}-${row.model}`} className="border-b border-line/60 last:border-0">
                        <td className="py-2.5 pr-3">
                          <p className="font-medium text-ink">{PROFILE_NAMES[row.profile] ?? row.profile}</p>
                          <p className="truncate font-mono text-[10.5px] text-faint">{row.model}</p>
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono text-muted">{row.requests}</td>
                        <td className="py-2.5 pl-2 text-right font-mono text-muted">{(row.tokens_in + row.tokens_out).toLocaleString('pt-BR')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-4 border-t border-line pt-3 text-[11.5px] leading-relaxed text-faint">
              Tokens são estimados pelo provedor quando disponível, ou por caracteres da mensagem. Custos em dinheiro dependem da tabela de preços de cada provedor e não são calculados aqui.
            </p>
          </section>

          {/* Como configurar */}
          <section className="panel p-5">
            <h2 className="flex items-center gap-2 text-[15px] font-medium text-white"><Terminal size={15} className="text-signal" /> Conectar provedores</h2>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
              Defina as chaves nas variáveis de ambiente do servidor (nunca no banco nem no navegador) e reinicie a aplicação. Depois, use o painel acima para testar cada conexão.
            </p>
            <div className="mt-4 space-y-2">
              {providers.filter((p) => p.id !== 'local').map((p) => (
                <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-white/[0.02] px-3 py-2.5">
                  <span className="text-[12.5px] text-ink">{p.name}</span>
                  <span className="flex flex-wrap items-center gap-1.5">
                    <code className="rounded-md border border-line bg-black/30 px-1.5 py-0.5 font-mono text-[10.5px] text-muted">{ENV_NAMES[p.id]}</code>
                    <span className={`chip !py-0.5 text-[10px] ${p.configured ? 'border-signal/25 text-signal' : ''}`}>{p.configured ? 'ok' : 'pendente'}</span>
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-4 rounded-xl border border-line bg-white/[0.02] p-3.5">
              <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-faint">EIDRA Local (modelo próprio)</p>
              <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
                O modelo é executado no servidor por <code className="font-mono text-[11px] text-signal">llama-server</code>. Nenhuma chave de API é necessária. Inicie com <code className="font-mono text-[11px] text-signal">npm run local:start</code>.
              </p>
              <ul className="mt-2 space-y-1.5 text-[12px] leading-relaxed text-muted">
                <li><code className="font-mono text-[11px] text-signal">EIDRA_LOCAL_URL</code> — endpoint do runtime (padrão: http://127.0.0.1:8080).</li>
                <li><code className="font-mono text-[11px] text-signal">EIDRA_LOCAL_MODEL</code> — alias do modelo no runtime (padrão: eidra-local-1).</li>
                <li><code className="font-mono text-[11px] text-signal">EIDRA_LOCAL_MAX_TOKENS</code> — limite de tokens de saída (padrão: 768).</li>
                <li><code className="font-mono text-[11px] text-signal">EIDRA_LOCAL_MAX_CONCURRENCY</code> — inferências simultâneas (padrão: 1).</li>
                <li><code className="font-mono text-[11px] text-signal">EIDRA_LOCAL_TIMEOUT_MS</code> — tempo limite por geração (padrão: 100000).</li>
                <li><code className="font-mono text-[11px] text-signal">EIDRA_LOCAL_ENABLED</code> — use 0 para desativar o provedor local.</li>
              </ul>
              <p className="mt-2 text-[11px] leading-relaxed text-faint">
                O runtime deve escutar apenas em loopback ou rede privada do servidor. O navegador e o celular falam com a EIDRA; nunca acessam o runtime diretamente.
              </p>
            </div>
            <div className="mt-3 rounded-xl border border-line bg-white/[0.02] p-3.5">
              <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-faint">Opcional</p>
              <ul className="mt-2 space-y-1.5 text-[12px] leading-relaxed text-muted">
                <li><code className="font-mono text-[11px] text-signal">TAVILY_API_KEY</code> — ativa busca web real no módulo Lente (não é usada no modo Local).</li>
                <li><code className="font-mono text-[11px] text-signal">DATABASE_PATH</code> — caminho do banco SQLite (padrão: data/eidra.db).</li>
              </ul>
            </div>
            <p className="mt-4 flex items-start gap-2 text-[11.5px] leading-relaxed text-faint">
              <ShieldCheck size={13} className="mt-0.5 shrink-0 text-signal" />
              O navegador só recebe se uma chave existe e os 4 últimos caracteres. O valor completo nunca sai do servidor e é removido de mensagens de erro. Chaves antigas de OpenAI e Anthropic permanecem no ambiente, mas não são usadas por esta camada.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
