# EIDRA

EIDRA transforma intenção em execução. É um app full-stack em Next.js com chat em streaming, memória em três camadas, nove módulos de trabalho, nove agentes e o Fio de Intenção: ele quebra um pedido em etapas, pede aprovação nas etapas sensíveis e gera artefatos reais.

A inteligência roda sobre uma infraestrutura Multi-Provider compartilhada com quatro provedores: **EIDRA Local**, **Groq**, **Google Gemini** e **OpenRouter**. O roteador escolhe o provedor e o modelo gratuito conforme tarefa, complexidade, disponibilidade, limites gratuitos, recursos (visão, JSON, contexto longo) e latência medida. Modelos pagos nunca são usados, nem em fallback.

O **EIDRA Local** é um provedor generativo real: um modelo de linguagem aberto carregado no servidor pelo runtime **llama.cpp `llama-server`**, sem chamar nenhum serviço externo. Com ele, o app funciona sem nenhuma chave de API. Provedores externos e a pesquisa web (Tavily) são opcionais.

## Índice

1. [Apresentação](#apresentação)
2. [Arquitetura atual](#arquitetura-atual)
3. [Tecnologias utilizadas](#tecnologias-utilizadas)
4. [Instalação](#instalação)
5. [Configuração](#configuração)
6. [Inicialização do runtime](#inicialização-do-runtime)
7. [Configuração de provedores](#configuração-de-provedores)
8. [Funcionamento offline](#funcionamento-offline)
9. [Modos Local, Automático e Manual](#modos-local-automático-e-manual)
10. [Fios de Intenção](#fios-de-intenção)
11. [Testes](#testes)
12. [Requisitos de hardware](#requisitos-de-hardware)
13. [Limitações](#limitações)
14. [Hospedagem](#hospedagem)
15. [Instruções de publicação](#instruções-de-publicação)
16. [GitHub Pages x hospedagem completa](#github-pages-x-hospedagem-completa)

## Apresentação

- **Chat real**: respostas geradas por modelo de linguagem, com streaming SSE, histórico, continuidade de conversa e anexos.
- **Memória em três camadas**: preferências, contexto e correções por conta; comando `/lembrar`, recuperação contextual e feedback que corrige a memória.
- **Nove módulos e nove agentes**: Núcleo, Forja, Musa, Lente, Tear, Enviado, Mnemo, Mirada e Voz.
- **Fio de Intenção**: planejamento em quatro etapas (escopo → produção → checklist → revisão), com aprovação humana obrigatória em etapas sensíveis, execução em ordem e artefatos armazenados.
- **EIDRA Local generativo**: modelo aberto no próprio servidor, sem nuvem e sem chave de API.
- **Provedores externos gratuitos opcionais**: Groq, Google Gemini e OpenRouter, somente modelos gratuitos.
- **Segurança**: autenticação, isolamento por conta, validação de origem, limite de requisições e chaves que nunca saem do servidor.

## Arquitetura atual

```
Navegador (desktop ou celular)
        │ HTTPS/HTTP
        ▼
Next.js App Router (app/, components/)
        │
        ├── Rotas de API (app/api/): auth, chat, threads, arquivos, memórias, provedores
        │       │
        │       ▼
        │   lib/intelligence.ts + src/ (orquestrador, roteador, catálogo, painel)
        │       ├── LocalRuntimeAdapter ──► llama-server 127.0.0.1:8080 (loopback)
        │       ├── GroqAdapter ─────────► Groq API (opcional, modelo gratuito)
        │       ├── GeminiAdapter ───────► Google Gemini API (opcional, gratuito)
        │       └── OpenRouterAdapter ───► OpenRouter (opcional, somente :free)
        │
        └── SQLite (better-sqlite3) em data/eidra.db: contas, sessões, conversas,
            memórias, Fios, artefatos, auditoria, uso e configurações

site/ (HTML + CSS estáticos) ──► GitHub Pages (apresentação e documentação)
```

- O chat, o planejamento dos Fios e a execução de etapas usam o mesmo `Orchestrator` de `src/orchestrator.ts`.
- `lib/intelligence.ts` cria uma única instância por processo e usa `LocalRuntimeAdapter` no EIDRA Local. O `LocalAdapter` determinístico original em `src/providers/local.ts` foi preservado para testes e como ferramenta auxiliar.
- Ferramentas auxiliares determinísticas (cálculo exato, análise de CSV/JSON, contagem, revisão estática e consulta à memória) passam resultados ao modelo como `<dados_externos tipo="ferramenta_local">`; o texto final é sempre gerado pelo modelo.
- O planejamento local usa JSON Schema forçado (exatamente 4 etapas) e normalização operacional que garante a ordem escopo → produção → checklist → crítica, os agentes/módulos e a aprovação humana; títulos, descrições, resumo, premissas e riscos vêm do modelo.

### Estrutura de pastas

- `app/` — páginas e rotas de API (App Router)
- `components/` — interface, incluindo o painel de provedores em **Modelos**
- `lib/` — autenticação, banco, motor local determinístico original, plano do Fio e ponte `intelligence.ts`
- `src/` — infraestrutura Multi-Provider compartilhada (catálogo, roteador, orquestrador, módulos, painel e adaptadores)
- `site/` — site estático separado (landing e documentação) para GitHub Pages
- `tests/` — 89 testes automatizados (79 originais + 10 do runtime local com HTTP simulado)
- `scripts/` — setup/start/stop do runtime, testes reais e regressão
- `reports/` — relatórios de testes reais e de regressão
- `runtime/` — binário do llama.cpp e modelo GGUF (ignorado pelo Git)
- `.github/workflows/` — CI e publicação do site estático

## Tecnologias utilizadas

- **Next.js 16.5** (App Router), **React 19.3**, **TypeScript 5.9**, **Tailwind CSS 4.3**
- **better-sqlite3 13.2** (SQLite local)
- **Zod 4.6** (validação de entrada)
- **lucide-react**, **react-markdown**, **remark-gfm**, **geist**
- **llama.cpp `llama-server` b13494** e **Qwen2.5-1.5B-Instruct Q4_K_M** (GGUF)
- **Node.js 20+**
- **GitHub Actions** (CI e GitHub Pages)

## Instalação

Requisitos: Node.js 20 ou mais novo.

```bash
git clone https://github.com/Isaacson991-hub/eidra.git
cd eidra
npm ci
cp .env.example .env.local   # opcional: preencha só as chaves que quiser usar
npm run local:setup          # baixa llama.cpp b13494 e o GGUF (só Linux x86_64)
npm run local:start          # sobe o llama-server em 127.0.0.1:8080
npm run dev                  # http://localhost:3000
```

Para produção:

```bash
npm run build
npm run start
```

O banco SQLite fica em `data/eidra.db` por padrão. Use `DATABASE_PATH` para mudar o caminho. Autenticação, sessões, conversas, memórias, Fios de Intenção, artefatos, auditoria e consumo ficam no mesmo banco. Faça o build com o runtime parado para evitar falta de memória.

## Configuração

Todas as variáveis são opcionais. Veja `.env.example`.

- `EIDRA_LOCAL_ENABLED=1` — liga/desliga o provedor Local
- `EIDRA_LOCAL_URL=http://127.0.0.1:8080` — endpoint do runtime (só loopback/rede privada)
- `EIDRA_LOCAL_MODEL=eidra-local-1` — alias lógico esperado
- `EIDRA_LOCAL_MAX_TOKENS=768` — teto de saída por chamada
- `EIDRA_LOCAL_MAX_CONCURRENCY=1` — chamadas simultâneas ao runtime
- `EIDRA_LOCAL_TIMEOUT_MS=100000` — tempo máximo por chamada
- `EIDRA_LOCAL_API_KEY` — chave interna opcional; se definida, use a mesma no `llama-server` e no app
- `GROQ_API_KEY` — modelos gratuitos de chat da Groq (`openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `allam-2-7b`)
- `GEMINI_API_KEY` — família flash gratuita do Gemini (`gemini-3.5-flash-lite` padrão)
- `OPENROUTER_API_KEY` — somente modelos `:free` com preço zero
- `TAVILY_API_KEY` — pesquisa web no módulo Lente (não é usada no modo Local)
- `DATABASE_PATH` — caminho do SQLite (opcional)

Chaves antigas (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`) não são usadas pela camada nova. Perfis salvos como `openai` ou `anthropic` passam a usar o roteamento automático gratuito, sem apagar dados. Nunca faça commit de chaves reais: `.env`, `.env.local`, `.env.*.local`, `data/` e `runtime/` estão no `.gitignore`.

## Inicialização do runtime

O EIDRA Local usa:

- **Runtime:** llama.cpp `llama-server` build `b13494` (binário Linux x64, ~25 MB), em `runtime/llama/llama-b13494/llama-server`.
- **Modelo:** `Qwen2.5-1.5B-Instruct` quantização `Q4_K_M` (GGUF, ~1,1 GB), em `runtime/models/qwen2.5-1.5b-instruct-q4_k_m.gguf`.
- **Comando:** `--alias eidra-local-1 --host 127.0.0.1 --port 8080 -c 4096 -t <nproc> --parallel 1 --metrics --jinja`.
- **Capacidades:** 4096 tokens de contexto, 1 slot, até 768 tokens de saída por padrão, timeout de 100 s, concorrência 1, streaming SSE, `response_format` (`json_object` e `json_schema` forçado por gramática), ferramentas nativas (`tools` / `tool_calls`), `/health`, `/props` e `/metrics`.

```bash
npm run local:setup    # baixa llama.cpp b13494 e o GGUF; não baixa o que já existe
npm run local:start    # sobe llama-server em 127.0.0.1:8080 e espera /health
npm run local:stop     # encerra o processo
```

Em outro sistema ou arquitetura (inclusive Android), instale o `llama-server` oficial e aponte `EIDRA_LOCAL_URL` para ele; os scripts de instalação automática cobrem apenas Linux x86_64.

## Configuração de provedores

- Configure as chaves no `.env.local` do servidor ou nas variáveis de ambiente da hospedagem.
- Abra **Modelos** no app para ver o painel real: estado, modelo carregado, alias, versão do runtime, contexto, slots, temperatura, tokens/s (inclusive prompt), limite de saída, concorrência, timeout, chave interna, endpoint, última verificação e última geração. Use os botões **Testar conexão** e **Testar geração** para o Local; os demais provedores têm status, último teste, latência, erros recentes, consumo e limites.
- Chaves nunca saem do servidor: o painel mostra só os quatro últimos caracteres.
- O catálogo externo só aceita modelos gratuitos; modelos pagos são recusados antes de qualquer chamada e nunca entram em fallback.

## Funcionamento offline

Com o runtime local iniciado, o app funciona sem internet e sem chaves de API: chat, streaming, memória, nove módulos, anexos de texto, ferramentas auxiliares e Fios de Intenção usam só o `llama-server` em loopback e o banco SQLite local. No modo Local, nenhum texto, anexo ou memória sai para a web. A pesquisa web (Tavily) não é usada no modo Local.

## Modos Local, Automático e Manual

- **Local:** só o EIDRA Local. `allowFallback=false` efetivo, sem busca web, sem provedor externo e sem resposta determinística fingindo ser modelo. Se o runtime cair, o app informa indisponibilidade, preserva a conversa com uso 0/0 e não chama externos. Imagem no modo Local recebe uma mensagem honesta de limite (o modelo é de texto). No Fio, um erro local retorna HTTP 503 e a etapa fica `failed`.
- **Automático:** o Local participa como candidato real para todas as tarefas, com penalização em tarefas complexas; tarefas simples podem ir para o Local e tarefas de código/análise complexas preferem externos gratuitos quando configurados. Se o runtime estiver indisponível, o Local é pulado. Sem chaves externas, o Local assume tudo.
- **Manual:** a escolha do usuário é respeitada. Manual Local nunca sai do Local. Manual em provedor externo mantém o fallback visível já existente (sinalizado em `fallback=true` e na trilha) para não quebrar os testes de regressão anteriores.

## Fios de Intenção

Um Fio de Intenção quebra um pedido em quatro etapas ordenadas: escopo, produção, checklist e revisão. As etapas de código, conteúdo e pesquisa exigem aprovação explícita do usuário no servidor. A execução respeita a ordem, registra a trilha e gera artefatos armazenados no banco, disponíveis para download. No modo Local, o planejamento usa JSON Schema forçado pelo `llama-server` e a normalização do servidor garante ordem, agentes, módulos e aprovação.

## Testes

```bash
npm run typecheck
npm test                       # 89 testes: 79 originais + 10 do runtime local (fetch simulado)
npm run build
npm run local:start
npm run test:local             # 18 verificações reais de independência (app sem chaves externas)
npm run test:local:fio         # 5 verificações reais do Fio de Intenção no modo Local
npm run test:real              # testes reais contra provedores externos (usa as chaves do ambiente)
# com o servidor de produção rodando em BASE_URL (padrão http://127.0.0.1:3100):
npm run test:regression        # 34 verificações de regressão ponta a ponta
```

Os testes reais gravam `reports/local-independence-report.json`, `reports/local-fio-report.json` e `reports/integration-regression.json`. `test:local` sobe instâncias próprias do app nas portas 3102 e 3103 (o runtime precisa estar em `127.0.0.1:8080`); `test:local:fio` usa a porta 3104. A regressão cobre cadastro e login, isolamento entre contas, histórico, memória contextual, anexos, feedback, nove módulos, Fios de Intenção, aprovação e execução, artefatos, chat real em cada provedor, chat automático com fallback, painel e viewport/CSS mobile.

**Testes automatizados (simulados):** usam HTTP simulado e não exigem o modelo. É o que o CI do GitHub Actions executa.

**Testes reais:** exigem o runtime local iniciado e o modelo carregado. Não são executados no GitHub Actions porque o runner não tem o runtime nem o GGUF.

**Regressão:** o teste manual do OpenRouter usa `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` porque o modelo padrão `nvidia/nemotron-3-ultra-550b-a55b:free` estava degradado no provedor Nvidia em 20/12/2026 (HTTP 400 `DEGRADED function cannot be invoked`). O fallback para Groq funciona e é visível.

## Requisitos de hardware

Ambiente observado nas execuções desta entrega: Linux x86_64 sem GPU, 4 CPUs lógicos e cerca de 8 GB de RAM (o alvo informado do projeto é 2 vCPUs e 4 GB). Com o runtime carregado, o processo `llama-server` usou cerca de **1,90 GB de RSS** (medido de 1896 a 1901 MB). A velocidade variou com a carga do host: de cerca de **3 a 7 tokens/s** em momentos de contenção até **11 a 23 tokens/s** em prompts curtos; a primeira geração de cada chamada levou de 3 a 5 s. O planejamento de um Fio no modelo 1.5B levou de **42 a 104 s** (2 chamadas com JSON Schema) e cada etapa levou de **13 a 90 s**, conforme o tamanho da saída e a carga.

- **Mínimo prático:** 2 vCPUs, 4 GB de RAM (com folga em 8 GB), ~1,3 GB livres em disco para runtime + modelo. Sem GPU é possível usar, com a latência acima.
- **Alvo de 2 vCPUs / 4 GB:** o runtime cabe, mas o build do Next.js junto com o modelo pode estourar a memória. Faça o build com o runtime parado.
- **GPU:** não medida.
- **Concorrência:** 1 chamada por vez no runtime (`--parallel 1`, `EIDRA_LOCAL_MAX_CONCURRENCY=1`); chamadas extras aguardam na fila ou expiram no timeout.
- **Contexto:** 4096 tokens; respostas do chat local limitadas a 420 tokens por mensagem para caber no timeout.

## Limitações

- O modelo local é de texto: não interpreta imagens; no modo Local, anexos de imagem recebem uma mensagem honesta de limite.
- Executar o modelo nativamente em **Android** não está implementado nem foi comprovado. O acesso pelo navegador Android ao servidor na rede local funciona separadamente; foi testado apenas com requisição HTTP com User-Agent de Android e viewport mobile, sem aparelho físico.
- A qualidade do modelo 1.5B é limitada em tarefas longas; o chat local tem teto de 420 tokens e os Fios usam JSON Schema + normalização.
- Provedores externos gratuitos do OpenRouter podem ficar degradados ou com cota esgotada; o erro é tratado e o fallback é informado.
- O RSS do runtime é medido externamente; o campo `memoryUsedMb` do painel fica nulo porque o llama.cpp não o informa.
- A aplicação completa precisa de servidor Node.js e disco persistente; não é compatível com hospedagem estática.

## Hospedagem

**Aplicação completa:** recomendada em máquina Linux (VPS ou container) com 2 a 4 vCPUs, 4 a 8 GB de RAM, Node.js 20+, disco persistente para `data/` e `runtime/`, HTTPS na frente (proxy reverso) e o `llama-server` acessível só em loopback. Configure as chaves por variáveis de ambiente do servidor; nunca no repositório. O deploy da aplicação completa **não é automatizado** e **não foi validado** em infraestrutura pública nesta entrega.

**Site estático:** hospedado no GitHub Pages a partir da pasta `site/` via GitHub Actions.

## Instruções de publicação

- **Site estático (GitHub Pages):** publique na branch `main` ou rode o workflow **Publicar site estático no GitHub Pages** (`workflow_dispatch`). O workflow `.github/workflows/pages.yml` envia somente `site/` e publica em `https://isaacson991-hub.github.io/eidra/`. A origem do Pages precisa estar configurada como **GitHub Actions**.
- **CI:** o workflow `.github/workflows/ci.yml` roda em push/PR para `main`: verifica arquivos e segredos, `npm ci`, typecheck, `npm test` e `npm run build`. Ele não faz deploy da aplicação completa.
- **Aplicação completa:** faça o deploy manualmente em servidor próprio (build + `npm run start` + runtime local). Não publique `.env.local`, `data/` nem `runtime/`; não envie a aplicação completa para o GitHub Pages.

## GitHub Pages x hospedagem completa

| Recurso | GitHub Pages (`site/`) | Aplicação completa |
| --- | --- | --- |
| Landing, recursos e documentação | Sim | Sim |
| Chat com IA real e streaming | Não | Sim |
| Contas, login e isolamento | Não | Sim |
| Memória, histórico e anexos | Não | Sim |
| Fios de Intenção e artefatos | Não | Sim |
| EIDRA Local (llama.cpp) | Não | Sim, no servidor |
| Provedores externos opcionais | Não | Sim |

O GitHub Pages só entrega arquivos estáticos. Ele não executa servidor Next.js, rotas de API, SQLite com better-sqlite3, autenticação de backend nem llama.cpp. Por isso a EIDRA completa **não funciona no GitHub Pages**; a versão estática é apenas apresentação e documentação, sem simular IA real.

## Painel em Modelos

A página **Modelos** mostra para o Local: estado, disponibilidade, modelo carregado, alias, versão do runtime, contexto, slots, temperatura, tokens/s, limite de saída, concorrência, timeout, chave interna, endpoint, última verificação e última geração, e os botões **Testar conexão** e **Testar geração**. Os demais provedores seguem com status, último teste, latência, erros recentes, consumo e limites; chaves nunca saem do servidor (só os 4 últimos caracteres).

## Segurança e privacidade

- Sessão em cookie `httpOnly` e senha com hash scrypt; nenhum segundo sistema de autenticação ou banco foi criado.
- Validação de origem nas rotas de API, autenticação obrigatória e limite de requisições (inclusive nos testes de conexão/geração e no chat).
- O runtime do modelo escuta só em loopback por padrão, sem execução de código arbitrário e com limite de tokens, concorrência e timeout; a chave interna opcional evita uso por outros processos locais.
- No modo Local, nenhum texto, anexo ou memória sai para a web ou para APIs externas.
- Aprovação explícita no servidor para etapas de código, conteúdo e pesquisa; etapas rodam só em ordem.
- Upload de arquivos validado por conteúdo real (PNG, JPEG, GIF, WebP) e limite de tamanho de conteúdo.
- Limite de 200 memórias ativas por conta e auditoria das ações.
- Dados externos (memórias, anexos, resultados de ferramentas e entregas anteriores) delimitados nos prompts para reduzir risco de injeção.
- Telemetria de provedores guarda só metadados (latência, tokens, códigos de erro); nunca prompts ou respostas.
- Nenhum arquivo `.env.local`, banco, runtime ou modelo é rastreado no Git; o CI verifica arquivos e procura segredos comuns antes do build.

## Scripts

- `npm run dev`: servidor de desenvolvimento
- `npm run build`: build de produção
- `npm run start`: servidor de produção
- `npm run typecheck`: checagem de tipos
- `npm test`: 89 testes da infraestrutura (79 originais + 10 simulados do runtime local)
- `npm run test:local`: testes reais de independência do EIDRA Local
- `npm run test:local:fio`: teste real do Fio de Intenção no EIDRA Local
- `npm run test:real`: testes reais dos provedores externos
- `npm run test:regression`: regressão do app integrado
- `npm run local:setup`: baixa runtime e modelo do EIDRA Local
- `npm run local:start`: inicia o llama-server em loopback
- `npm run local:stop`: encerra o llama-server
- `npm run check`: typecheck + build + testes

## Alterações recentes

Veja [CHANGELOG.md](CHANGELOG.md).
