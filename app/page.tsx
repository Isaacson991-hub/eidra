import Link from 'next/link';
import {
  ArrowRight,
  ArrowUpRight,
  Brain,
  Check,
  CircleDot,
  Clock,
  Code,
  Eye,
  FileText,
  Lock,
  ShieldCheck,
  Sparkles,
  Workflow,
} from 'lucide-react';
import { BrandMark, Wordmark } from '@/components/Brand';
import { Icon } from '@/components/Icon';
import { AGENTS, MODULES } from '@/lib/catalog';

export default function LandingPage() {
  return (
    <div className="min-h-screen overflow-hidden bg-bg">
      {/* Fundo */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[900px] overflow-hidden">
        <div className="landing-grid absolute inset-0" />
        <div className="glow-signal absolute -top-40 left-[-10%] h-[560px] w-[560px]" />
        <div className="glow-violet absolute right-[-8%] top-24 h-[520px] w-[520px]" />
        <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-b from-transparent to-bg" />
      </div>

      {/* Header */}
      <header className="relative z-20 mx-auto flex max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
        <Link href="/">
          <Wordmark />
        </Link>
        <nav className="hidden items-center gap-7 text-[13.5px] text-muted md:flex" aria-label="Seções">
          <a href="#fio" className="transition-colors hover:text-ink">Fio de Intenção</a>
          <a href="#modulos" className="transition-colors hover:text-ink">Módulos</a>
          <a href="#memoria" className="transition-colors hover:text-ink">Memória</a>
          <a href="#motor" className="transition-colors hover:text-ink">Motor</a>
        </nav>
        <div className="flex items-center gap-2">
          <Link href="/login" className="btn btn-ghost btn-sm hidden sm:inline-flex">Entrar</Link>
          <Link href="/register" className="btn btn-primary btn-sm">
            Começar
            <ArrowUpRight size={14} />
          </Link>
        </div>
      </header>

      {/* Hero */}
      <section className="relative z-10 mx-auto max-w-6xl px-5 pb-20 pt-10 sm:px-8 sm:pt-16 lg:pb-28 lg:pt-24">
        <div className="grid grid-cols-1 items-center gap-14 lg:grid-cols-[minmax(0,1.02fr)_minmax(0,1fr)] lg:gap-10">
          <div className="min-w-0 animate-fade-up">
            <span className="chip border-signal/25 bg-signal/[0.07] text-signal">
              <span className="h-1.5 w-1.5 rounded-full bg-signal animate-pulse-soft" />
              Inteligência original · da ideia à entrega
            </span>
            <h1 className="mt-6 text-[46px] font-medium leading-[0.98] tracking-[-0.05em] text-white sm:text-[62px] lg:text-[70px]">
              Da intenção
              <br />
              <span className="text-gradient">à execução.</span>
            </h1>
            <p className="mt-6 max-w-[500px] text-[16px] leading-relaxed text-muted sm:text-[17px]">
              A EIDRA não para na conversa. Ela entende o seu objetivo, monta um plano com agentes especializados, pede a sua autorização e transforma o plano em entregas reais — com memória que você controla.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link href="/register" className="btn btn-primary px-5 py-3 text-[15px]">
                Começar agora
                <ArrowRight size={17} />
              </Link>
              <a href="#fio" className="btn btn-ghost px-5 py-3 text-[15px]">
                Ver o Fio de Intenção
              </a>
            </div>
            <div className="mt-7 flex flex-wrap gap-x-5 gap-y-2 text-[12.5px] text-faint">
              <span className="inline-flex items-center gap-1.5"><Check size={13} className="text-signal" /> Motor local incluído</span>
              <span className="inline-flex items-center gap-1.5"><Check size={13} className="text-signal" /> 9 módulos independentes</span>
              <span className="inline-flex items-center gap-1.5"><Check size={13} className="text-signal" /> Dados no seu servidor</span>
            </div>
          </div>

          {/* Visual: thread em andamento */}
          <div className="relative min-w-0 max-w-full animate-fade-up delay-2">
            <div className="glow-teal absolute -inset-10" />
            <div className="panel relative overflow-hidden p-4 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)] sm:p-5">
              <div className="flex items-center justify-between border-b border-line pb-3.5">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-white/15" />
                  <span className="h-2 w-2 rounded-full bg-white/15" />
                  <span className="h-2 w-2 rounded-full bg-signal/70" />
                  <span className="ml-2 font-mono text-[11px] text-faint">fio · fi-7c2a</span>
                </div>
                <span className="chip border-signal/25 text-signal"><CircleDot size={11} /> em andamento</span>
              </div>

              <div className="mt-4 rounded-2xl border border-line bg-white/[0.025] p-4">
                <p className="text-[10.5px] uppercase tracking-[0.15em] text-faint">Intenção</p>
                <p className="mt-1.5 text-[14px] leading-relaxed text-ink">
                  “Quero validar uma ideia de app de finanças para freelancers e ter algo para mostrar a potenciais usuários.”
                </p>
              </div>

              <div className="relative mt-4 space-y-2.5 pl-1">
                {[
                  { agent: 'Estrategista', task: 'Decompor a intenção', icon: 'Compass', state: 'done', color: '#5fe3cf' },
                  { agent: 'Construtor', task: 'Construir protótipo funcional', icon: 'Hammer', state: 'active', color: '#67b7ff' },
                  { agent: 'Crítico', task: 'Revisar riscos e qualidade', icon: 'ShieldCheck', state: 'waiting', color: '#ffbf69' },
                ].map((step) => (
                  <div key={step.agent} className={`flex items-center gap-3 rounded-2xl border px-3.5 py-3 transition-colors ${step.state === 'active' ? 'border-signal/30 bg-signal/[0.045]' : 'border-line bg-white/[0.02]'}`}>
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-line bg-white/[0.03]" style={{ color: step.color }}>
                      <Icon name={step.icon} size={16} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[12.5px] font-medium text-ink">{step.agent}</p>
                      <p className="truncate text-[11.5px] text-faint">{step.task}</p>
                    </div>
                    {step.state === 'done' && (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-signal/15 text-signal"><Check size={12} strokeWidth={2.4} /></span>
                    )}
                    {step.state === 'active' && (
                      <span className="inline-flex items-center gap-1 text-[10.5px] text-signal">
                        executando
                        <span className="flex gap-0.5">
                          <span className="h-1 w-1 rounded-full bg-signal animate-blink" />
                          <span className="h-1 w-1 rounded-full bg-signal animate-blink [animation-delay:0.2s]" />
                          <span className="h-1 w-1 rounded-full bg-signal animate-blink [animation-delay:0.4s]" />
                        </span>
                      </span>
                    )}
                    {step.state === 'waiting' && (
                      <span className="chip !py-1 text-[10.5px]"><Lock size={10} /> aguarda autorização</span>
                    )}
                  </div>
                ))}
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-[#070a0e]/80 px-3.5 py-3">
                <div className="flex items-center gap-2 text-[12px] text-muted">
                  <FileText size={14} className="text-teal" />
                  <span className="font-mono text-[11.5px]">prototipo.html</span>
                  <span className="text-faint">· artefato real</span>
                </div>
                <span className="inline-flex items-center gap-1 text-[11.5px] text-faint"><Clock size={12} /> 48 s</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Faixa de princípios */}
      <section className="relative z-10 border-y border-line bg-white/[0.015]">
        <div className="mx-auto grid max-w-6xl grid-cols-2 gap-px px-5 sm:px-8 md:grid-cols-4">
          {[
            ['01', 'Entende a intenção', 'Separa o pedido do objetivo real.'],
            ['02', 'Planeja com agentes', 'Estrategista propõe. Crítico revisa.'],
            ['03', 'Pede autorização', 'Nada de impacto roda sem você.'],
            ['04', 'Entrega e registra', 'Artefatos reais e trilha auditável.'],
          ].map(([n, title, desc]) => (
            <div key={n} className="px-2 py-7 md:px-5">
              <p className="font-mono text-[11px] text-signal">{n}</p>
              <p className="mt-2 text-[14px] font-medium text-ink">{title}</p>
              <p className="mt-1 text-[12.5px] leading-relaxed text-faint">{desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Fio de Intenção */}
      <section id="fio" className="relative z-10 mx-auto max-w-6xl scroll-mt-20 px-5 py-20 sm:px-8 lg:py-28">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-16">
          <div>
            <p className="eyebrow mb-4">O diferencial</p>
            <h2 className="text-[34px] font-medium leading-[1.08] tracking-[-0.04em] text-white sm:text-[42px]">
              Fio de Intenção:
              <br />
              <span className="text-gradient">uma frase vira projeto.</span>
            </h2>
            <p className="mt-5 max-w-md text-[15px] leading-relaxed text-muted">
              A maioria das IAs devolve texto. A EIDRA devolve um caminho com começo, meio e fim — e executa junto com você.
            </p>
            <div className="mt-8 space-y-6">
              {[
                ['Você descreve o resultado', 'Em linguagem natural. Sem formulário, sem prompt perfeito. A EIDRA identifica o domínio e as restrições.'],
                ['Um conselho de agentes planeja e critica', 'O Estrategista decompõe em etapas verificáveis. O Crítico revê premissas, riscos e ordem antes de qualquer execução.'],
                ['Você autoriza. A EIDRA executa.', 'Etapas de análise rodam direto. O que gera artefato ou impacto espera a sua aprovação. Cada saída fica registrada.'],
              ].map(([title, desc], i) => (
                <div key={title} className="flex gap-4">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-signal/25 bg-signal/[0.07] font-mono text-[11px] text-signal">
                    {i + 1}
                  </div>
                  <div>
                    <h3 className="text-[15px] font-medium text-white">{title}</h3>
                    <p className="mt-1 text-[13.5px] leading-relaxed text-muted">{desc}</p>
                  </div>
                </div>
              ))}
            </div>
            <Link href="/app/threads#novo" className="btn btn-primary mt-9 px-5 py-3">
              Abrir meu primeiro Fio
              <ArrowRight size={16} />
            </Link>
          </div>

          {/* Mock do plano */}
          <div className="panel self-start p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] uppercase tracking-[0.14em] text-faint">Fio de Intenção</p>
                <h3 className="mt-1 text-[19px] font-medium tracking-[-0.02em] text-white">Validar app de finanças para freelancers</h3>
              </div>
              <span className="chip border-teal/25 text-teal"><Workflow size={12} /> Produto digital</span>
            </div>
            <p className="mt-3 text-[13.5px] leading-relaxed text-muted">
              Um caminho de cinco etapas para sair da ideia e chegar a um protótipo funcional revisado: escopo, arquitetura, construção, crítica e entrega.
            </p>

            <div className="mt-6 space-y-2.5">
              {[
                { n: '1', title: 'Definir escopo e critérios de sucesso', agent: 'Estrategista', state: 'done' },
                { n: '2', title: 'Desenhar a arquitetura da solução', agent: 'Construtor', state: 'done' },
                { n: '3', title: 'Construir um protótipo funcional', agent: 'Construtor', state: 'approval' },
                { n: '4', title: 'Revisar riscos e qualidade', agent: 'Crítico', state: 'pending' },
                { n: '5', title: 'Preparar entrega e próximos passos', agent: 'Executor', state: 'pending' },
              ].map((step) => (
                <div
                  key={step.n}
                  className={`flex items-center gap-3 rounded-2xl border px-3.5 py-3 ${
                    step.state === 'approval' ? 'border-signal/30 bg-signal/[0.045]' : 'border-line bg-white/[0.02]'
                  }`}
                >
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-[10.5px] ${step.state === 'done' ? 'bg-signal/15 text-signal' : 'border border-line text-faint'}`}>
                    {step.state === 'done' ? <Check size={12} strokeWidth={2.4} /> : step.n}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-ink">{step.title}</p>
                    <p className="text-[11.5px] text-faint">{step.agent}</p>
                  </div>
                  {step.state === 'done' && <span className="text-[11px] text-signal">concluída</span>}
                  {step.state === 'approval' && <span className="chip border-signal/30 !py-1 text-[10.5px] text-signal"><Lock size={10} /> aprovar</span>}
                  {step.state === 'pending' && <span className="text-[11px] text-faint">pendente</span>}
                </div>
              ))}
            </div>

            <div className="mt-5 grid gap-2 sm:grid-cols-2">
              <div className="rounded-2xl border border-line bg-white/[0.02] p-3.5">
                <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.12em] text-faint"><ShieldCheck size={12} /> Riscos mapeados</p>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">Escopo grande demais; protótipo não substitui backend real; requisitos implícitos.</p>
              </div>
              <div className="rounded-2xl border border-line bg-white/[0.02] p-3.5">
                <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.12em] text-faint"><Sparkles size={12} /> Entrega da etapa 3</p>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">Página HTML funcional, salva em Arquivos, pronta para abrir e testar.</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Módulos */}
      <section id="modulos" className="relative z-10 scroll-mt-20 border-t border-line bg-white/[0.012] py-20 lg:py-28">
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <div className="max-w-2xl">
            <p className="eyebrow mb-4">Sistema multifuncional</p>
            <h2 className="text-[34px] font-medium leading-[1.08] tracking-[-0.04em] text-white sm:text-[42px]">
              Nove módulos. <span className="text-muted">Uma só inteligência.</span>
            </h2>
            <p className="mt-4 text-[15px] leading-relaxed text-muted">
              Cada módulo tem um papel, um agente responsável e um jeito próprio de trabalhar. Você escolhe o ponto de entrada; a EIDRA cuida da orquestração.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {MODULES.map((mod, i) => (
              <div key={mod.id} className={`panel-flat group p-5 transition-colors hover:border-line2 animate-fade-up delay-${Math.min(i % 4, 4)}`}>
                <div className="flex items-center justify-between">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-line" style={{ color: mod.accent, background: `${mod.accent}12` }}>
                    <Icon name={mod.icon} size={18} />
                  </div>
                  <span className="font-mono text-[10.5px] text-faint">{String(i + 1).padStart(2, '0')}</span>
                </div>
                <h3 className="mt-4 text-[16px] font-medium text-white">{mod.name}</h3>
                <p className="text-[11px] font-medium uppercase tracking-[0.12em]" style={{ color: mod.accent }}>{mod.role}</p>
                <p className="mt-2 text-[13px] leading-relaxed text-muted">{mod.description}</p>
              </div>
            ))}
          </div>

          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-[12.5px] text-faint">
            <span className="inline-flex items-center gap-1.5"><Code size={13} /> Forja revisa código</span>
            <span className="inline-flex items-center gap-1.5"><Eye size={13} /> Mirada lê imagens com provedores de visão</span>
            <span className="inline-flex items-center gap-1.5"><FileText size={13} /> Tear lê CSV localmente</span>
          </div>
        </div>
      </section>

      {/* Memória */}
      <section id="memoria" className="relative z-10 mx-auto max-w-6xl scroll-mt-20 px-5 py-20 sm:px-8 lg:py-28">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-16">
          <div>
            <p className="eyebrow mb-4">Memória inteligente</p>
            <h2 className="text-[34px] font-medium leading-[1.08] tracking-[-0.04em] text-white sm:text-[42px]">
              Lembra do que importa.
              <br />
              <span className="text-gradient">Esquece o que você pedir.</span>
            </h2>
            <p className="mt-5 text-[15px] leading-relaxed text-muted">
              Nada é guardado sem a sua autorização. Você vê cada memória, desativa o que não quer mais, apaga itens ou exporta tudo em JSON.
            </p>
            <ul className="mt-7 space-y-3 text-[13.5px] text-muted">
              <li className="flex items-start gap-2.5"><Lock size={15} className="mt-0.5 shrink-0 text-signal" /> Botão de desligar memória nas configurações</li>
              <li className="flex items-start gap-2.5"><Lock size={15} className="mt-0.5 shrink-0 text-signal" /> Exclusão imediata e registro em Auditoria</li>
              <li className="flex items-start gap-2.5"><Lock size={15} className="mt-0.5 shrink-0 text-signal" /> Sem treinamento de modelos com os seus dados</li>
            </ul>
          </div>
          <div className="space-y-3">
            {[
              { icon: 'Clock', title: 'Curto prazo', tag: 'Contexto', text: 'As últimas mensagens da conversa atual. Usada para manter coerência e não repetir o que já foi dito.', accent: '#c7f86a' },
              { icon: 'Brain', title: 'Longo prazo', tag: 'Autorizado', text: 'Preferências, projetos e contexto que você guarda com /lembrar ou na página Memória. Fica no seu banco.', accent: '#9b8cff' },
              { icon: 'Workflow', title: 'Contextual', tag: 'Recuperação', text: 'A cada pergunta, a EIDRA busca apenas as memórias ativas que têm relação com o assunto. O resto não entra no prompt.', accent: '#5fe3cf' },
            ].map((layer) => (
              <div key={layer.title} className="panel-flat flex items-start gap-4 p-5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-line" style={{ color: layer.accent, background: `${layer.accent}10` }}>
                  <Icon name={layer.icon} size={19} />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[15px] font-medium text-white">{layer.title}</h3>
                    <span className="chip !py-0.5 text-[10.5px]">{layer.tag}</span>
                  </div>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">{layer.text}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Motor / provedores */}
      <section id="motor" className="relative z-10 scroll-mt-20 border-t border-line bg-white/[0.012] py-20 lg:py-28">
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-16">
            <div>
              <p className="eyebrow mb-4">Arquitetura de modelos</p>
              <h2 className="text-[34px] font-medium leading-[1.08] tracking-[-0.04em] text-white sm:text-[42px]">
                Não depende de <span className="text-muted">um único modelo.</span>
              </h2>
              <p className="mt-5 text-[15px] leading-relaxed text-muted">
                Comece com o motor local, que já resolve cálculo, CSV, revisão de código, planos e protótipos sem custo. Quando quiser geração livre, conecte um provedor compatível por variável de ambiente. A EIDRA mostra sempre qual motor respondeu.
              </p>
              <div className="mt-7 flex flex-wrap gap-2">
                {['EIDRA Local', 'OpenAI', 'Anthropic', 'Groq', 'OpenRouter'].map((p) => (
                  <span key={p} className={`chip ${p === 'EIDRA Local' ? 'border-signal/30 text-signal' : 'text-muted'}`}>{p}</span>
                ))}
              </div>
              <Link href="/register" className="btn btn-ghost mt-8">
                Testar sem configurar chave
                <ArrowRight size={15} />
              </Link>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {[
                { icon: Code, title: 'Forja local', text: 'Encontra eval, XSS, segredo embutido, SQL concatenado, comparação fraca e mais, com linha e prioridade.' },
                { icon: Workflow, title: 'Planos executáveis', text: 'Gera protótipo HTML, API Node.js sem dependências, script Python de análise e rascunhos em Markdown.' },
                { icon: FileText, title: 'Leitura tabular', text: 'CSV, TSV e JSON: linhas, colunas, vazios, soma, média, mínimo, máximo e categorias mais frequentes.' },
                { icon: Brain, title: 'Busca com fontes', text: 'O módulo Lente pode consultar a web via Tavily e citar as fontes usadas. Sem chave, ele diz que não buscou.' },
              ].map((feature) => (
                <div key={feature.title} className="panel-flat p-5">
                  <feature.icon size={18} className="text-signal" />
                  <h3 className="mt-3 text-[14.5px] font-medium text-white">{feature.title}</h3>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{feature.text}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Agentes */}
      <section className="relative z-10 mx-auto max-w-6xl px-5 py-20 sm:px-8 lg:py-24">
        <div className="panel relative overflow-hidden p-7 sm:p-10">
          <div className="glow-signal absolute -right-20 -top-24 h-72 w-72" />
          <div className="relative grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:items-center">
            <div>
              <p className="eyebrow mb-3">Conselho de agentes</p>
              <h2 className="text-[28px] font-medium leading-[1.1] tracking-[-0.035em] text-white sm:text-[34px]">
                Especialistas que discordam entre si — para você não concordar sozinho.
              </h2>
              <p className="mt-4 text-[14px] leading-relaxed text-muted">
                Cada agente tem um papel definido. O Crítico existe para apontar o que o Estrategista esqueceu e o que o Construtor simplificou demais.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {AGENTS.map((agent) => (
                <div key={agent.id} className="rounded-2xl border border-line bg-white/[0.025] p-3.5">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full" style={{ background: agent.accent }} />
                    <p className="text-[12.5px] font-medium text-ink">{agent.name}</p>
                  </div>
                  <p className="mt-1 text-[11px] text-faint">{agent.role}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* CTA final */}
      <section className="relative z-10 mx-auto max-w-6xl px-5 pb-20 sm:px-8">
        <div className="relative overflow-hidden rounded-[28px] border border-signal/20 bg-gradient-to-br from-signal/[0.12] via-teal/[0.05] to-violet/[0.1] px-6 py-14 text-center sm:px-12">
          <div className="glow-signal absolute -top-24 left-1/2 h-72 w-72 -translate-x-1/2" />
          <BrandMark size={38} className="relative mx-auto" />
          <h2 className="relative mt-5 text-[34px] font-medium leading-[1.05] tracking-[-0.04em] text-white sm:text-[46px]">
            Qual é a sua próxima intenção?
          </h2>
          <p className="relative mx-auto mt-4 max-w-lg text-[15px] leading-relaxed text-muted">
            Crie sua conta e transforme uma frase em um plano executável em menos de um minuto.
          </p>
          <div className="relative mt-8 flex flex-wrap justify-center gap-3">
            <Link href="/register" className="btn btn-primary px-6 py-3 text-[15px]">
              Começar agora
              <ArrowRight size={17} />
            </Link>
            <Link href="/login" className="btn btn-ghost px-6 py-3 text-[15px]">
              Já tenho conta
            </Link>
          </div>
        </div>
      </section>

      <footer className="relative z-10 border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-5 py-7 text-[12.5px] text-faint sm:flex-row sm:px-8">
          <div className="flex items-center gap-2">
            <BrandMark size={18} />
            <span>EIDRA · ideia em ação</span>
          </div>
          <p>Inteligência artificial original. Não é afiliada a nenhum fornecedor de modelos.</p>
        </div>
      </footer>
    </div>
  );
}
