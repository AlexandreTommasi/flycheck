# FlyCheck

Extensão VSCode que analisa código gerado com apoio de IA e devolve feedback
educativo através de um personagem: uma mosca que pousa nos trechos
problemáticos do código, guiando o aprendizado de quem ainda não tem domínio
técnico (estudantes iniciantes e criadores de MVP sem formação técnica em
"vibe coding").

Projeto desenvolvido como Trabalho de Conclusão de Curso (Engenharia de
Software, INATEL).

## Material da pesquisa

- `examples/` contém material da pesquisa com colegas, incluindo projetos de exemplo com falhas de segurança propositais.
- Não execute esses projetos; eles existem apenas para demonstração e avaliação da extensão.

## Status atual

- ✅ **Agente de Triagem** implementado: detecção de segredos expostos
  (OpenAI, Anthropic, Google/Gemini, Slack) e de 5 padrões de código
  perigosos via análise de AST (eval, SQL injection, innerHTML não
  sanitizado, TLS desabilitado). 21 testes automatizados passando.
- ✅ **Agente de Análise Contextual** implementado: usa LLM via sistema
  BYOK (apenas Anthropic implementado; OpenAI e Google são placeholders). Recebe o código e os achados da Triagem, identifica
  problemas sutis via tool use estruturado. Após a análise,
  `postProcessFindings` aplica o filtro defensivo (descarta achados de
  categorias defensivas sem sobreposição com a triagem, registrando em
  `discardedByCategory`) e a deduplicação por sobreposição de linhas —
  mesma lógica na extensão e no runner CLI. FlyCheck exibe apenas falhas
  concretas (`critical` e `important`), todas com feedback; o modelo é
  instruído a não gerar conselhos genéricos, e os que escaparem são
  descartados em código e registrados no histórico. 43 testes automatizados
  passando.
- ✅ **Agente de Feedback Educativo** implementado: converte achados técnicos
  em explicações didáticas (o que está errado, por que importa, consequência
  real, pergunta socrática, sugestão de correção). 1 chamada de LLM por
  achado em paralelo; todo achado que chega ao resultado final recebe
  feedback. `max_tokens` do modelo fixado em 500. 18 testes automatizados
  passando.
- ✅ **Sistema de logs do pipeline** implementado: cada execução grava um
  resumo estatístico em `packages/core/logs/runs.jsonl` (incluindo
  `discardedByCategory` e `discardedTotal`) e cada erro (truncamento,
  validação, exceção de API) uma linha detalhada em `errors.jsonl`, ligados
  por um `runId`. O comando `npm run log-summary` mostra o agregado. 26
  testes automatizados passando.
- ✅ **Controle de custo** implementado: medição de tokens por agente com
  estimativa de custo em USD (gravada em `runs.jsonl`); flags de economia
  `--only-triage`, `--no-feedback`, `--max-findings N`, `--yes`; prompt do
  Feedback envia só o bloco relevante (não o arquivo inteiro) com numeração
  de linha; prompt caching no sistema de prompt do Feedback (~1150 tokens).
- ✅ **Chave de API configurável na extensão** implementada: comando
  `FlyCheck: Configurar chave` guarda a chave na `SecretStorage` do VSCode
  (cofre de credenciais do sistema), com `FlyCheck: Remover chave` para
  apagá-la. Não precisa mais de `.env` nem reiniciar o editor. Sem chave, a
  análise oferece configurar em vez de falhar; se a API recusar a chave
  (401/403), oferece reconfigurar. O `core` segue sem importar `vscode`: a
  chave é injetada por construtor (`new AnthropicProvider({ apiKey })`), com
  `process.env` como fallback para o CLI.
  Total core: **212 testes** passando (13 arquivos). **108 testes** na extensão (14 arquivos).
  Total do monorepo: **320 testes**.
