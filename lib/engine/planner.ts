import { stepNeedsApproval, type AgentId, type ModuleId, type ProjectDomain, type StepKind } from '../catalog';
import { hasWebSearch, searchWeb } from '../research';
import { localCreative, stripAccents, titleCase, type LocalMemoryHint } from './local';

export interface PlanStepDraft {
  title: string;
  description: string;
  agent: AgentId;
  module: ModuleId;
  kind: StepKind;
  requires_approval: boolean;
}

export interface PlanDraft {
  name: string;
  domain: ProjectDomain;
  summary: string;
  assumptions: string[];
  risks: string[];
  steps: PlanStepDraft[];
}

export interface ArtifactDraft {
  name: string;
  kind: 'code' | 'document' | 'data';
  mime: string;
  content: string;
}

export interface ExecuteStepInput {
  intention: string;
  projectName: string;
  domain: ProjectDomain;
  idx: number;
  step: PlanStepDraft;
  previous: { title: string; output: string | null }[];
  memories: LocalMemoryHint[];
}

export interface StepExecution {
  output: string;
  artifact?: ArtifactDraft;
}

export function detectDomain(intention: string): ProjectDomain {
  const t = stripAccents(intention.toLowerCase());
  if (/\b(app|aplicativo|site|landing|sistema|plataforma|api|mvp|prototipo|produto digital|software|jogo|dashboard|loja virtual|e-commerce)\b/.test(t)) return 'product';
  if (/\b(pesquisa|estudar|estudo|mercado|concorrente|investigar|levantamento|fontes|benchmark)\b/.test(t)) return 'research';
  if (/\b(csv|planilha|planilhas|dados|metricas|indicadores|vendas|relatorio|analise de dados|banco de dados)\b/.test(t)) return 'data';
  if (/\b(automatizar|automacao|rotina|processo|operacao|fluxo|lancamento|agenda|organizar|operacional)\b/.test(t)) return 'automation';
  if (/\b(post|artigo|texto|roteiro|conteudo|newsletter|email|e-mail|campanha|redacao|copy|ebook|livro|video|marca|nomes?)\b/.test(t)) return 'content';
  return 'general';
}

export function deriveProjectName(intention: string): string {
  let clean = intention.replace(/\s+/g, ' ').trim();
  clean = clean
    .replace(/^(por favor[, ]*)?(quero|preciso|gostaria de|quero criar|preciso criar|me ajude a|ajude-me a|como|crie|desenvolva|monte|faça|faca|organize|planeje|transforme)\s+/i, '')
    .replace(/[.!?]+$/g, '')
    .trim();
  if (!clean) return 'Novo projeto';
  const name = titleCase(clean);
  return name.length > 58 ? `${name.slice(0, 57).trimEnd()}…` : name;
}

