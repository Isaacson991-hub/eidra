export type ModuleId =
  | 'core'
  | 'forge'
  | 'muse'
  | 'lens'
  | 'loom'
  | 'envoy'
  | 'mnemo'
  | 'sight'
  | 'voice';

export type AgentId =
  | 'nucleo'
  | 'estrategista'
  | 'construtor'
  | 'critico'
  | 'criador'
  | 'pesquisador'
  | 'analista'
  | 'executor'
  | 'curador';

export type StepKind =
  | 'brief'
  | 'architecture'
  | 'code'
  | 'content'
  | 'research'
  | 'data'
  | 'review'
  | 'checklist';

export type ProjectDomain = 'product' | 'content' | 'research' | 'data' | 'automation' | 'general';

export interface ModuleDef {
  id: ModuleId;
  name: string;
  role: string;
  description: string;
  icon: string;
  accent: string;
  agent: AgentId;
  directive: string;
  suggestions: string[];
}

export interface AgentDef {
  id: AgentId;
  name: string;
  role: string;
  description: string;
  icon: string;
  accent: string;
}

export const MODULES: ModuleDef[] = [
  {
    id: 'core',
    name: 'Núcleo',
    role: 'Orquestração',
    description: 'Perguntas abertas, raciocínio e coordenação de tudo.',
    icon: 'Sparkles',
    accent: '#c7f86a',
    agent: 'nucleo',
    directive:
      'Você está no Núcleo. Compreenda a intenção real, decida a profundidade da resposta e proponha o próximo passo concreto.',
    suggestions: [
      'Explique energia de forma simples',
      'Como transformar uma ideia em projeto?',
      'Compare duas opções de carreira',
    ],
  },
  {
    id: 'forge',
    name: 'Forja',
    role: 'Código',
    description: 'Escreve, revisa e depura código com critério de engenharia.',
    icon: 'Code',
    accent: '#5fe3cf',
    agent: 'construtor',
    directive:
      'Você está na Forja. Seja preciso em código, aponte riscos, prefira exemplos executáveis e explique decisões técnicas.',
    suggestions: [
      'Revise este código e encontre problemas',
      'Crie uma API em Node.js',
      'Explique o que é uma função assíncrona',
    ],
  },
  {
    id: 'muse',
    name: 'Musa',
    role: 'Criação',
    description: 'Textos, ideias, roteiros e conceitos com voz própria.',
    icon: 'PenLine',
    accent: '#9b8cff',
    agent: 'criador',
    directive:
      'Você está na Musa. Crie com intenção, ofereça ângulos não óbvios e entregue rascunhos utilizáveis, não listas vazias.',
    suggestions: [
      'Escreva um post sobre foco',
      'Crie nomes para um estúdio de design',
      'Roteiro de 30 segundos sobre um produto',
    ],
  },
  {
    id: 'lens',
    name: 'Lente',
    role: 'Pesquisa',
    description: 'Investiga, separa fato de hipótese e mostra fontes.',
    icon: 'Search',
    accent: '#ffbf69',
    agent: 'pesquisador',
    directive:
      'Você está na Lente. Distinga fatos de suposições, mostre fontes quando existirem e diga com clareza o que ainda não sabe.',
    suggestions: [
      'Faça um plano de pesquisa sobre um mercado',
      'Quais perguntas devo fazer antes de investir?',
      'Resuma os pontos-chave de um tema',
    ],
  },
  {
    id: 'loom',
    name: 'Tear',
    role: 'Dados',
    description: 'Lê tabelas, calcula métricas e encontra padrões.',
    icon: 'ChartBar',
    accent: '#67b7ff',
    agent: 'analista',
    directive:
      'Você está no Tear. Trabalhe com os dados fornecidos, mostre contas e não invente números que não estão na base.',
    suggestions: [
      'Analise o CSV que anexei',
      'Quais métricas acompanhar em um SaaS?',
      'Como estruturar uma planilha de vendas?',
    ],
  },
  {
    id: 'envoy',
    name: 'Enviado',
    role: 'Execução',
    description: 'Planeja e executa tarefas com sua autorização.',
    icon: 'Workflow',
    accent: '#f78fb3',
    agent: 'executor',
    directive:
      'Você está no Enviado. Divida o objetivo em etapas, indique o que exige autorização e nunca simule execução que não aconteceu.',
    suggestions: [
      'Organize o lançamento de um produto',
      'Monte um plano para aprender uma habilidade',
      'Estruture uma rotina de trabalho',
    ],
  },
  {
    id: 'mnemo',
    name: 'Mnemo',
    role: 'Memória',
    description: 'Consulta e organiza o que você autorizou guardar.',
    icon: 'Brain',
    accent: '#b9a7ff',
    agent: 'curador',
    directive:
      'Você está no Mnemo. Ajude a organizar preferências e contexto. Nunca peça dados sensíveis sem necessidade.',
    suggestions: [
      'O que você lembra sobre mim?',
      'Organize minhas preferências de trabalho',
      'Como funciona sua memória?',
    ],
  },
  {
    id: 'sight',
    name: 'Mirada',
    role: 'Visão',
    description: 'Interpreta imagens e documentos enviados.',
    icon: 'Eye',
    accent: '#79d8ff',
    agent: 'nucleo',
    directive:
      'Você está na Mirada. Descreva apenas o que é visível ou legível. Se a imagem não estiver disponível, diga isso.',
    suggestions: [
      'Descreva a imagem que anexei',
      'Extraia os pontos principais do documento',
      'O que está escrito nesta captura?',
    ],
  },
  {
    id: 'voice',
    name: 'Voz',
    role: 'Conversa falada',
    description: 'Fala e ouve, com respostas curtas para escutar.',
    icon: 'Mic',
    accent: '#ffd36e',
    agent: 'nucleo',
    directive:
      'Você está no modo Voz. Responda em frases curtas e naturais, próprias para leitura em voz alta.',
    suggestions: [
      'Me dê a agenda do dia em 3 pontos',
      'Explique um conceito em 30 segundos',
      'Resuma o que conversamos',
    ],
  },
];

