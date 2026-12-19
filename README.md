# EIDRA

EIDRA transforma intenção em execução. É um app full-stack em Next.js com chat, memória em três camadas, nove módulos de trabalho e o Fio de Intenção: ele quebra um pedido em etapas, pede aprovação nas etapas sensíveis e gera artefatos reais.

O motor padrão é o EIDRA Local e funciona sem nenhuma chave de API. Provedores externos (OpenAI ou compatível, Anthropic, Groq, OpenRouter) e a pesquisa web (Tavily) são opcionais.

## Módulos

Núcleo, Forja, Musa, Lente, Tear, Enviado, Mnemo, Mirada e Voz, com nove agentes.

## Como rodar

Requisitos: Node.js 20 ou mais novo.

```bash
npm install
cp .env.example .env.local   # opcional: preencha só as chaves que quiser usar
npm run dev                  # http://localhost:3000
```

Para produção:

```bash
npm run build
npm run start
```

O banco SQLite fica em `data/eidra.db` por padrão. Use `DATABASE_PATH` para mudar o caminho.

## Variáveis de ambiente

Todas são opcionais. Veja `.env.example`.

- `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL`
- `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`
- `GROQ_API_KEY`, `GROQ_MODEL`
- `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`
- `TAVILY_API_KEY` (pesquisa web no módulo Lente)
- `DATABASE_PATH`

Nunca faça commit de chaves reais. `.env.local` e `data/` estão no `.gitignore`.

## Estrutura

- `app/` páginas e rotas de API (App Router)
- `components/` interface
- `lib/` autenticação, banco, provedores, motor local e plano do Fio de Intenção

## Segurança

- Sessão em cookie `httpOnly` e senha com hash scrypt.
- Validação de origem nas rotas de API e limite de tamanho no corpo das requisições.
- Aprovação explícita no servidor para etapas de código, conteúdo e pesquisa; etapas rodam só em ordem.
- Upload de arquivos validado por conteúdo real (PNG, JPEG, GIF, WebP).
- Limite de 200 memórias ativas por conta e auditoria das ações.
- Dados externos (memórias e entregas anteriores) delimitados nos prompts para reduzir risco de injeção.

## Scripts

- `npm run dev`: servidor de desenvolvimento
- `npm run build`: build de produção
- `npm run start`: servidor de produção
- `npm run typecheck`: checagem de tipos