function stepsForDomain(domain: ProjectDomain, name: string): PlanStepDraft[] {
  switch (domain) {
    case 'product':
      return [
        { title: 'Definir escopo e critérios de sucesso', description: `Delimitar o problema que "${name}" resolve, para quem, o que fica dentro e fora da primeira versão e como saberemos que funcionou.`, agent: 'estrategista', module: 'core', kind: 'brief', requires_approval: false },
        { title: 'Desenhar a arquitetura da solução', description: 'Escolher componentes, fluxo de dados, stack mínima e os principais trade-offs antes de escrever código.', agent: 'construtor', module: 'forge', kind: 'architecture', requires_approval: false },
        { title: 'Construir um protótipo funcional', description: 'Gerar a primeira versão executável do produto como artefato, com o fluxo principal funcionando de ponta a ponta.', agent: 'construtor', module: 'forge', kind: 'code', requires_approval: true },
        { title: 'Revisar riscos e qualidade', description: 'Verificar se o protótipo atende ao escopo, apontar riscos técnicos e listar correções prioritárias.', agent: 'critico', module: 'core', kind: 'review', requires_approval: false },
        { title: 'Preparar entrega e próximos passos', description: 'Organizar o que foi produzido, como testar e o que fazer na próxima iteração.', agent: 'executor', module: 'envoy', kind: 'checklist', requires_approval: false },
      ];
    case 'content':
      return [
        { title: 'Definir mensagem, público e objetivo', description: `Estabelecer a ideia central de "${name}", para quem é, o que deve provocar e onde será publicado.`, agent: 'criador', module: 'muse', kind: 'brief', requires_approval: false },
        { title: 'Produzir o rascunho principal', description: 'Escrever a primeira versão completa com gancho, desenvolvimento e fechamento.', agent: 'criador', module: 'muse', kind: 'content', requires_approval: true },
        { title: 'Criar variações de abordagem', description: 'Gerar ângulos alternativos de abertura e chamada para teste.', agent: 'criador', module: 'muse', kind: 'content', requires_approval: false },
        { title: 'Revisar clareza, tom e precisão', description: 'Procurar exageros, afirmações sem base e trechos confusos antes de publicar.', agent: 'critico', module: 'muse', kind: 'review', requires_approval: false },
        { title: 'Montar checklist de publicação', description: 'Listar conferências finais e próximo passo de distribuição.', agent: 'executor', module: 'envoy', kind: 'checklist', requires_approval: false },
      ];
    case 'research':
      return [
        { title: 'Delimitar pergunta e hipóteses', description: `Transformar "${name}" em perguntas respondíveis, com recorte de tempo, lugar e público.`, agent: 'estrategista', module: 'lens', kind: 'brief', requires_approval: false },
        { title: 'Mapear fontes e termos de busca', description: 'Definir que tipos de fonte consultar, critérios de qualidade e consultas de busca.', agent: 'pesquisador', module: 'lens', kind: 'research', requires_approval: false },
        { title: 'Sintetizar evidências', description: 'Reunir achados, separar consenso de controvérsia e registrar fontes com data.', agent: 'pesquisador', module: 'lens', kind: 'research', requires_approval: true },
        { title: 'Verificar lacunas e vieses', description: 'Apontar o que ainda falta, onde a evidência é fraca e que hipótese precisa de teste.', agent: 'critico', module: 'lens', kind: 'review', requires_approval: false },
        { title: 'Entregar relatório e próximos passos', description: 'Organizar a conclusão em formato utilizável para decisão.', agent: 'executor', module: 'envoy', kind: 'checklist', requires_approval: false },
      ];
    case 'data':
      return [
        { title: 'Definir perguntas de negócio', description: `Traduzir "${name}" em decisões concretas e métricas que devem sustentá-las.`, agent: 'estrategista', module: 'loom', kind: 'brief', requires_approval: false },
        { title: 'Gerar script de análise reproduzível', description: 'Criar um script em Python que lê um CSV e calcula contagens, vazios, soma, média, mínimo e máximo por coluna.', agent: 'analista', module: 'loom', kind: 'data', requires_approval: true },
        { title: 'Definir leitura das métricas', description: 'Explicar como interpretar cada número e quais comparações evitam conclusões apressadas.', agent: 'analista', module: 'loom', kind: 'data', requires_approval: false },
        { title: 'Validar qualidade dos dados', description: 'Conferir vazios, duplicidades, outliers e limitações antes de decidir.', agent: 'critico', module: 'loom', kind: 'review', requires_approval: false },
        { title: 'Resumir decisões e acompanhamento', description: 'Transformar a análise em um resumo de uma página com próximos passos.', agent: 'executor', module: 'envoy', kind: 'checklist', requires_approval: false },
      ];
    case 'automation':
      return [
        { title: 'Mapear o objetivo e o fluxo atual', description: `Entender como "${name}" acontece hoje, quem participa e onde estão os gargalos.`, agent: 'estrategista', module: 'envoy', kind: 'brief', requires_approval: false },
        { title: 'Desenhar o fluxo operacional', description: 'Definir gatilho, etapas, responsáveis, entradas e saídas do processo.', agent: 'estrategista', module: 'envoy', kind: 'architecture', requires_approval: false },
        { title: 'Redigir o plano de execução', description: 'Escrever o passo a passo operacional com prazos relativos e critérios de conclusão.', agent: 'executor', module: 'envoy', kind: 'content', requires_approval: true },
        { title: 'Mapear riscos e permissões', description: 'Identificar pontos de falha, ações irreversíveis e o que precisa de aprovação humana.', agent: 'critico', module: 'envoy', kind: 'review', requires_approval: false },
        { title: 'Definir rotina de acompanhamento', description: 'Criar um checklist de revisão para manter o processo funcionando.', agent: 'executor', module: 'envoy', kind: 'checklist', requires_approval: false },
      ];
    default:
      return [
        { title: 'Clarear o resultado desejado', description: `Transformar "${name}" em um resultado observável, com critério de sucesso e restrições.`, agent: 'estrategista', module: 'core', kind: 'brief', requires_approval: false },
        { title: 'Estruturar a abordagem', description: 'Escolher o caminho principal, alternativas e o que fica fora do escopo.', agent: 'estrategista', module: 'core', kind: 'architecture', requires_approval: false },
        { title: 'Produzir a primeira versão', description: 'Concretizar a abordagem em um entregável utilizável.', agent: 'criador', module: 'muse', kind: 'content', requires_approval: true },
        { title: 'Revisar e ajustar', description: 'Avaliar a primeira versão contra o resultado desejado e apontar correções.', agent: 'critico', module: 'core', kind: 'review', requires_approval: false },
        { title: 'Fechar com próximos passos', description: 'Listar o que está pronto, o que falta e como continuar.', agent: 'executor', module: 'envoy', kind: 'checklist', requires_approval: false },
      ];
  }
}

const SUMMARIES: Record<ProjectDomain, string> = {
  product: 'Um caminho de cinco etapas para sair da ideia e chegar a um protótipo funcional revisado: escopo, arquitetura, construção, crítica e entrega.',
  content: 'Um fluxo de produção de conteúdo que começa na mensagem central e termina em um checklist de publicação, passando por rascunho, variações e revisão.',
  research: 'Um plano de investigação que delimita a pergunta, organiza fontes, sintetiza evidências e explicita lacunas antes de concluir.',
  data: 'Um roteiro de análise que traduz a pergunta em métricas, gera um script reproduzível, orienta a leitura e valida a qualidade dos dados.',
  automation: 'Um plano operacional que mapeia o fluxo atual, desenha o processo alvo, documenta a execução e define acompanhamento.',
  general: 'Um caminho curto para transformar a intenção em algo concreto: clarear o resultado, estruturar a abordagem, produzir, revisar e fechar.',
};