export const AGENTS: AgentDef[] = [
  {
    id: 'nucleo',
    name: 'Núcleo',
    role: 'Orquestrador',
    description: 'Recebe o objetivo, escolhe o caminho e reúne os resultados.',
    icon: 'Sparkles',
    accent: '#c7f86a',
  },
  {
    id: 'estrategista',
    name: 'Estrategista',
    role: 'Decomposição',
    description: 'Transforma uma intenção em etapas ordenadas e verificáveis.',
    icon: 'Compass',
    accent: '#5fe3cf',
  },
  {
    id: 'construtor',
    name: 'Construtor',
    role: 'Engenharia',
    description: 'Produz código, protótipos e soluções técnicas.',
    icon: 'Hammer',
    accent: '#67b7ff',
  },
  {
    id: 'critico',
    name: 'Crítico',
    role: 'Verificação',
    description: 'Procura falhas, riscos e premissas fracas antes da entrega.',
    icon: 'ShieldCheck',
    accent: '#ffbf69',
  },
  {
    id: 'criador',
    name: 'Criador',
    role: 'Conteúdo',
    description: 'Gera textos, conceitos e narrativas com direção clara.',
    icon: 'PenLine',
    accent: '#9b8cff',
  },
  {
    id: 'pesquisador',
    name: 'Pesquisador',
    role: 'Investigação',
    description: 'Busca informação, separa evidência de opinião e cita fontes.',
    icon: 'Search',
    accent: '#ffd36e',
  },
  {
    id: 'analista',
    name: 'Analista',
    role: 'Dados',
    description: 'Lê tabelas, calcula métricas e aponta padrões.',
    icon: 'ChartBar',
    accent: '#67b7ff',
  },
  {
    id: 'executor',
    name: 'Executor',
    role: 'Entrega',
    description: 'Executa etapas aprovadas e registra o resultado.',
    icon: 'Workflow',
    accent: '#f78fb3',
  },
  {
    id: 'curador',
    name: 'Curador',
    role: 'Memória',
    description: 'Mantém o contexto autorizado relevante e descarta o resto.',
    icon: 'Brain',
    accent: '#b9a7ff',
  },
];

export const STEP_KINDS: { id: StepKind; label: string }[] = [
  { id: 'brief', label: 'Briefing' },
  { id: 'architecture', label: 'Arquitetura' },
  { id: 'code', label: 'Código' },
  { id: 'content', label: 'Conteúdo' },
  { id: 'research', label: 'Pesquisa' },
  { id: 'data', label: 'Dados' },
  { id: 'review', label: 'Revisão' },
  { id: 'checklist', label: 'Checklist' },
];

export const DOMAIN_LABELS: Record<ProjectDomain, string> = {
  product: 'Produto digital',
  content: 'Conteúdo',
  research: 'Pesquisa',
  data: 'Dados',
  automation: 'Operação',
  general: 'Projeto',
};

export const MEMORY_KINDS: { id: string; label: string }[] = [
  { id: 'preference', label: 'Preferência' },
  { id: 'project', label: 'Projeto' },
  { id: 'fact', label: 'Contexto' },
];

export function getModule(id: string | null | undefined): ModuleDef {
  return MODULES.find((m) => m.id === id) ?? MODULES[0];
}

export function getAgent(id: string | null | undefined): AgentDef {
  return AGENTS.find((a) => a.id === id) ?? AGENTS[0];
}

export function isModuleId(value: unknown): value is ModuleId {
  return typeof value === 'string' && MODULES.some((m) => m.id === value);
}

export function isAgentId(value: unknown): value is AgentId {
  return typeof value === 'string' && AGENTS.some((a) => a.id === value);
}

export function isStepKind(value: unknown): value is StepKind {
  return typeof value === 'string' && STEP_KINDS.some((k) => k.id === value);
}

// Etapas que geram artefatos ou fazem coleta externa sempre pedem aprovação explícita.
const APPROVAL_KINDS: ReadonlySet<StepKind> = new Set(['code', 'content', 'research']);

export function stepNeedsApproval(kind: StepKind, requested?: boolean): boolean {
  return Boolean(requested) || APPROVAL_KINDS.has(kind);
}

export const RESPONSE_STYLES: { id: string; label: string; hint: string }[] = [
  { id: 'concise', label: 'Direto', hint: 'Respostas curtas, sem rodeios.' },
  { id: 'balanced', label: 'Equilibrado', hint: 'Clareza com contexto suficiente.' },
  { id: 'detailed', label: 'Detalhado', hint: 'Explicações profundas e completas.' },
];
