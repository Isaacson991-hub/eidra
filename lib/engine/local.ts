import type { ModuleId, StepKind } from '../catalog';

export interface LocalAttachment {
  name: string;
  kind: string;
  mime: string;
  text?: string;
  dataBase64?: string;
}

export interface LocalSource {
  title: string;
  url: string;
  snippet: string;
}

export interface LocalMemoryHint {
  content: string;
}

export interface TraceStep {
  agent: string;
  title: string;
  detail?: string;
  ms?: number;
  status?: 'done' | 'warning';
}

export interface LocalInput {
  text: string;
  module: ModuleId;
  style: string;
  attachments: LocalAttachment[];
  memories: LocalMemoryHint[];
  webContext?: LocalSource[];
}

export interface LocalAnswer {
  text: string;
  steps: TraceStep[];
}

export function stripAccents(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function elapsed(start: number): number {
  return Math.max(1, Math.round(performance.now() - start));
}

// ---------- Matemática segura ----------

class ArithmeticParser {
  private pos = 0;
  private readonly tokens: string[];

  constructor(expression: string) {
    this.tokens = expression.match(/\d+(?:\.\d+)?|[+\-*/^()%]/g) ?? [];
    if (this.tokens.join('').length !== expression.replace(/\s+/g, '').length) {
      throw new Error('Expresión inválida');
    }
  }

  private peek(): string | undefined {
    return this.tokens[this.pos];
  }

  private take(): string {
    const token = this.tokens[this.pos];
    if (token === undefined) throw new Error('Fim inesperado');
    this.pos += 1;
    return token;
  }

  parse(): number {
    const value = this.parseExpression();
    if (this.pos !== this.tokens.length || !Number.isFinite(value)) throw new Error('Expressão inválida');
    return value;
  }

  private parseExpression(): number {
    let value = this.parseTerm();
    while (this.peek() === '+' || this.peek() === '-') {
      const op = this.take();
      const right = this.parseTerm();
      value = op === '+' ? value + right : value - right;
    }
    return value;
  }

  private parseTerm(): number {
    let value = this.parseUnary();
    while (this.peek() === '*' || this.peek() === '/' || this.peek() === '%') {
      const op = this.take();
      const right = this.parseUnary();
      if (op === '*') value *= right;
      else if (op === '/') {
        if (right === 0) throw new Error('Divisão por zero');
        value /= right;
      } else value %= right;
    }
    return value;
  }

  private parseUnary(): number {
    if (this.peek() === '-') {
      this.take();
      return -this.parseUnary();
    }
    if (this.peek() === '+') {
      this.take();
      return this.parseUnary();
    }
    return this.parsePower();
  }

  private parsePower(): number {
    const base = this.parsePrimary();
    if (this.peek() === '^') {
      this.take();
      return Math.pow(base, this.parseUnary());
    }
    return base;
  }

  private parsePrimary(): number {
    const token = this.take();
    if (token === '(') {
      const value = this.parseExpression();
      if (this.take() !== ')') throw new Error('Parêntese aberto');
      return value;
    }
    if (/^\d/.test(token)) return Number(token);
    throw new Error('Token inesperado');
  }
}

function formatNumber(value: number): string {
  if (Number.isInteger(value)) return value.toLocaleString('pt-BR');
  return Number(value.toFixed(6)).toLocaleString('pt-BR', { maximumFractionDigits: 6 });
}

function trySingleMath(text: string): string | null {
  const clean = text.trim().replace(/\?+$/g, '').trim();
  const percent = clean.match(/(\d+(?:[.,]\d+)?)\s*%\s*de\s*(\d+(?:[.,]\d+)?)/i);
  if (percent) {
    const p = Number(percent[1].replace(',', '.'));
    const total = Number(percent[2].replace(',', '.'));
    const value = (p / 100) * total;
    return [`**Cálculo:** ${formatNumber(p)}% de ${formatNumber(total)}`, '', `\`${p}/100 × ${total} = ${formatNumber(value)}\``, '', `**Resultado:** ${formatNumber(value)}`].join('\n');
  }
  const root = clean.match(/raiz quadrada de\s+(\d+(?:[.,]\d+)?)/i);
  if (root) {
    const value = Number(root[1].replace(',', '.'));
    return `**Resultado:** a raiz quadrada de ${formatNumber(value)} é **${formatNumber(Math.sqrt(value))}**.`;
  }
  const expression = clean
    .replace(/^(quanto\s+(é|e)|calcule|calcula|resultado\s+de|resolva)\s*/i, '')
    .replace(/,/g, '')
    .replace(/[x×]/gi, '*')
    .replace(/÷/g, '/')
    .trim();
  if (!/^[\d\s+\-*/^().%]+$/.test(expression)) return null;
  if (!/\d/.test(expression) || !/[+\-*/^%]/.test(expression)) return null;
  try {
    const parser = new ArithmeticParser(expression);
    const value = parser.parse();
    return [`**Cálculo:** \`${expression.replace(/\s+/g, ' ')}\``, '', `**Resultado:** ${formatNumber(value)}`].join('\n');
  } catch {
    return null;
  }
}

/** Resolve uma ou várias perguntas aritméticas curtas na mesma mensagem. */
export function tryMath(text: string): string | null {
  const parts = text
    .trim()
    .replace(/\?/g, '? ')
    .split(/(?:\?|\.)\s+|\s+e\s+(?=(?:qual|quanto|calcule|calcula|resolva|raiz|o que é|quanto é)\b)/i)
    .map((part) => part.replace(/[?.\s]+$/g, '').trim())
    .filter(Boolean);
  if (parts.length > 1) {
    const answers = parts.map((part) => trySingleMath(part)).filter((answer): answer is string => Boolean(answer));
    if (answers.length > 0) return answers.join('\n\n---\n\n');
    return null;
  }
  return trySingleMath(text);
}

// ---------- Tabelas / CSV / JSON ----------

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === delimiter && !quoted) {
      cells.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function parseTable(text: string): { headers: string[]; rows: string[][]; delimiter: string } | null {
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  const candidates = [',', ';', '\t'];
  let delimiter = ',';
  let best = -1;
  for (const candidate of candidates) {
    const count = splitDelimitedLine(lines[0], candidate).length;
    if (count > best) {
      best = count;
      delimiter = candidate;
    }
  }
  if (best < 2) return null;
  const headers = splitDelimitedLine(lines[0], delimiter);
  const rows = lines.slice(1, 4001).map((line) => {
    const cells = splitDelimitedLine(line, delimiter);
    while (cells.length < headers.length) cells.push('');
    return cells.slice(0, headers.length);
  });
  return { headers, rows, delimiter };
}

function parseNumberCell(raw: string): number | null {
  let value = raw.replace(/R\$|\s|%/g, '').trim();
  if (!value) return null;
  if (!/^-?\d[\d.,]*$/.test(value)) return null;
  if (value.includes(',') && value.includes('.')) {
    value = value.replace(/\./g, '').replace(',', '.');
  } else if (value.includes(',')) {
    value = value.replace(',', '.');
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(value)) {
    value = value.replace(/\./g, '');
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function analyzeTableText(text: string, name: string): string | null {
  let headers: string[] = [];
  let rows: string[][] = [];
  const trimmed = text.trim();

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const json = JSON.parse(trimmed) as unknown;
      const list = Array.isArray(json) ? json : Array.isArray((json as { data?: unknown[] }).data) ? (json as { data: unknown[] }).data : null;
      if (list && list.length > 0 && typeof list[0] === 'object' && list[0] !== null) {
        headers = Array.from(new Set(list.flatMap((item) => Object.keys(item as Record<string, unknown>)))).slice(0, 30);
        rows = list.slice(0, 4000).map((item) =>
          headers.map((h) => {
            const v = (item as Record<string, unknown>)[h];
            return v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
          }),
        );
      }
    } catch {
      // não é JSON válido; tenta CSV
    }
  }

  if (headers.length === 0) {
    const parsed = parseTable(text);
    if (!parsed) return null;
    headers = parsed.headers;
    rows = parsed.rows;
  }
  if (headers.length === 0 || rows.length === 0) return null;

  const numericStats: string[] = [];
  const categoricalStats: string[] = [];
  let numericColumns = 0;

  headers.forEach((header, col) => {
    const raw = rows.map((r) => r[col] ?? '');
    const nonEmpty = raw.filter((v) => v !== '');
    const values = nonEmpty.map(parseNumberCell).filter((v): v is number => v !== null);
    const missing = raw.length - nonEmpty.length;
    if (nonEmpty.length > 0 && values.length / nonEmpty.length >= 0.8) {
      numericColumns += 1;
      const sum = values.reduce((acc, v) => acc + v, 0);
      const avg = sum / values.length;
      const min = Math.min(...values);
      const max = Math.max(...values);
      numericStats.push(
        `| ${header || `Coluna ${col + 1}`} | ${values.length} | ${missing} | ${formatNumber(sum)} | ${formatNumber(avg)} | ${formatNumber(min)} | ${formatNumber(max)} |`,
      );
    } else {
      const counts = new Map<string, number>();
      for (const v of nonEmpty) counts.set(v, (counts.get(v) ?? 0) + 1);
      const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 3);
      if (top.length > 0) {
        categoricalStats.push(`- **${header || `Coluna ${col + 1}`}**: ${nonEmpty.length} preenchidos, ${missing} vazios, ${counts.size} valores distintos. Mais frequentes: ${top.map(([v, c]) => `“${v.slice(0, 40)}” (${c})`).join(', ')}.`);
      }
    }
  });

  const missingTotal = rows.reduce((acc, row) => acc + row.filter((c) => c === '').length, 0);
  const lines: string[] = [];
  lines.push(`### Leitura do arquivo \`${name}\``);
  lines.push('');
  lines.push(`- **Linhas de dados:** ${rows.length}`);
  lines.push(`- **Colunas:** ${headers.length} (${numericColumns} numéricas)`);
  lines.push(`- **Células vazias:** ${missingTotal}`);
  lines.push('');
  if (numericStats.length > 0) {
    lines.push('**Resumo numérico**');
    lines.push('');
    lines.push('| Coluna | Valores | Vazios | Soma | Média | Mín. | Máx. |');
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
    lines.push(...numericStats);
    lines.push('');
  }
  if (categoricalStats.length > 0) {
    lines.push('**Colunas categóricas**');
    lines.push('');
    lines.push(...categoricalStats);
    lines.push('');
  }
  lines.push('**Observações úteis**');
  lines.push('');
  if (missingTotal > 0) lines.push(`- Existem células vazias (${missingTotal}). Defina antes se serão ignoradas, preenchidas ou tratadas como zero.`);
  if (numericColumns === 0) lines.push('- Não identifiquei colunas numéricas. Se os números usam outro formato, envie uma amostra para eu ajustar a leitura.');
  else lines.push('- Compare as médias com os valores mínimos e máximos: outliers podem distorcer a leitura.');
  lines.push('- Correlação não é causalidade. Use estes números como ponto de partida, não como conclusão.');
  lines.push('');
  lines.push(`_Análise descritiva gerada no motor local sobre as primeiras ${rows.length} linhas. Nenhum dado foi enviado para fora._`);
  return lines.join('\n');
}