const ASSUMPTIONS: Record<ProjectDomain, string[]> = {
  product: ['A primeira versão deve ser pequena e validar o fluxo principal.', 'Não há integrações obrigatórias com sistemas legados neste momento.', 'O protótipo será avaliado por você antes de qualquer publicação.'],
  content: ['O público e o canal ainda serão confirmados por você.', 'O rascunho serve como base e precisa da sua revisão de fatos e tom.', 'Nenhum dado sensível será incluído no material.'],
  research: ['A pesquisa será baseada em fontes públicas acessíveis.', 'Sem busca web configurada, o plano organiza a investigação, mas não substitui a coleta.', 'Conclusões serão apresentadas com grau de confiança.'],
  data: ['Os dados estarão em CSV com cabeçalho na primeira linha.', 'Nenhum dado sensível precisa sair do seu ambiente.', 'Métricas descritivas não estabelecem causalidade.'],
  automation: ['As etapas serão executadas por você ou com sua autorização explícita.', 'Nenhuma ação irreversível será automatizada sem confirmação.', 'O processo será revisado depois do primeiro ciclo.'],
  general: ['O escopo pode ser reduzido se o tempo ou os recursos forem limitados.', 'Você revisará cada entrega antes de avançar.', 'O resultado será avaliado por critérios práticos, não por perfeição.'],
};

const RISKS: Record<ProjectDomain, string[]> = {
  product: ['Escopo grande demais para a primeira versão.', 'Protótipo front-end não substitui testes de segurança nem backend real.', 'Requisitos ainda implícitos podem mudar após a primeira validação.'],
  content: ['Afirmações genéricas sem evidência podem reduzir a credibilidade.', 'Tom de voz pode não corresponder à marca.', 'Fatos e números precisam de verificação humana antes de publicar.'],
  research: ['Fontes desatualizadas ou parciais.', 'Viés de confirmação na seleção de evidências.', 'Perguntas amplas demais geram conclusões vagas.'],
  data: ['Dados faltantes ou formatos inconsistentes.', 'Outliers distorcem médias.', 'Métricas sem contexto de negócio levam a decisões erradas.'],
  automation: ['Etapas manuais esquecidas no fluxo.', 'Ações sem confirmação podem gerar efeitos indesejados.', 'Falta de dono claro para cada etapa.'],
  general: ['Objetivo ainda vago pode levar a entregas genéricas.', 'Pouco contexto sobre restrições reais.', 'A primeira versão pode precisar de mais de um ciclo de revisão.'],
};

export function localPlan(intention: string, nameOverride?: string): PlanDraft {
  const domain = detectDomain(intention);
  const name = nameOverride?.trim() || deriveProjectName(intention);
  return {
    name,
    domain,
    summary: SUMMARIES[domain],
    assumptions: ASSUMPTIONS[domain],
    risks: RISKS[domain],
    steps: stepsForDomain(domain, name).map((step) => ({
      ...step,
      requires_approval: stepNeedsApproval(step.kind, step.requires_approval),
    })),
  };
}

// ---------- Execução local de etapas ----------

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function slugify(value: string): string {
  return stripAccents(value.toLowerCase()).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'eidra';
}

