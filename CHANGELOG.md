# Changelog

## [1.1.0] — 2026-12-20

Sincronização da implementação completa do EIDRA Local com o repositório GitHub, auditoria de segurança, site estático para GitHub Pages, CI/CD e documentação.

### Adicionado

- **EIDRA Local generativo real**: runtime `llama.cpp llama-server` build `b13494` com `Qwen2.5-1.5B-Instruct` Q4_K_M (GGUF), alias `eidra-local-1`, contexto de 4096 tokens, streaming SSE, `/health`, `/props`, métricas, tool calling, JSON Schema/JSON Object, controle de concorrência, timeout, cancelamento e retry de resposta vazia em `src/providers/local-runtime.ts`.
- **Infraestrutura Multi-Provider compartilhada** em `src/`: catálogo gratuito, roteador, orçamento de saúde/limites, orquestrador, módulos, painel e adaptadores para Local, Groq, Gemini e OpenRouter.
- **Rotas de painel e teste local**: `app/api/providers/route.ts`, `app/api/providers/[id]/test/route.ts` e `app/api/providers/local/generate/route.ts`.
- **Ponte do app** `lib/intelligence.ts` com `AppLocalAdapter` (ferramentas auxiliares determinísticas + geração pelo modelo local).
- **Scripts de operação e testes reais**: `scripts/local-setup.sh`, `scripts/local-start.sh`, `scripts/local-stop.sh`, `scripts/local-test.ts`, `scripts/local-fio-test.ts`, `scripts/real-test.ts` e `scripts/regression.ts`.
- **Testes do runtime local** em `tests/unit/local-runtime.test.ts` (10 novos testes com HTTP simulado; total de 89).
- **Relatórios de evidência**: `reports/local-independence-report.json` (18/18), `reports/local-fio-report.json` (5/5) e `reports/integration-regression.json`.
- **Site estático separado** em `site/` (`index.html`, `docs.html`, `styles.css`) com apresentação, recursos, prévia visual sem simular IA e documentação, publicado no GitHub Pages.
- **CI/CD**: `.github/workflows/ci.yml` (instalação, verificação de arquivos e segredos, tipos, testes, build) e `.github/workflows/pages.yml` (publicação do site estático no GitHub Pages).
- **Documentação**: `CHANGELOG.md` e README com arquitetura, tecnologias, instalação, configuração, modos, Fios de Intenção, testes, hardware, limitações, hospedagem e diferença entre GitHub Pages e aplicação completa.
- **Variáveis de ambiente** `EIDRA_LOCAL_*` documentadas em `.env.example`.

### Alterado

- `lib/ai.ts`: prompts compactos para o modelo local, `PLAN_JSON_SCHEMA` com limites de tamanho, `normalizeLocalStages` (brief → produção → checklist → revisão, agentes, módulos e aprovação) e detecção de modo local também no automático sem chaves externas.
- `app/api/chat/route.ts`: chat Local generativo com streaming, bloqueio de fallback externo no modo Local, mensagem honesta de indisponibilidade e limite de imagem.
- `app/api/threads/route.ts` e `app/api/threads/[id]/steps/[stepId]/route.ts`: planejamento e execução pelo modelo local, HTTP 503 quando o runtime local cai, mantendo ordem das etapas e aprovação humana.
- `app/api/settings/route.ts`, `app/api/auth/register/route.ts` e demais rotas: preservação das validações de origem, autenticação e limites de requisição.
- `app/app/models/page.tsx` e `components/ModelsForm.tsx`: painel do Local com estado, modelo, versão, contexto, slots, temperatura, tokens/s, última verificação/geração e botões “Testar conexão” e “Testar geração”.
- Interface (`app/page.tsx`, `components/ChatView.tsx`, páginas de chat, agentes e memória): seleção dos modos Local, Automático e Manual e exibição do provedor/modelo reais.
- `scripts/regression.ts`: o teste manual do OpenRouter passou a usar `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`, após confirmar que o modelo padrão `nvidia/nemotron-3-ultra-550b-a55b:free` está degradado no provedor Nvidia (HTTP 400 `DEGRADED function cannot be invoked`). A verificação de perfil OpenRouter e de modelo `:free` não foi enfraquecida.
- `scripts/regression.ts` e `scripts/local-test.ts`: a verificação de recuperação de memória pelo modelo local aceita paráfrase do modelo (por exemplo, "resposta breve" em vez de "respostas curtas"), exigindo o sentido e o tema TypeScript guardados. O modelo havia recuperado a memória corretamente, mas com outra palavra.
- `README.md`: documentação completa da versão atual.
- `package.json`: scripts `test:local`, `test:local:fio`, `local:setup`, `local:start`, `local:stop` e `check`.
- `.gitignore`: ignora `runtime/`, `data/`, `.env.local` e artefatos de build.
- `next.config.ts`: `serverExternalPackages` para `better-sqlite3`, cabeçalhos de segurança e origens de desenvolvimento permitidas.
- `typescript` e demais configurações permanecem compatíveis com o projeto original.

### Preservado

- Autenticação por sessão em cookie `httpOnly` com senha em scrypt, banco SQLite, isolamento entre contas, memória em camadas, nove módulos, nove agentes, Fios de Intenção com aprovação humana, artefatos, auditoria e consumo.
- `LocalAdapter` determinístico original em `src/providers/local.ts`, mantido como ferramenta auxiliar e para testes.
- Provedores externos Groq, Google Gemini e OpenRouter com roteamento apenas de modelos gratuitos e fallback visível no modo automático/manual externo.
- Os 79 testes automatizados originais.

### Segurança

- Auditoria das rotas privadas: autenticação obrigatória nas rotas de dados, validação de origem em mutações, limite de tamanho de corpo, limite de upload, validação de imagem pelo conteúdo real, mascaramento de credenciais e nenhuma chave real rastreada no Git.
- Runtime local restrito a loopback por padrão, com chave interna opcional e limites de tokens, concorrência e timeout.
- Nenhum arquivo `.env.local`, banco, runtime ou modelo é enviado ao repositório.

### Limitações conhecidas

- A aplicação completa não roda no GitHub Pages; apenas o site estático em `site/`.
- Execução nativa do modelo em Android não está implementada nem comprovada.
- O modelo local é de texto e não interpreta imagens.
- O ambiente de teste não tem GPU; o desempenho varia com a carga e os números medidos estão no README.