- ✅ **Integração com o VSCode** implementada (não validada em produção): o
  comando `FlyCheck: Analisar código` conecta o pipeline completo. Indicadores
  visuais e interativos implementados: bloco de destaque por severidade
  (`critical`/`important`), ícone de mosca na calha, balão de fala na primeira
  linha do bloco, CodeLens clicável (`🪰 FlyCheck: ver explicação da mosca`),
  lista hierárquica de achados na sidebar (`FindingsTreeProvider`) com nomes
  amigáveis em português para as 5 categorias da triagem, botões "Analisar
  novamente" e "Limpar achados" como ações no título da sidebar (`view/title`),
  painel WebView de feedback educativo (`FeedbackPanel` com `script-src 'none'`,
  sem scripts — rótulos em texto simples, nome amigável da categoria para os 5
  padrões da triagem, estado "sem explicação" com descrição técnica, reação
  automática a mudanças no store), badge com contagem de achados no Explorer,
  limpeza automática ao editar o arquivo, progressão exibida em notificação via
  `withProgress(Notification)` com etapas em português, botão "Ver detalhes" na
  notificação de erro para abrir o Output, aba de pré-visualização reutilizada
  ao clicar nos achados (`preview: true`), tentativas de feedback (`MAX_FEEDBACK_ATTEMPTS=3`
  — retenativa automática para qualquer achado com resposta inválida ou truncada),
  comando `FlyCheck: Limpar achados`, comando de desenvolvimento
  `FlyCheck: Mostrar achados de exemplo [dev]`. Ainda em desenvolvimento:
  painel Problems (Diagnostics).

## Como funciona (pipeline de agentes)

O FlyCheck analisa código em três etapas, cada uma feita por um agente
diferente dentro de `packages/core`:

1. **Triagem** *(implementado)* — determinística, sem uso de IA. Varre o
   repositório inteiro procurando segredos expostos e padrões de código
   perigosos conhecidos.
2. **Análise Contextual** *(implementado)* — usa um modelo de linguagem (LLM)
   para encontrar problemas mais sutis que a Triagem não detecta sozinha
   (lógica perigosa, falta de validação, edge cases). Retorna JSON
   estruturado via tool use (function calling).
3. **Feedback Educativo** *(implementado)* — converte cada achado técnico
   numa explicação didática: o que está errado, por que importa, um exemplo
   de consequência real, e uma pergunta socrática que estimula quem está
   aprendendo a pensar antes de ver a correção.

## Estrutura do projeto

```
packages/
├── core/                   # lógica de análise, sem depender do VSCode
│   ├── src/
│   │   ├── triage/         # Agente de Triagem (implementado)
│   │   │   ├── files.ts          # descoberta de arquivos no workspace
│   │   │   ├── dangerousPatterns.ts  # detecção via AST (Babel)
│   │   │   └── secrets.ts        # detecção de segredos (secretlint)
│   │   ├── analysis/       # Agente de Análise Contextual (implementado)
│   │   │   ├── index.ts          # analyzeProject — função principal
│   │   │   └── prompt.ts         # buildPrompt — monta o prompt para o LLM
│   │   ├── feedback/       # Agente de Feedback Educativo (implementado)
│   │   │   ├── index.ts          # generateFeedback — 1 chamada/achado em paralelo
│   │   │   └── prompt.ts         # buildFeedbackPrompt — extrai contexto e monta prompt
│   │   ├── logging/        # sistema de logs (infraestrutura, não é agente)
│   │   │   ├── runLogger.ts      # createRunLogger — runId, reportError, finish
│   │   │   ├── logWriter.ts      # escrita append nos arquivos .jsonl
│   │   │   ├── maskSecrets.ts    # mascara credenciais antes de gravar
│   │   │   └── types.ts          # RunSummary, PipelineErrorEvent, ErrorReporter
│   │   ├── providers/      # adaptadores de LLM (BYOK)
│   │   │   ├── anthropic.ts      # AnthropicProvider (real)
│   │   │   ├── openai.ts         # OpenAIProvider (placeholder)
│   │   │   ├── google.ts         # GoogleProvider (placeholder)
│   │   │   ├── errors.ts         # erros tipados que carregam a saída bruta da API
│   │   │   └── types.ts          # AIProvider, RawFinding, RawFeedback
│   │   └── types.ts        # tipos compartilhados (Finding, EducationalFeedback, TriageCategory)
│   ├── logs/               # gerado em execução, fora do Git (runs.jsonl, errors.jsonl)
│   └── test-scenarios/     # fixtures manuais de validação (positivo/negativo)
└── extension/              # extensão VSCode
    └── src/
        ├── commands/       # scanWorkspace, clearFindings, debug.loadSample
        ├── store/          # findingsStore — singleton de estado dos achados
        ├── decorations/    # a mosca pousando nos blocos de código
        ├── diagnostics/    # integração com o painel Problems
        ├── sidebar/        # painel lateral com a lista de achados
        └── webview/        # painel de explicação didática

docs/                       # especificação completa e roadmap do projeto
```

`packages/core` não depende de nenhuma API do VSCode — é testável de forma
isolada. Só `packages/extension` importa `core` e usa APIs do editor.