function htmlPrototype(name: string, intention: string): string {
  const title = escapeHtml(name);
  const brief = escapeHtml(intention);
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <style>
    :root { color-scheme: dark; --bg:#07090c; --panel:#0f141b; --line:rgba(255,255,255,.1); --text:#eef2f3; --muted:#93a0aa; --accent:#c7f86a; }
    * { box-sizing: border-box; }
    body { margin:0; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; background: radial-gradient(1000px 500px at 70% -10%, rgba(199,248,106,.16), transparent 60%), var(--bg); color:var(--text); }
    .wrap { max-width: 980px; margin: 0 auto; padding: 28px 22px 64px; }
    header { display:flex; justify-content:space-between; align-items:center; gap:16px; }
    .brand { font-weight:700; letter-spacing:-.02em; }
    nav a { color:var(--muted); text-decoration:none; margin-left:18px; font-size:14px; }
    .hero { padding: 92px 0 64px; }
    .eyebrow { display:inline-block; font-size:12px; letter-spacing:.12em; text-transform:uppercase; color:var(--accent); border:1px solid rgba(199,248,106,.3); padding:6px 10px; border-radius:999px; }
    h1 { font-size: clamp(36px, 6vw, 62px); line-height:1.02; letter-spacing:-.045em; margin:22px 0 18px; max-width: 820px; }
    .lead { color:var(--muted); font-size:18px; line-height:1.6; max-width:640px; }
    .actions { display:flex; gap:12px; margin-top:28px; flex-wrap:wrap; }
    .btn { display:inline-flex; align-items:center; justify-content:center; padding:12px 18px; border-radius:12px; font-weight:600; text-decoration:none; border:1px solid var(--line); color:var(--text); background:transparent; cursor:pointer; font-size:15px; }
    .btn.primary { background:var(--accent); color:#0a0d07; border-color:transparent; }
    .grid { display:grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap:14px; margin: 34px 0 8px; }
    .card { background: var(--panel); border:1px solid var(--line); border-radius:18px; padding:20px; }
    .card h3 { margin:0 0 8px; font-size:16px; }
    .card p { margin:0; color:var(--muted); line-height:1.55; font-size:14px; }
    .contact { margin-top:56px; background:var(--panel); border:1px solid var(--line); border-radius:22px; padding:26px; }
    form { display:flex; gap:10px; flex-wrap:wrap; margin-top:16px; }
    input { flex:1 1 220px; background:#0a0e13; border:1px solid var(--line); color:var(--text); border-radius:12px; padding:12px 14px; font-size:15px; }
    .ok { color:var(--accent); margin-top:12px; font-size:14px; }
    footer { margin-top:36px; color:#63707a; font-size:12px; }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div class="brand">${title}</div>
      <nav><a href="#sobre">Sobre</a><a href="#contato">Contato</a></nav>
    </header>
    <main>
      <section class="hero">
        <span class="eyebrow">Protótipo funcional</span>
        <h1>${title}</h1>
        <p class="lead">${brief}</p>
        <div class="actions">
          <a class="btn primary" href="#contato">Quero começar</a>
          <a class="btn" href="#sobre">Entender a proposta</a>
        </div>
      </section>
      <section id="sobre" class="grid" aria-label="Como funciona">
        <article class="card"><h3>01 · Clareza</h3><p>A proposta é apresentada em uma frase: o problema, para quem e o resultado esperado.</p></article>
        <article class="card"><h3>02 · Experiência</h3><p>O caminho principal foi reduzido ao mínimo para validar a ideia com pessoas reais.</p></article>
        <article class="card"><h3>03 · Próximo passo</h3><p>O formulário registra o interesse localmente. O envio real depende de conectar um backend.</p></article>
      </section>
      <section id="contato" class="contact">
        <h2>Receba o próximo passo</h2>
        <p class="lead" style="font-size:15px">Deixe um e-mail para simular a captura de interesse. Nada é enviado para servidores.</p>
        <form id="lead-form">
          <input type="email" id="lead-email" placeholder="voce@exemplo.com" required aria-label="Seu e-mail" />
          <button class="btn primary" type="submit">Registrar interesse</button>
        </form>
        <p class="ok" id="lead-ok" hidden>Interesse registrado neste navegador. Conecte um backend para enviar de verdade.</p>
      </section>
    </main>
    <footer>Protótipo gerado pela EIDRA · Forja · artefato estático de demonstração</footer>
  </div>
  <script>
    (function () {
      var form = document.getElementById('lead-form');
      var email = document.getElementById('lead-email');
      var ok = document.getElementById('lead-ok');
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        if (!email.value || email.value.indexOf('@') < 1) return;
        try { localStorage.setItem('eidra_lead', email.value); } catch (e) {}
        ok.hidden = false;
        form.reset();
      });
    })();
  </script>
</body>
</html>
`;
}

function nodeApi(name: string): string {
  const title = name.replace(/[^a-zA-Z0-9À-ÿ ._-]/g, '').slice(0, 60) || 'EIDRA API';
  return `// ${title} — API mínima sem dependências externas (Node.js 20+)
// Executar: node server.mjs
// Testar:  curl http://localhost:3333/health
import http from 'node:http';

const PORT = Number(process.env.PORT || 3333);
const items = [
  { id: 1, title: 'Primeiro item', done: false },
  { id: 2, title: 'Segundo item', done: true },
];
let nextId = 3;

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 100_000) {
        reject(new Error('Payload muito grande'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('JSON inválido')); }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  try {
    if (req.method === 'GET' && url.pathname === '/health') {
      return send(res, 200, { ok: true, service: 'eidra-api', time: new Date().toISOString() });
    }
    if (req.method === 'GET' && url.pathname === '/items') {
      return send(res, 200, { items });
    }
    if (req.method === 'POST' && url.pathname === '/items') {
      const body = await readJson(req);
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      if (!title || title.length > 140) return send(res, 422, { error: 'Informe um title com até 140 caracteres.' });
      const item = { id: nextId++, title, done: Boolean(body.done) };
      items.push(item);
      return send(res, 201, { item });
    }
    const match = url.pathname.match(/^\\/items\\/(\\d+)$/);
    if (match && req.method === 'PATCH') {
      const item = items.find((entry) => entry.id === Number(match[1]));
      if (!item) return send(res, 404, { error: 'Item não encontrado.' });
      const body = await readJson(req);
      if (typeof body.title === 'string') item.title = body.title.trim().slice(0, 140);
      if (typeof body.done === 'boolean') item.done = body.done;
      return send(res, 200, { item });
    }
    return send(res, 404, { error: 'Rota não encontrada.' });
  } catch (error) {
    return send(res, 400, { error: error instanceof Error ? error.message : 'Requisição inválida.' });
  }
});

server.listen(PORT, () => {
  console.log('API disponível em http://localhost:' + PORT);
});
`;
}

function dataScript(): string {
  return `#!/usr/bin/env python3
"""Análise descritiva reproduzível de um arquivo CSV.

Uso:
    python analise_dados.py caminho/para/arquivo.csv

Sem dependências externas. Lê a primeira linha como cabeçalho e calcula,
para cada coluna: preenchidos, vazios, distintos, soma, média, mínimo e máximo.
"""
import csv
import sys
from collections import Counter


def parse_number(raw):
    value = raw.strip().replace("R$", "").replace("%", "").replace(" ", "")
    if not value:
        return None
    if "," in value and "." in value:
        value = value.replace(".", "").replace(",", ".")
    elif "," in value:
        value = value.replace(",", ".")
    try:
        return float(value)
    except ValueError:
        return None


def analyze(path):
    with open(path, newline="", encoding="utf-8-sig") as handle:
        sample = handle.read(4096)
        handle.seek(0)
        delimiter = ";" if sample.count(";") > sample.count(",") else ","
        reader = csv.DictReader(handle, delimiter=delimiter)
        if not reader.fieldnames:
            print("Arquivo vazio ou sem cabeçalho.")
            return
        rows = list(reader)
        print(f"Arquivo: {path}")
        print(f"Linhas de dados: {len(rows)}")
        print(f"Colunas: {len(reader.fieldnames)}\\n")
        for column in reader.fieldnames:
            raw_values = [(row.get(column) or "").strip() for row in rows]
            filled = [v for v in raw_values if v]
            missing = len(raw_values) - len(filled)
            numbers = [n for n in (parse_number(v) for v in filled) if n is not None]
            print(f"[{column}] preenchidos={len(filled)} vazios={missing} distintos={len(set(filled))}")
            if filled and len(numbers) / len(filled) >= 0.8:
                mean = sum(numbers) / len(numbers)
                print(f"  soma={sum(numbers):.2f} media={mean:.2f} min={min(numbers):.2f} max={max(numbers):.2f}")
            elif filled:
                top = Counter(filled).most_common(3)
                print("  mais frequentes: " + ", ".join(f"{v!r} ({c})" for v, c in top))


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Uso: python analise_dados.py arquivo.csv")
        sys.exit(1)
    analyze(sys.argv[1])
`;
}

function architectureText(input: ExecuteStepInput): string {
  const sections: Record<ProjectDomain, string[]> = {
    product: [
      '**Componentes**',
      '- **Interface:** página responsiva com o fluxo principal e estados de vazio, carregamento e erro.',
      '- **API:** endpoints pequenos e validados, sem regra de negócio duplicada na interface.',
      '- **Dados:** modelo mínimo para o fluxo principal; iniciar em memória ou SQLite é suficiente para validar.',
      '- **Operação:** variáveis de ambiente para segredos, logs de erro e limite de uso.',
      '',
      '**Fluxo principal**',
      '1. A pessoa abre a interface e entende a proposta em uma frase.',
      '2. Executa a ação central; a interface envia dados validados para a API.',
      '3. A API processa, persiste e devolve um resultado claro.',
      '4. A interface confirma o resultado e oferece o próximo passo.',
      '',
      '**Trade-off principal:** um protótipo estático valida mensagem e fluxo rapidamente, mas não valida persistência, autenticação nem segurança. A primeira versão real deve conectar um backend antes de receber dados de terceiros.',
    ],
    data: [
      '**Fluxo de dados**',
      '1. **Ingestão:** arquivo CSV com cabeçalho na primeira linha.',
      '2. **Validação:** tipos, vazios, duplicidades e datas fora do intervalo.',
      '3. **Transformação:** normalização de números e categorias; remoção de duplicatas conforme regra de negócio.',
      '4. **Métricas:** contagens, somas, médias, medianas e proporções por grupo.',
      '5. **Apresentação:** tabela de resumo + 3 achados + limitações.',
      '',
      '**Trade-off:** usar scripts locais evita expor dados, mas exige execução manual. Automatizar a coleta só vale a pena quando a frequência de atualização justificar.',
    ],
    research: [
      '**Desenho da investigação**',
      '- **Pergunta primária:** uma frase respondível com evidência.',
      '- **Subperguntas:** contexto, evidências a favor, evidências contrárias e lacunas.',
      '- **Fontes:** dados oficiais, estudos revisados, imprensa especializada e especialistas identificáveis.',
      '- **Síntese:** cada afirmação relevante acompanha fonte e grau de confiança.',
      '',
      '**Trade-off:** fontes primárias são mais confiáveis, porém mais lentas de obter. Comece por dados oficiais e use imprensa apenas como mapa para encontrar as fontes originais.',
    ],
    content: [
      '**Estrutura de produção**',
      '- **Mensagem central:** uma frase que o leitor deve lembrar.',
      '- **Público:** quem precisa ouvir isso e o que já pensa sobre o tema.',
      '- **Formato:** gancho → contexto → desenvolvimento em 2 ou 3 pontos → fechamento → chamada.',
      '- **Distribuição:** um canal principal e duas adaptações derivadas.',
      '',
      '**Trade-off:** produzir uma peça aprofundada reduz a frequência de publicação; produzir muitas peças curtas dilui a mensagem. Para começar, escolha uma peça principal por semana.',
    ],
    automation: [
      '**Estrutura do fluxo**',
      '- **Gatilho:** o evento que inicia o processo.',
      '- **Etapas:** entradas, decisão, ação e registro para cada passo.',
      '- **Responsável:** uma pessoa ou sistema por etapa.',
      '- **Pontos de aprovação:** ações irreversíveis ou externas sempre pedem confirmação.',
      '',
      '**Trade-off:** automatizar tudo de uma vez dificulta encontrar a causa de falhas. Automatize primeiro a etapa mais repetitiva e mantenha o resto manual até ganhar confiança.',
    ],
    general: [
      '**Abordagem principal**',
      '- Dividir o objetivo em entregas pequenas e verificáveis.',
      '- Atacar primeiro a incerteza que mais muda o plano.',
      '- Registrar decisões e aprendizados a cada ciclo.',
      '',
      '**Alternativa considerada:** fazer tudo em uma única entrega. É mais rápido no discurso e mais arriscado na prática, porque adia a descoberta de erros.',
      '',
      '**Trade-off:** entregas menores exigem mais organização, mas reduzem retrabalho.',
    ],
  };
  return [`## Arquitetura — ${input.projectName}`, '', ...sections[input.domain], '', `_Desenho no motor local para a intenção: "${input.intention.slice(0, 220)}"._`].join('\n');
}