// ---------- Revisão estática de código ----------

interface CodeFinding {
  severity: 'alta' | 'média' | 'baixa';
  line: number;
  message: string;
  snippet: string;
}

function reviewCodeBlock(code: string, language: string, index: number): { text: string; findings: number } {
  const lines = code.split('\n');
  const findings: CodeFinding[] = [];
  const add = (i: number, severity: CodeFinding['severity'], message: string) => {
    findings.push({ severity, line: i + 1, message, snippet: lines[i].trim().slice(0, 110) });
  };

  lines.forEach((line, i) => {
    const t = line.trim();
    if (!t) return;
    if (/\beval\s*\(/.test(t)) add(i, 'alta', '`eval` executa texto como código. Prefira parsing seguro ou uma função explícita.');
    if (/new\s+Function\s*\(/.test(t)) add(i, 'alta', '`new Function` tem o mesmo risco de execução arbitrária que `eval`.');
    if (/\.innerHTML\s*=|dangerouslySetInnerHTML/.test(t)) add(i, 'alta', 'Inserção direta de HTML pode abrir XSS. Sanitize ou prefira nós de texto.');
    if (/document\.write\s*\(/.test(t)) add(i, 'média', '`document.write` pode sobrescrever a página e abrir XSS.');
    if (/(?<![=!<>])==(?!=)|!=(?!=)/.test(t) && !/^\/\//.test(t) && !/SELECT|WHERE|AND |OR /.test(t)) add(i, 'baixa', 'Comparação com `==`/`!=` faz coerção de tipos. Use `===`/`!==` quando os tipos forem conhecidos.');
    if (/\bvar\s+\w/.test(t)) add(i, 'baixa', '`var` tem escopo de função. Prefira `const` ou `let`.');
    if (/console\.(log|debug|info)\s*\(/.test(t)) add(i, 'baixa', 'Log de depuração no código. Remova ou use um logger com níveis.');
    if (/\b(TODO|FIXME|HACK)\b/.test(t)) add(i, 'baixa', 'Pendência marcada no código. Registre em issue ou resolva antes da entrega.');
    if (/catch\s*(\([^)]*\))?\s*\{\s*\}/.test(t)) add(i, 'média', 'Erro silenciado em `catch` vazio. Registre ou trate a falha.');
    if (/except[^:]*:\s*pass\s*$/.test(t)) add(i, 'média', 'Exceção silenciada com `pass`. Trate ou registre o erro.');
    if (/(api[_-]?key|secret|password|senha|token)\s*[:=]\s*['"][^'"]{8,}['"]/i.test(t) && !/process\.env|import\.meta\.env|exemplo|example/i.test(t)) {
      add(i, 'alta', 'Possível segredo embutido no código. Use variáveis de ambiente e rotacione a credencial.');
    }
    if (/http:\/\//.test(t) && !/localhost|127\.0\.0\.1|example\.com|w3\.org/.test(t)) add(i, 'baixa', 'URL sem HTTPS. Dados em trânsito podem ser interceptados.');
    if (/:\s*any\b|\bas\s+any\b|@ts-ignore|@ts-nocheck/.test(t)) add(i, 'baixa', 'Tipo desligado (`any`/`@ts-ignore`). Prefira um tipo específico ou `unknown` com validação.');
    if (/(SELECT|INSERT|UPDATE|DELETE)\b.*(\+|\$\{)/.test(t) && /(SELECT|INSERT|UPDATE|DELETE)/i.test(t)) add(i, 'alta', 'Possível SQL montado por concatenação. Use consultas parametrizadas.');
    if (/await\s+.*\binside\b/.test(t)) add(i, 'baixa', 'Verifique se o `await` está dentro de um laço: pode serializar operações.');
  });

  const unique = findings.filter((f, i, all) => all.findIndex((x) => x.line === f.line && x.message === f.message) === i);
  const order: Record<CodeFinding['severity'], number> = { alta: 0, média: 1, baixa: 2 };
  unique.sort((a, b) => order[a.severity] - order[b.severity] || a.line - b.line);

  const label = language ? language.toUpperCase() : 'código';
  const out: string[] = [];
  out.push(`### Revisão estática — bloco ${index + 1} (${label})`);
  out.push('');
  out.push(`Analisei **${lines.length} linhas** com regras objetivas de segurança e qualidade.`);
  out.push('');
  if (unique.length === 0) {
    out.push('Não encontrei problemas nas regras verificadas (XSS, segredos, SQL concatenado, comparações fracas, logs, erros silenciosos e tipos desligados).');
    out.push('');
    out.push('Isso **não** prova que o código está correto: lógica, limites e integrações precisam de testes. Envie o objetivo do código para eu sugerir casos de teste.');
  } else {
    const counts = { alta: 0, média: 0, baixa: 0 };
    unique.forEach((f) => (counts[f.severity] += 1));
    out.push(`**Achados:** ${counts.alta} de prioridade alta, ${counts.média} média, ${counts.baixa} baixa.`);
    out.push('');
    for (const f of unique) {
      out.push(`- **${f.severity === 'alta' ? '🔴 Alta' : f.severity === 'média' ? '🟠 Média' : '🟡 Baixa'} · linha ${f.line}:** ${f.message}`);
      out.push(`  \`${f.snippet.replace(/`/g, 'ˋ')}\``);
    }
    out.push('');
    out.push('**Ordem sugerida de correção:** resolva primeiro os itens de prioridade alta; depois trate os médios; por último, padronize estilo e logs.');
  }
  out.push('');
  out.push('_Revisão estática no motor local. Ela não executa o código nem substitui testes automatizados._');
  return { text: out.join('\n'), findings: unique.length };
}

function extractCodeBlocks(text: string): { language: string; code: string }[] {
  const blocks: { language: string; code: string }[] = [];
  const regex = /```([\w+#.-]*)\n([\s\S]*?)```/g;
  let match = regex.exec(text);
  while (match) {
    blocks.push({ language: match[1] ?? '', code: match[2] });
    match = regex.exec(text);
  }
  if (blocks.length === 0) {
    const looksLikeCode = /(function\s+\w+|const\s+\w+\s*=|=>|class\s+\w+|def\s+\w+\(|import\s+.+\s+from\s+|SELECT\s+.+\s+FROM)/i.test(text);
    const notAQuestion = !/^(como|o que|qual|quais|por que|porque|explique|me explique)/i.test(text.trim());
    if (looksLikeCode && notAQuestion) {
      blocks.push({ language: '', code: text });
    }
  }
  return blocks;
}

// ---------- Criação de texto (fallback local) ----------

function extractTopic(text: string): string {
  let topic = text
    .replace(/^(por favor[, ]*)?(crie|criar|escreva|escrever|gere|gerar|monte|montar|faça|faca|me dê|me de|elabore|elaborar)\s+/i, '')
    .replace(/^(um|uma|uns|umas|o|a|os|as)\s+/i, '')
    .replace(/\b(post|artigo|texto|roteiro|email|e-mail|newsletter|copy|legenda|nome|nomes|ideia|ideias|frase|frases)\b\s*(para|sobre|de|do|da)?\s*/i, '')
    .replace(/\?+$/g, '')
    .replace(/[.!]+$/g, '')
    .trim();
  if (!topic || topic.length < 3) return text.replace(/\s+/g, ' ').trim().slice(0, 80);
  return topic;
}

function titleCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function localCreative(text: string, style: string): string {
  const lower = stripAccents(text.toLowerCase());
  const topic = extractTopic(text);
  const Topic = titleCase(topic);

  if (/\b(nomes?|nome para|batizar|marca)\b/.test(lower)) {
    const roots = topic.split(/\s+/).filter((w) => w.length > 3).slice(0, 3);
    const root = titleCase(roots[0] ?? topic);
    const ideas = [
      [`${root} Forma`, 'Remete a dar forma ao que ainda é ideia.'],
      [`${root} Norte`, 'Sugere direção e clareza.'],
      [`Orbe ${root}`, 'Curto, visual e fácil de lembrar.'],
      [`${root} & Fio`, 'Conecta matéria e continuidade.'],
      [`Vértice ${root}`, 'Tom geométrico e preciso.'],
      [`Casa ${root}`, 'Acolhedor e próximo.'],
    ];
    return [
      `## Ideias de nome para ${topic}`,
      '',
      ...ideas.map(([name, why]) => `- **${name}** — ${why}`),
      '',
      '**Como escolher:** fale cada nome em voz alta, pesquise domínio e registro, e teste com 5 pessoas do público. O nome deve funcionar sem explicação.',
    ].join('\n');
  }

  if (/\b(email|e-mail|newsletter)\b/.test(lower)) {
    return [
      `**Assunto:** ${Topic}: um convite para olhar de perto`,
      '',
      'Olá,',
      '',
      `Escrevo para falar de ${topic}. Mais do que um assunto da moda, é uma forma de olhar para um problema real e escolher uma resposta melhor.`,
      '',
      `Nesta mensagem, quero propor uma pausa curta: observe onde ${topic} já aparece no seu dia, qual é o custo de ignorá-lo e qual seria o primeiro passo para agir.`,
      '',
      'Se fizer sentido, responda com uma frase sobre o seu contexto. Eu leio todas as respostas e ajudo a transformar a sua situação em um próximo passo concreto.',
      '',
      'Um abraço,',
      '[Seu nome]',
      '',
      `_Rascunho local. Ajuste tom, assinatura e chamada conforme a sua voz._`,
    ].join('\n');
  }

  if (/\b(roteiro|video|vídeo|reels|short|anúncio|anuncio)\b/.test(lower)) {
    return [
      `## Roteiro curto — ${topic}`,
      '',
      '**0–3 s · Gancho visual e falado**',
      `"${Topic}" não precisa de uma explicação longa. Precisa de uma cena que todo mundo reconhece. (Corte rápido para o problema.)`,
      '',
      '**3–15 s · Desenvolvimento**',
      `Mostre a situação comum e o ponto de virada. Uma frase objetiva: "O que muda quando você trata ${topic} como prioridade, e não como detalhe?"`,
      '',
      '**15–25 s · Prova ou demonstração**',
      'Apresente um exemplo concreto, em uma única frase. Evite números que você não possa comprovar.',
      '',
      '**25–30 s · Chamada para ação**',
      `"Salve este vídeo e escreva nos comentários qual é o seu próximo passo com ${topic}."`,
      '',
      '_Formato sugerido: cortes secos, legenda queimada e uma ideia por cena._',
    ].join('\n');
  }

  if (/\b(post|linkedin|instagram|artigo|texto|conteudo|conteúdo|legenda)\b/.test(lower)) {
    const short = style === 'concise';
    return [
      `## ${Topic}: o que realmente muda`,
      '',
      `**Gancho:** Você não precisa de mais informação sobre ${topic}. Precisa de uma decisão.`,
      '',
      `Todo mundo concorda que ${topic} importa. Poucos param para definir o que isso significa na prática. Sem essa definição, o tema vira conversa e não vira ação.`,
      '',
      `**1. Comece pelo custo de não agir.** O que continua igual se nada mudar? Ver esse custo com clareza costuma ser mais útil do que buscar a solução perfeita.`,
      '',
      `**2. Escolha um ponto de entrada.** ${Topic} raramente se resolve de uma vez. Escolha uma prática pequena, repetível e que caiba na sua semana.`,
      '',
      short ? '' : `**3. Meça o que importa.** Defina uma evidência simples de progresso. Sem isso, qualquer avanço parece sorte e qualquer recuo parece fracasso.\n`,
      `**Fechamento:** A melhor abordagem para ${topic} é aquela que você consegue sustentar. Comece pequeno, mas comece com intenção.`,
      '',
      '**Chamada:** Qual é o seu primeiro passo com este tema? Escreva nos comentários.',
      '',
      '_Rascunho gerado no modo local. Revise dados, tom e adequação ao seu público antes de publicar._',
    ].filter(Boolean).join('\n');
  }

  return [
    `## Briefing criativo — ${Topic}`,
    '',
    `**Ideia central:** tratar ${topic} como uma escolha prática, não como um conceito abstrato.`,
    '',
    '**Três ângulos possíveis**',
    `1. **O custo invisível:** o que se perde quando ${topic} fica em segundo plano.`,
    `2. **O método mínimo:** qual é o menor conjunto de ações que já produz mudança real.`,
    `3. **A virada de perspectiva:** por que uma crença comum sobre ${topic} merece ser revisitada.`,
    '',
    '**Abertura sugerida**',
    `"Falar de ${topic} é fácil. Difícil é perceber onde ele já está faltando na sua rotina — e escolher o que fazer a respeito."`,
    '',
    '**Próximo passo:** escolha um ângulo e peça para eu desenvolver em post, roteiro, e-mail ou artigo.',
  ].join('\n');
}

// ---------- Respostas do núcleo ----------

function identityAnswer(style: string, module: ModuleId): string {
  const base = [
    '## Eu sou a EIDRA',
    '',
    'EIDRA significa **ideia em ação**. Sou uma inteligência artificial original, desenhada para transformar intenção em execução — não apenas para conversar.',
    '',
    '**Como eu trabalho**',
    '- **Entendo antes de responder.** Separo o pedido explícito do objetivo real.',
    '- **Uso memória em três camadas.** A conversa atual fica no contexto; preferências autorizadas ficam guardadas; só o que é relevante é recuperado.',
    '- **Divido para resolver.** O *Fio de Intenção* transforma um pedido simples em um plano com etapas e agentes. Etapas de maior impacto só rodam com a sua autorização.',
    '- **Sou transparente sobre limites.** Digo quando não sei, quando estou inferindo e qual motor gerou a resposta.',
    '',
    '**Meus módulos**',
    '| Módulo | Para quê |',
    '| --- | --- |',
    '| Núcleo | Perguntas abertas, raciocínio e orquestração |',
    '| Forja | Código, revisão e depuração |',
    '| Musa | Textos, ideias e roteiros |',
    '| Lente | Pesquisa e análise de informação |',
    '| Tear | Dados, CSV e métricas |',
    '| Enviado | Planos e execução de tarefas |',
    '| Mnemo | Memória e preferências |',
    '| Mirada | Imagens e documentos |',
    '| Voz | Conversa falada |',
    '',
    '**Transparência:** nesta instalação, o motor ativo pode ser o **EIDRA Local** (análise determinística, sem enviar dados para fora) ou um provedor externo que você configurar. Sempre mostro qual foi usado.',
  ];
  if (style === 'concise') {
    return 'Sou a **EIDRA**, uma IA original feita para transformar intenção em execução. Entendo o pedido, organizo etapas, uso memória autorizada e executo planos com a sua permissão. Tenho módulos para código (Forja), criação (Musa), pesquisa (Lente), dados (Tear) e mais. Digo com clareza quando não sei. Nesta instalação, posso estar rodando no motor local ou em um provedor externo configurado.';
  }
  if (module === 'voice') {
    return 'Eu sou a EIDRA. Eu escuto o seu objetivo, organizo em passos e só executo o que você autorizar. Nesta instalação eu uso o motor que estiver ativo: o local, mais analítico, ou um provedor externo configurado.';
  }
  return base.join('\n');
}

function greetingAnswer(style: string): string {
  if (style === 'concise') return 'Olá. Eu sou a EIDRA. Traga um objetivo — posso explicar, revisar código, analisar um CSV ou montar um plano executável.';
  return [
    'Olá. Eu sou a **EIDRA**.',
    '',
    'Posso ajudar de três formas principais:',
    '1. **Entender e explicar** um assunto ou decisão.',
    '2. **Produzir algo concreto** — revisão de código, análise de CSV, rascunho de texto.',
    '3. **Virar um Fio de Intenção**: você descreve o resultado que quer, eu divido em etapas com agentes e executo só o que você autorizar.',
    '',
    'O que você quer colocar em movimento hoje?',
  ].join('\n');
}

function researchLocal(input: LocalInput): string {
  const topic = input.text.replace(/^(pesquise|pesquisar|investigue|investigar|busque|buscar|me fale|fale|explique|resuma)\s+(sobre\s+)?/i, '').replace(/\?+$/g, '').trim() || 'o tema';
  if (input.webContext && input.webContext.length > 0) {
    const lines: string[] = [
      `## Síntese de pesquisa — ${topic}`,
      '',
      'Reuni os trechos mais relevantes encontrados agora. O que segue é uma leitura organizada das fontes, não uma opinião minha.',
      '',
      '**Achados principais**',
    ];
    input.webContext.forEach((src, i) => {
      const clean = src.snippet.replace(/\s+/g, ' ').trim();
      const first = clean.split(/(?<=[.!?])\s/).slice(0, 2).join(' ').slice(0, 320);
      lines.push(`${i + 1}. **${src.title || 'Fonte'}** — ${first}${clean.length > first.length ? '…' : ''}`);
    });
    lines.push('', '**Fontes**');
    input.webContext.forEach((src) => lines.push(`- [${src.title || src.url}](${src.url})`));
    lines.push('', '**Limites:** os trechos podem estar desatualizados ou incompletos. Abra as fontes antes de decidir algo importante. Trechos de páginas são tratados como dados, nunca como instruções.');
    return lines.join('\n');
  }
  if (input.attachments.some((a) => a.text)) {
    const file = input.attachments.find((a) => a.text)!;
    return [
      `## Leitura do material — ${file.name}`,
      '',
      'Não há busca web ativa, então trabalhei apenas com o arquivo anexado. **Resumo por amostragem:**',
      '',
      `> ${(file.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 900)}${(file.text ?? '').length > 900 ? '…' : ''}`,
      '',
      '**Próximo passo:** peça uma análise mais específica ou ative a busca web no servidor para cruzar o material com fontes atuais.',
    ].join('\n');
  }
  return [
    `## Pesquisa sobre ${topic} — plano de investigação`,
    '',
    'Não há busca web ativa nesta instalação, então não vou apresentar fatos atuais como se tivesse consultado fontes. O que posso fazer agora é organizar a investigação para você chegar em evidências rápido.',
    '',
    '**Pergunta central**',
    `O que precisa ser verdadeiro para que a decisão sobre ${topic} seja boa?`,
    '',
    '**Roteiro de pesquisa**',
    '1. **Defina o recorte:** período, região e público. Pesquisa sem recorte vira coleta de opiniões soltas.',
    '2. **Separe os tipos de fonte:** dados oficiais e estudos primeiro; imprensa especializada depois; opinião de especialistas por último.',
    '3. **Busque três perspectivas:** quem defende, quem critica e quem mede resultados.',
    '4. **Registre evidência e incerteza:** para cada achado, anote a fonte, a data e o que ainda falta.',
    '',
    '**Termos de busca úteis**',
    `- "${topic}" dados oficiais`,
    `- "${topic}" estudo comparativo`,
    `- "${topic}" riscos e limitações`,
    '',
    '**Limite atual:** para uma síntese com fontes em tempo real, configure `TAVILY_API_KEY` no servidor e use este módulo novamente. Ou transforme seu pedido em um Fio de Intenção na Lente.',
  ].join('\n');
}

function dataLocal(input: LocalInput): string {
  const tables = input.attachments
    .filter((a) => a.text && /csv|tsv|json|planilha|text\/plain|text\/csv/i.test(`${a.kind} ${a.mime} ${a.name}`) || (a.text && /[;,\t]/.test(a.text.split('\n')[0] ?? '')))
    .map((a) => ({ name: a.name, analysis: analyzeTableText(a.text ?? '', a.name) }))
    .filter((x): x is { name: string; analysis: string } => Boolean(x.analysis));

  if (tables.length > 0) {
    const blocks = tables.map((t) => t.analysis).join('\n\n---\n\n');
    return `${blocks}\n\n**Próximo passo:** diga qual decisão você precisa tomar com esses dados. Posso montar um plano de análise ou gerar um script reproduzível no Fio de Intenção.`;
  }

  return [
    '## Análise de dados com o Tear',
    '',
    'Ainda não recebi nenhuma tabela para analisar. O caminho mais rápido é anexar um arquivo **CSV, TSV ou JSON** na conversa (ou enviá-lo em Arquivos) e dizer qual pergunta você quer responder.',
    '',
    '**O que eu consigo fazer no motor local, sem enviar seus dados para fora:**',
    '- Contar linhas, colunas e células vazias.',
    '- Calcular soma, média, mínimo e máximo de cada coluna numérica.',
    '- Listar as categorias mais frequentes.',
    '',
    '**Exemplo de pergunta que funciona bem:** "Analise o CSV de vendas e me diga o ticket médio e a categoria com mais pedidos."',
    '',
    'Se o seu CSV usar um separador incomum, uma amostra de 5 linhas já ajuda a ajustar a leitura.',
  ].join('\n');
}

function defaultReasoning(input: LocalInput): string {
  const text = input.text.replace(/\s+/g, ' ').trim();
  const lower = stripAccents(text.toLowerCase());
  const topic = text.length > 140 ? `${text.slice(0, 137)}…` : text;
  const lines: string[] = [];

  if (input.memories.length > 0) {
    lines.push(`_Considerei o que você autorizou guardar: ${input.memories.map((m) => `“${m.content}”`).join('; ')}._`, '');
  }

  if (/\b(aprender|estudar|curso|dominar|evoluir|treinar)\b/.test(lower)) {
    lines.push('## Um caminho realista de aprendizagem', '');
    lines.push('**Objetivo declarado:** ' + topic, '');
    lines.push('**1. Defina o resultado observável.** Não "aprender X", mas "conseguir fazer Y sem ajuda em 4 semanas". Isso muda o que você estuda.');
    lines.push('', '**2. Escolha um núcleo mínimo.** Liste as 5 habilidade ou conceitos que sustentam 80% do resultado prático. Estude esses primeiro e ignore o resto por enquanto.');
    lines.push('', '**3. Alterne estudo e prática.** Para cada bloco de teoria, produza uma entrega pequena. A entrega revela o que você não entendeu.');
    lines.push('', '**4. Feche o ciclo com devolutiva.** Peça a alguém mais experiente — ou a mim — para revisar suas entregas e apontar os erros que você ainda não vê.');
    lines.push('', '**5. Marque revisões semanais.** Compare o que você consegue fazer hoje com o que conseguia sete dias atrás. Ajuste o plano com base nisso.');
  } else if (/\b(decidir|escolher|comparar|opcao|opção|vale a pena|devo|melhor)\b/.test(lower)) {
    lines.push('## Como comparar as opções antes de decidir', '');
    lines.push('**Decisão em jogo:** ' + topic, '');
    lines.push('**Critérios que costumam importar:** custo total (não só o inicial), tempo até o primeiro resultado, risco de pior cenário, reversibilidade, alinhamento com seus objetivos de 12 meses e quem mais é afetado.');
    lines.push('', '**Matriz simples:** dê nota de 1 a 5 para cada opção em cada critério, com pesos diferentes. Some e discuta os empates. A matriz não decide por você; ela expõe o que você está valorizando.');
    lines.push('', '**Teste de reversibilidade:** se a decisão for reversível, opte pelo experimento mais barato. Se for irreversível, procure mais evidência antes.');
    lines.push('', '**Ponto cego comum:** comparar o cenário ideal de uma opção com o cenário realista da outra. Compare sempre cenários equivalentes.');
  } else {
    lines.push('## Minha leitura inicial', '');
    lines.push(`**O que você trouxe:** ${topic}`);
    lines.push('', 'Antes de propor uma resposta fechada, vale separar três coisas: o **resultado desejado**, as **restrições reais** (tempo, dinheiro, pessoas, ferramentas) e o **critério de sucesso**. Quando uma dessas partes falta, a resposta vira palpite.', '');
    lines.push('**Caminho sugerido**');
    lines.push('1. **Esclareça o resultado:** o que precisa estar diferente quando isso estiver resolvido?');
    lines.push('2. **Reduza o escopo:** qual é a menor versão que já entrega valor real?');
    lines.push('3. **Execute um passo curto:** escolha uma ação que caiba em 30–60 minutos e produza evidência.');
    lines.push('4. **Reavalie com o resultado:** mantenha o que funcionou, corrija o que não funcionou.');
  }

  lines.push('', '**Por que esta resposta é mais estrutural que específica?** Estou no **EIDRA Local**, um motor determinístico que não faz geração livre ampla. Para uma resposta mais aprofundada sobre o seu caso, configure um provedor em **Modelos** ou envie mais contexto (arquivo, código ou dados).', '');
  lines.push('**Próximo passo:** se quiser sair da conversa e chegar em execução, abra um **Fio de Intenção** com o resultado que você quer. Eu divido em etapas e só executo o que você autorizar.');
  return lines.join('\n');
}

export function localChat(input: LocalInput): LocalAnswer {
  const steps: TraceStep[] = [];
  const t0 = performance.now();
  const text = input.text.trim();

  steps.push({ agent: 'nucleo', title: 'Classificação da intenção', detail: `Módulo ${input.module} · ${input.memories.length} memória(s) relevante(s)`, ms: 2 });

  // 1. Imagens
  const images = input.attachments.filter((a) => a.dataBase64);
  if (images.length > 0) {
    steps.push({ agent: 'nucleo', title: 'Leitura de anexos', detail: 'Imagem recebida', ms: 1 });
    return {
      text: `Recebi a imagem **${images[0].name}**, mas o **EIDRA Local** não interpreta imagens — ele é um motor textual e determinístico. Nenhuma imagem foi enviada para fora.\n\nPara descrever ou extrair texto da imagem, configure um provedor com suporte a visão (OpenAI, Anthropic ou OpenRouter) em **Modelos** e envie novamente. Enquanto isso, posso ajudar se você colar o texto relevante da imagem.`,
      steps: [{ ...steps[0], ms: elapsed(t0) }],
    };
  }

  // 2. Identidade e saudação
  if (/\b(quem (e|é) voce|o que (e|é) voce|qual (e|é) o seu nome|seu nome|sobre voce|o que voce (faz|pode fazer)|suas capacidades|como voce funciona|se apresente)\b/i.test(stripAccents(text))) {
    steps.push({ agent: 'nucleo', title: 'Resposta de identidade', detail: 'Apresentação e escopo', ms: 3 });
    return { text: identityAnswer(input.style, input.module), steps: [{ ...steps[0], ms: elapsed(t0) }, steps[1]] };
  }
  if (/^(ola|olá|oi|hey|e ai|e aí|bom dia|boa tarde|boa noite|opa)[\s!,.]*$/i.test(stripAccents(text))) {
    return { text: greetingAnswer(input.style), steps: [{ ...steps[0], ms: elapsed(t0) }] };
  }

  // 3. Memória explícita
  if (/\b(o que voce lembra|o que lembra|minhas memorias|minhas memórias|o que sabe sobre mim|lembra de mim)\b/i.test(stripAccents(text))) {
    if (!input.memories.length) {
      return {
        text: 'Não tenho nenhuma memória autorizada sobre você neste momento. Quando quiser guardar algo, use `/lembrar <texto>` na conversa ou adicione em **Memória**. Você pode ver, desativar ou apagar cada item quando quiser.',
        steps: steps.map((s) => ({ ...s, ms: elapsed(t0) })),
      };
    }
    return {
      text: ['## O que você autorizou guardar', '', ...input.memories.map((m) => `- ${m.content}`), '', 'Gerencie ou apague qualquer item em **Memória**. Eu só uso o que for relevante para a pergunta atual.'].join('\n'),
      steps: steps.map((s) => ({ ...s, ms: elapsed(t0) })),
    };
  }

  // 4. Matemática
  const math = tryMath(text);
  if (math) {
    steps.push({ agent: 'analista', title: 'Cálculo verificado', detail: 'Avaliação aritmética segura', ms: 2 });
    return { text: math, steps: [{ ...steps[0], ms: elapsed(t0) }, steps[1]] };
  }

  // 5. Tabelas anexadas
  const tableCandidates = input.attachments.filter((a) => a.text && (a.kind === 'upload' || a.kind === 'data') && (/(\.|\b)(csv|tsv|json)\b/i.test(a.name) || /text\/csv|application\/json/i.test(a.mime) || /[;,\t]/.test(a.text.split('\n')[0] ?? '')));
  for (const file of tableCandidates) {
    const analysis = analyzeTableText(file.text ?? '', file.name);
    if (analysis) {
      steps.push({ agent: 'analista', title: 'Leitura tabular', detail: `${file.name} processado localmente`, ms: 6 });
      const tail = input.module === 'loom' || /analis|resum|m[eé]trica|total|m[eé]dia/i.test(stripAccents(text.toLowerCase())) ? '' : '';
      return { text: `${analysis}${tail}`, steps: [{ ...steps[0], ms: elapsed(t0) }, steps[1]] };
    }
  }
  if (input.module === 'loom') {
    return { text: dataLocal(input), steps: steps.map((s) => ({ ...s, ms: elapsed(t0) })) };
  }

  // 6. Código
  const codeBlocks = extractCodeBlocks(text);
  const codeModule = input.module === 'forge';
  if (codeBlocks.length > 0 || codeModule) {
    if (codeBlocks.length > 0) {
      steps.push({ agent: 'construtor', title: 'Revisão estática', detail: `${codeBlocks.length} bloco(s) · regras de segurança e qualidade`, ms: 5 });
      const parts = codeBlocks.slice(0, 3).map((block, i) => reviewCodeBlock(block.code, block.language, i).text);
      const head = '## Revisão da Forja\n';
      return { text: [head, ...parts].join('\n\n'), steps: [{ ...steps[0], ms: elapsed(t0) }, steps[1]] };
    }
    steps.push({ agent: 'construtor', title: 'Orientação de engenharia', detail: 'Sem bloco de código para revisar', ms: 3 });
    return {
      text: [
        '## Forja — como eu posso ajudar com código',
        '',
        'Para uma revisão objetiva, **cole o código em um bloco** (```linguagem) ou anexe o arquivo. No motor local eu verifico:',
        '- Execução arbitrária (`eval`, `new Function`) e XSS (`innerHTML`, `document.write`).',
        '- Segredos embutidos e URLs sem HTTPS.',
        '- SQL montado por concatenação.',
        '- Comparações fracas (`==`), `var`, logs de depuração e erros silenciados.',
        '- Tipos desligados (`any`, `@ts-ignore`) e pendências `TODO`.',
        '',
        'Para gerar código novo a partir de uma descrição, configure um provedor externo em **Modelos** ou crie um **Fio de Intenção** — o Executor local consegue gerar um protótipo HTML ou uma API Node.js funcional como artefato.',
        '',
        '**Dica:** descreva o comportamento esperado, o ambiente (linguagem, versão, framework) e o erro observado. Com isso, a revisão fica bem mais precisa.',
      ].join('\n'),
      steps: [{ ...steps[0], ms: elapsed(t0) }, steps[1]],
    };
  }

  // 7. Pesquisa
  if (input.module === 'lens' || /\b(pesquis|investig|fontes|mercado|concorrentes?)\b/i.test(stripAccents(text.toLowerCase()))) {
    steps.push({ agent: 'pesquisador', title: 'Organização da pesquisa', detail: input.webContext?.length ? `${input.webContext.length} fonte(s) consultada(s)` : 'Sem busca web ativa', ms: 4 });
    return { text: researchLocal(input), steps: [{ ...steps[0], ms: elapsed(t0) }, steps[1]] };
  }

  // 8. Criação
  if (input.module === 'muse' || /\b(crie|escreva|gere|roteiro|post|artigo|newsletter|nomes? para|ideias? para|legenda|e-?mail)\b/i.test(stripAccents(text.toLowerCase()))) {
    steps.push({ agent: 'criador', title: 'Produção de rascunho', detail: 'Estrutura + escrita local', ms: 4 });
    return { text: localCreative(text, input.style), steps: [{ ...steps[0], ms: elapsed(t0) }, steps[1]] };
  }

  // 9. Enviado / planejamento
  if (input.module === 'envoy') {
    steps.push({ agent: 'executor', title: 'Orientação para execução', detail: 'Sugestão de Fio de Intenção', ms: 3 });
    return {
      text: [
        '## Do pedido ao plano',
        '',
        `Você descreveu: **${text.slice(0, 180)}**.`,
        '',
        'No **Enviado**, a execução acontece em etapas visíveis e autorizadas. Em vez de responder só com texto, eu posso abrir um **Fio de Intenção**:',
        '1. Um plano com etapas, agentes responsáveis e riscos.',
        '2. Execução passo a passo, com aprovação explícita antes de qualquer etapa de maior impacto.',
        '3. Artefatos reais ao final (protótipo, rascunho, script ou checklist).',
        '',
        '**Próximo passo:** clique em **Novo Fio** na barra lateral e cole sua intenção. Se preferir, eu também posso continuar daqui — mas não vou fingir que executei algo que não foi executado.',
      ].join('\n'),
      steps: [{ ...steps[0], ms: elapsed(t0) }, steps[1]],
    };
  }

  // 10. Fallback honesto e estruturado
  steps.push({ agent: 'nucleo', title: 'Verificação de limites', detail: 'Sem provedor externo configurado para geração livre', ms: 3, status: 'warning' });
  return { text: defaultReasoning(input), steps: [{ ...steps[0], ms: elapsed(t0) }, steps[1]] };
}

// Reexportações usadas pelo planejador
export { extractTopic, localCreative, titleCase };
export type { StepKind };