## Como rodar localmente

```bash
npm install
npm run build
```

Abra a pasta `packages/extension` no VSCode e pressione F5 para rodar a
extensão em modo de desenvolvimento.

## Como testar

```bash
npm run test:core              # roda os testes do core uma vez
npm run test:core:watch        # modo watch, re-executa ao salvar
npm run test:core:coverage     # gera relatório de cobertura
```

Validação manual do Agente de Triagem contra cenários de código realistas
(positivos e negativos para cada categoria detectada):

```bash
cd packages/core
npm run validate-triage
# ou contra um projeto real:
npm run validate-triage -- --path "C:\caminho\do\projeto"
```

Teste manual do Agente de Análise Contextual contra arquivos reais
(requer `ANTHROPIC_API_KEY` no arquivo `.env`):

```bash
cd packages/core
cp .env.example .env          # preencha com sua chave
npm run test-analysis-real
```

Comando oficial para rodar o pipeline completo contra qualquer pasta
(requer `ANTHROPIC_API_KEY`):

```bash
cd packages/core
npm run check                              # pergunta interativamente qual pasta analisar
npm run check -- "caminho/da/pasta"        # ou passe a pasta direto
npm run check -- . --only-triage           # só triagem (custo zero, sem API)
npm run check -- . --no-feedback           # triagem + análise, sem feedback
npm run check -- . --max-findings 10       # limita o feedback a 10 achados (critical first)
npm run check -- . --yes                   # pula a confirmação se >20 chamadas à API
```

O pipeline imprime o plano de execução com estimativa de chamadas à API antes
de começar. Se a estimativa ultrapassar 20 chamadas, pede confirmação (pule
com `--yes`). Ao final, mostra tokens consumidos e custo estimado por agente.

Teste manual do Agente de Feedback Educativo — smoke test com fixtures fixas,
ou pipeline completo contra um diretório real:

```bash
cd packages/core
npm run test-feedback-real                       # smoke test: 2 achados nas fixtures
npm run test-feedback-real -- --path "test-scenarios"  # todos os achados do diretório
```

## Logs do pipeline

Toda execução do pipeline (pelo `npm run check` ou pelo comando da extensão)
grava dois arquivos em `packages/core/logs/`, ligados por um `runId`:

- `runs.jsonl` — 1 linha por execução, só com números e categorias: quantos
  achados por severidade, quantos feedbacks saíram, duração.
- `errors.jsonl` — 1 linha por erro (truncamento, validação, exceção de API),
  com detalhe suficiente para investigar depois sem precisar reproduzir.

A pasta inteira está no `.gitignore`: é dado local de cada máquina, e o
`errors.jsonl` guarda a saída bruta da LLM (que pode citar trechos do código
analisado). Credenciais são mascaradas antes de qualquer escrita.

Para ver o agregado — média de achados, taxa de sucesso do Feedback ao longo
do tempo, quais categorias mais falham:

```bash
npm run log-summary              # da raiz do repositório
npm run log-summary -- --runs 5  # detalha as 5 execuções mais recentes
```

Detalhes do formato e das decisões de privacidade em
[`docs/sistema-de-logs.md`](docs/sistema-de-logs.md).

## Validação técnica (metodologia do TCC)

O diretório `validation/` contém um mini projeto Node/Express gerado no estilo
vibe coding, com vulnerabilidades plantadas e armadilhas de falso positivo.
O script `npm run validate` roda o pipeline completo sobre esse projeto e mede
objetivamente precisão, recall, falsos positivos e custo por execução.

```bash
# Pipeline completo (requer ANTHROPIC_API_KEY)
npm run validate

# Com múltiplas execuções para medir variância do LLM
npm run validate -- --runs 5

# Só Triagem + Análise, sem Feedback (mais barato)
npm run validate -- --runs 3 --no-feedback
```

Os resultados ficam em `validation/results/<data-hora>.json` e são versionados
(fazem parte do artigo do TCC). Ver `validation/README.md` para detalhes.

## Gerando o .vsix instalável

```bash
npm run package        # gera build/flycheck-<versao>.vsix
npm run verify-vsix    # confere o pacote sem abrir o VSCode
```

Instalar e testar num VSCode normal:

```bash
code --install-extension build/flycheck-0.0.1.vsix
# para desinstalar: code --uninstall-extension flycheck.flycheck
```

Depois de instalar, abra qualquer projeto JS/TS, rode
`FlyCheck: Configurar chave` e então `FlyCheck: Analisar código`. Não precisa
de `.env` nem de variável de ambiente — a chave vai para o cofre do sistema.