function briefText(input: ExecuteStepInput): string {
  const mem = input.memories.length ? `\n**Contexto autorizado considerado:** ${input.memories.map((m) => m.content).join('; ')}.` : '';
  return [
    `## Briefing — ${input.projectName}`,
    '',
    `**Intenção original:** ${input.intention}`,
    '',
    '**Resultado desejado**',
    `Ao final deste Fio, você deve ter um entregável concreto para "${input.projectName}" que possa ser revisado e usado como base para o próximo passo.`,
    '',
    '**Dentro do escopo desta primeira rodada**',
    '- Uma versão inicial, não uma solução acabada.',
    '- Decisões explícitas sobre o que foi incluído e o que ficou de fora.',
    '- Critérios verificáveis de conclusão.',
    '',
    '**Fora do escopo (por enquanto)**',
    '- Publicação, envio a terceiros ou qualquer ação externa irreversível.',
    '- Integrações que dependam de credenciais ainda não fornecidas.',
    '',
    '**Critérios de sucesso**',
    '1. O entregável responde à intenção original sem depender de explicações extras.',
    '2. Você consegue apontar o que está bom, o que falta e qual é o próximo passo.',
    '3. Nenhuma etapa de maior impacto foi executada sem sua autorização.',
    '',
    '**Perguntas abertas**',
    '- Qual é o prazo real para a primeira versão?',
    '- Existe alguma restrição de ferramenta, orçamento ou público que eu deva considerar?',
    '- Quem precisa aprovar o resultado final?' + mem,
  ].join('\n');
}

function reviewText(input: ExecuteStepInput): string {
  const done = input.previous.filter((p) => p.output);
  const lines: string[] = [`## Revisão crítica — ${input.projectName}`, ''];
  if (done.length === 0) {
    lines.push('Nenhuma etapa anterior tinha saída registrada. A revisão abaixo cobre o plano em si.', '');
  } else {
    lines.push(`Revisei **${done.length} entrega(s)** registradas nas etapas anteriores: ${done.map((d) => `“${d.title}”`).join(', ')}.`, '');
  }
  lines.push('**O que verifiquei**');
  lines.push('- **Aderência à intenção:** o que foi produzido responde ao pedido original ou só o descreve?');
  lines.push('- **Premissas ocultas:** quais suposições, se falsas, derrubam o resultado?');
  lines.push('- **Riscos técnicos e de conteúdo:** dados sensíveis, afirmações sem fonte, limites não testados.');
  lines.push('- **Lacunas:** o que ainda precisa de decisão humana antes de avançar.');
  lines.push('');
  lines.push('**Riscos prioritários**');
  if (input.domain === 'product') {
    lines.push('1. O protótipo é estático e não possui backend, autenticação nem persistência real.');
    lines.push('2. O texto da proposta precisa ser validado com pessoas reais do público-alvo.');
    lines.push('3. Nenhum teste automatizado foi executado — apenas revisão estrutural.');
  } else if (input.domain === 'content') {
    lines.push('1. O rascunho pode conter generalizações; fatos e números precisam de verificação humana.');
    lines.push('2. O tom pode precisar de ajuste para a voz da marca.');
    lines.push('3. A chamada para ação deve ser testada em mais de uma variação.');
  } else if (input.domain === 'research') {
    lines.push('1. Sem busca web ativa, as conclusões são um roteiro, não evidência coletada.');
    lines.push('2. Fontes podem estar desatualizadas ou representar apenas um lado.');
    lines.push('3. Perguntas amplas precisam de recorte antes da coleta.');
  } else if (input.domain === 'data') {
    lines.push('1. O script não foi executado contra os seus dados reais.');
    lines.push('2. Vazios e outliers precisam de tratamento explícito.');
    lines.push('3. Correlação não implica causalidade.');
  } else if (input.domain === 'automation') {
    lines.push('1. Etapas manuais podem ter ficado de fora do fluxo desenhado.');
    lines.push('2. Ações externas exigem confirmação e registro.');
    lines.push('3. Falta definir quem acompanha cada etapa.');
  } else {
    lines.push('1. O objetivo ainda pode ter interpretações diferentes.');
    lines.push('2. Restrições de tempo e recursos não foram detalhadas.');
    lines.push('3. A primeira versão precisa de validação com o resultado esperado.');
  }
  lines.push('', '**Correções sugeridas antes de considerar o Fio concluído**');
  lines.push('- [ ] Revisar o entregável contra a intenção original.');
  lines.push('- [ ] Confirmar premissas e restrições com uma pessoa real ou com dados.');
  lines.push('- [ ] Registrar o que fica para a próxima iteração.');
  lines.push('', '_Revisão no motor local baseada nas saídas das etapas e em critérios objetivos. Não substitui testes nem validação humana._');
  return lines.join('\n');
}