### Por que o empacotamento tem um passo de staging

Este é um monorepo com npm workspaces, então as dependências ficam hoisted no
`node_modules` da raiz e `packages/extension/node_modules` fica vazio. O
esbuild embute o `@flycheck/core` e quase todo o resto em
`dist/extension.js`, mas os pacotes `@secretlint/*` ficam externos de
propósito: eles resolvem o caminho das regras via `import.meta.url` em runtime,
e o bundling quebra essa resolução.

`scripts/package.mjs` resolve isso montando uma pasta de staging com o bundle,
os assets e um `package.json` que declara só os `@secretlint/*`, roda
`npm install` lá (o npm monta a árvore completa, incluindo as transitivas) e
só então chama o `vsce`. Sem isso o `.vsix` sairia sem o secretlint e a
Triagem quebraria na máquina do usuário final.

`scripts/verify-vsix.mjs` extrai o pacote gerado e, isolado do `node_modules`
do repositório, confere três coisas: que nenhuma fonte ou fixture vazou, que o
`@secretlint` carrega as regras e detecta um segredo de verdade, e que o bundle
ativa sem erro. Isso não substitui instalar num editor — só o VSCode exercita a
interface — mas pega a falha que mais dói: uma dependência ausente que só
aparece longe de quem empacotou.

## Qualidade de código

- **Lint**: `npm run lint` / `npm run lint:fix` (ESLint, incluindo uma regra
  que impede `packages/core` de importar `vscode`).
- **Typecheck**: `npm run typecheck`.
- **Formatação**: `npm run format` (Prettier).
- **Pre-commit**: Husky + lint-staged corrigem lint e formatação
  automaticamente antes de cada commit.
- **CI**: todo Pull Request para `main` precisa passar no job
  `build-and-test` (lint, typecheck, build, testes) antes de poder ser
  mergeado. A branch `main` é protegida contra push direto.

## Como contribuir (fluxo do grupo)

1. Crie uma branch a partir de `main`: `git checkout -b feature/nome-da-task`.
2. Faça as alterações e commits normalmente.
3. Suba a branch e abra um Pull Request: `gh pr create --fill`.
4. Aguarde o CI passar e peça revisão de outro membro do grupo.
5. Após aprovado, mergeie o PR (`gh pr merge --squash --delete-branch`).

## Documentação

- [`docs/flycheck-spec.md`](docs/flycheck-spec.md) — especificação completa
  do projeto: problema, objetivo, arquitetura, pesquisa e referências.
- [`docs/arquitetura-tecnica.md`](docs/arquitetura-tecnica.md) — referência
  técnica de cada pasta e arquivo: o que faz, como se conecta, fluxo de dados
  completo.
- [`docs/agentes/triagem.md`](docs/agentes/triagem.md) — documentação técnica
  do Agente de Triagem: categorias detectadas, contrato de saída, dependências,
  como testar.
- [`docs/agentes/analise-contextual.md`](docs/agentes/analise-contextual.md)
  — documentação técnica do Agente de Análise Contextual: interface pública,
  sistema BYOK, tool use, como testar.
- [`docs/agentes/feedback-educativo.md`](docs/agentes/feedback-educativo.md)
  — documentação técnica do Agente de Feedback Educativo: contrato de saída,
  estratégia de chamadas paralelas, contexto de código, como testar.
- [`docs/agentes/integracao-vscode.md`](docs/agentes/integracao-vscode.md)
  — documentação da integração com o VSCode: comando `flycheck.scanWorkspace`,
  como testar com F5, configuração da chave de API via `SecretStorage`,
  próximos passos.
- [`docs/sistema-de-logs.md`](docs/sistema-de-logs.md) — sistema de logs do
  pipeline: formato dos dois arquivos, ligação por `runId`, decisões de
  privacidade, mascaramento de segredos e como ler o resumo agregado.
- [`CLAUDE.md`](CLAUDE.md) — contexto e convenções do projeto para
  desenvolvimento assistido por IA.

## Equipe

- Alexandre Tommasi Alves — Engenharia de Software
- Matheus Augusto de Faria Silveira — Engenharia de Software
- Antonio Augusto D'Assumpção — Engenharia de Software
- Davi Padula Rabelo — Engenharia de Computação

**Orientador:** Prof. Daniel Albino Mosca Rodrigues

INATEL (Instituto Nacional de Telecomunicações).