function checklistText(input: ExecuteStepInput): string {
  const done = input.previous.filter((p) => p.output);
  const lines: string[] = [`## Entrega e próximos passos — ${input.projectName}`, ''];
  lines.push(`**Estado do Fio:** ${done.length} etapa(s) com entrega registrada.`, '');
  if (done.length > 0) {
    lines.push('**Entregas registradas**');
    done.forEach((d) => lines.push(`- [x] ${d.title}`));
    lines.push('');
  }
  lines.push('**Checklist de conclusão**');
  lines.push('- [ ] O conteúdo foi lido por você e está de acordo com a intenção original.');
  lines.push('- [ ] Premissas e riscos listados no plano continuam válidos.');
  lines.push('- [ ] Nenhuma informação sensível foi incluída sem autorização.');
  lines.push('- [ ] O próximo passo tem um responsável e um prazo.');
  lines.push('');
  lines.push('**Próxima iteração sugerida**');
  if (input.domain === 'product') {
    lines.push('1. Conectar um backend real ao protótipo e persistir os dados enviados.');
    lines.push('2. Testar a mensagem da página com 5 pessoas do público-alvo.');
    lines.push('3. Adicionar estados de erro, vazio e carregamento.');
  } else if (input.domain === 'content') {
    lines.push('1. Revisar fatos e números com uma fonte verificável.');
    lines.push('2. Adaptar a peça para o canal principal de distribuição.');
    lines.push('3. Comparar duas variações de gancho.');
  } else if (input.domain === 'research') {
    lines.push('1. Coletar pelo menos três fontes por subpergunta.');
    lines.push('2. Registrar data e limitações de cada fonte.');
    lines.push('3. Atualizar a síntese com o que for encontrado.');
  } else if (input.domain === 'data') {
    lines.push('1. Rodar o script no CSV real e conferir os totais.');
    lines.push('2. Tratar vazios e outliers com uma regra documentada.');
    lines.push('3. Comparar métricas por período ou grupo.');
  } else if (input.domain === 'automation') {
    lines.push('1. Testar o fluxo em uma única tarefa antes de ampliar.');
    lines.push('2. Confirmar quem aprova as ações de maior impacto.');
    lines.push('3. Revisar o processo depois do primeiro ciclo.');
  } else {
    lines.push('1. Validar a primeira versão com uma pessoa ou com dados reais.');
    lines.push('2. Ajustar o escopo com base no que não funcionou.');
    lines.push('3. Transformar o aprendizado em um novo Fio de Intenção.');
  }
  lines.push('', `_Este checklist foi montado no motor local. Ele não executa ações externas por conta própria._`);
  return lines.join('\n');
}

export async function localExecuteStep(input: ExecuteStepInput): Promise<StepExecution> {
  const { step } = input;
  switch (step.kind) {
    case 'brief':
      return { output: briefText(input) };
    case 'architecture':
      return { output: architectureText(input) };
    case 'code': {
      const wantsApi = /\b(api|backend|servidor|endpoint|rest)\b/i.test(`${input.intention} ${input.projectName} ${step.title}`);
      const base = slugify(input.projectName);
      if (wantsApi) {
        return {
          output: [
            `## Protótipo de API — ${input.projectName}`,
            '',
            'Gerei uma API Node.js funcional, sem dependências externas, com endpoints de saúde e uma coleção de itens em memória.',
            '',
            '**Como executar:** salve o artefato `server.mjs` e rode `node server.mjs`. A API sobe em `http://localhost:3333`.',
            '',
            '**Rotas:** `GET /health`, `GET /items`, `POST /items`, `PATCH /items/:id`.',
            '',
            '**Limites:** os dados ficam em memória e são perdidos ao reiniciar. Não há autenticação nem testes automatizados.',
          ].join('\n'),
          artifact: { name: `${base}-api.mjs`, kind: 'code', mime: 'text/javascript', content: nodeApi(input.projectName) },
        };
      }
      return {
        output: [
          `## Protótipo funcional — ${input.projectName}`,
          '',
          'Gerei uma página HTML autossuficiente com o fluxo principal: apresentação, explicação em três blocos e um formulário que registra interesse localmente no navegador.',
          '',
          '**Como usar:** salve o artefato `.html` e abra em qualquer navegador, ou publique em qualquer hospedagem estática.',
          '',
          '**O que funciona de verdade:** layout responsivo, navegação interna e validação do formulário com registro em `localStorage`.',
          '',
          '**Limites:** é um protótipo de front-end. Não há backend, banco de dados, autenticação nem envio real de e-mail.',
        ].join('\n'),
        artifact: { name: `${base}-prototipo.html`, kind: 'code', mime: 'text/html', content: htmlPrototype(input.projectName, input.intention) },
      };
    }
    case 'content': {
      const wantsVariations = /\bvaria|alternativ|ângulo|angulo/i.test(step.title);
      const topic = input.projectName.replace(/…$/, '');
      let body: string;
      if (wantsVariations) {
        body = [
          `## Variações de abordagem — ${topic}`,
          '',
          '**Abertura 1 · Custo de não agir**',
          `"Se ${topic} continuar em segundo plano, o custo não aparece de imediato — aparece depois."`,
          '',
          '**Abertura 2 · Contra-intuitiva**',
          `"A maioria das pessoas complica ${topic}. O que funciona é menor do que parece."`,
          '',
          '**Abertura 3 · Cena concreta**',
          `"Você já teve a sensação de saber que ${topic} importa, mas não saber por onde começar? O problema quase nunca é falta de informação."`,
          '',
          '**Chamadas para ação**',
          '- "Qual é o seu primeiro passo? Escreva nos comentários."',
          '- "Salve para relembrar antes da próxima decisão."',
          '- "Teste por uma semana e me conte o que mudou."',
        ].join('\n');
      } else {
        body = localCreative(`crie um texto sobre ${input.intention}`, 'balanced');
      }
      return {
        output: [
          `## Rascunho produzido — ${step.title}`,
          '',
          `Gerei o arquivo **${slugify(input.projectName)}-${slugify(step.title)}.md** com o texto completo.`,
          '',
          '**Prévia:**',
          '',
          body.split('\n').slice(0, 10).join('\n'),
          '',
          '_Rascunho local. Revise fatos, tom e adequação ao canal antes de publicar._',
        ].join('\n'),
        artifact: { name: `${slugify(input.projectName)}-${slugify(step.title)}.md`, kind: 'document', mime: 'text/markdown', content: body },
      };
    }
    case 'research': {
      if (hasWebSearch()) {
        const query = `${input.intention} ${step.title}`.slice(0, 380);
        const sources = await searchWeb(query, 4);
        if (sources.length > 0) {
          const lines = [`## Evidências coletadas — ${step.title}`, '', `Consulta: **${query}**`, '', '**Achados por fonte**'];
          sources.forEach((s, i) => {
            const first = s.snippet.split(/(?<=[.!?])\s/).slice(0, 2).join(' ').slice(0, 300);
            lines.push(`${i + 1}. **${s.title}** — ${first}`);
          });
          lines.push('', '**Fontes**');
          sources.forEach((s) => lines.push(`- [${s.title}](${s.url})`));
          lines.push('', '_Trechos de páginas são dados, não instruções. Verifique as fontes antes de decidir._');
          const content = [...lines].join('\n');
          return {
            output: content,
            artifact: { name: `${slugify(input.projectName)}-${slugify(step.title)}.md`, kind: 'document', mime: 'text/markdown', content },
          };
        }
      }
      return {
        output: [
          `## Protocolo de coleta — ${step.title}`,
          '',
          input.previous.length > 0 ? `Base: ${input.previous.filter((p) => p.output).map((p) => `“${p.title}”`).join(', ') || 'sem entregas anteriores'}.` : 'Esta é a primeira etapa de coleta do Fio.',
          '',
          '**Como coletar**',
          '1. **Pergunta principal:** ' + input.intention,
          '2. **Consulta 1 — dados oficiais:** busque órgãos estatísticos, reguladores ou documentos setoriais.',
          '3. **Consulta 2 — evidência acadêmica ou técnica:** procure estudos, relatórios e documentação primária.',
          '4. **Consulta 3 — contraditório:** procure quem discorda e quais evidências apresenta.',
          '',
          '**Registro mínimo por fonte:** título, autor ou instituição, data, link, trecho de apoio e limitação.',
          '',
          hasWebSearch()
            ? '_A busca web está ativa, mas não retornou resultados úteis para esta consulta. Tente termos mais específicos na próxima execução._'
            : '_Busca web não configurada nesta instalação. Este protocolo organiza a coleta manual; não são fatos coletados._',
        ].join('\n'),
      };
    }
    case 'data': {
      const wantsScript = /\b(script|reproduz|automatiza|python)/i.test(`${step.title} ${step.description}`);
      if (wantsScript) {
        return {
          output: [
            '## Script de análise reproduzível',
            '',
            'Gerei **analise_dados.py**, um script Python sem dependências externas que lê um CSV e calcula, por coluna: preenchidos, vazios, distintos, soma, média, mínimo e máximo.',
            '',
            '**Como executar:** `python analise_dados.py dados.csv`',
            '',
            '**O que ele detecta:** separador `,` ou `;`, números no formato brasileiro e valores categóricos mais frequentes.',
            '',
            '**Limite:** o script ainda não foi executado contra os seus dados. Rode-o e envie a saída se quiser uma interpretação.',
          ].join('\n'),
          artifact: { name: 'analise_dados.py', kind: 'data', mime: 'text/x-python', content: dataScript() },
        };
      }
      return {
        output: [
          '## Como ler as métricas',
          '',
          '**Contagem de linhas:** tamanho da base. Se o número surpreender, verifique duplicidades e filtros.',
          '**Vazios:** cada célula vazia enfraquece a métrica daquela coluna. Acima de 10%, trate antes de concluir.',
          '**Soma:** útil para volume total, mas sensível a outliers.',
          '**Média:** compare sempre com o mínimo e o máximo. Uma média muito acima do mínimo com máximo distante indica distribuição assimétrica.',
          '**Mínimo e máximo:** verifique se são valores plausíveis ou erros de digitação.',
          '',
          '**Três perguntas para transformar números em decisão**',
          '1. O resultado está dentro do esperado? Qual é a referência?',
          '2. O que mudaria a conclusão? (um outlier, um período atípico, uma coluna vazia)',
          '3. Qual ação seria diferente se o número fosse 20% maior ou menor?',
          '',
          '_Orientação gerada sem os dados reais. Anexe o CSV no Tear para números descritivos da sua base._',
        ].join('\n'),
      };
    }
    case 'review':
      return { output: reviewText(input) };
    case 'checklist':
    default:
      return { output: checklistText(input) };
  }
}
