# Arquitetura Técnica — FlyCheck

Documento de referência técnica do projeto. Descreve o propósito de cada
pasta e arquivo dentro do monorepo, as decisões de design tomadas e como
as peças se conectam.

---

## Visão geral do monorepo

```
flycheck/
├── packages/
│   ├── core/        ← lógica de análise pura (sem VSCode)
│   └── extension/   ← extensão VSCode (usa core)
├── validation/      ← validação técnica para o TCC
│   ├── project/     ← mini projeto com vulnerabilidades plantadas
│   ├── EXPECTED.md  ← gabarito legível
│   ├── expected.json ← gabarito em formato de máquina
│   ├── results/     ← resultados das execuções (versionado)
│   └── README.md    ← como rodar e interpretar os resultados
├── docs/            ← documentação técnica do projeto
├── CLAUDE.md        ← contexto para desenvolvimento assistido por IA
├── README.md        ← visão geral do projeto
├── eslint.config.js ← regras de lint para todo o monorepo
├── tsconfig.base.json
└── package.json     ← workspaces NPM
```

**Separação de responsabilidades:** `packages/core` não importa nenhuma API
do VSCode — é uma biblioteca Node.js pura, testável de forma isolada.
`packages/extension` importa `core` e usa as APIs do editor. Essa separação
é reforçada por uma regra de ESLint que proíbe `import 'vscode'` dentro de
`packages/core`.

---

## `packages/core` — Lógica de análise

### Raiz do pacote

| Arquivo / Pasta          | O que faz |
| ------------------------ | --------- |
| `package.json`           | Declara o pacote `@flycheck/core`. Define scripts: `test`, `build`, `check`, `validate-triage`, `test-analysis-real`, `test-feedback-real`, `validate`. Lista dependências: `@anthropic-ai/sdk`, `@babel/*`, `@secretlint/*`, `fast-glob`. |
| `tsconfig.json`          | Configuração TypeScript do core. Estende `tsconfig.base.json` da raiz. |
| `vitest.config.ts`       | Configuração do Vitest. Inclui `src/**/*.test.ts` e `scripts/**/*.test.ts`, exclui `node_modules`, `dist` e `test-scenarios`. |
| `.env.example`           | Template de variáveis de ambiente. Contém `ANTHROPIC_API_KEY`. Copiar para `.env` antes de rodar `test-analysis-real`. |
| `src/index.ts`           | Ponto de entrada público do pacote. Re-exporta tudo de `types`, `triage`, `analysis`, `feedback`, `providers` e `logging`. |
| `logs/`                  | **Não versionado** (`.gitignore`). Gerado em tempo de execução: `runs.jsonl` (resumo por execução) e `errors.jsonl` (erros detalhados). Ver [`docs/sistema-de-logs.md`](sistema-de-logs.md). |
| `src/index.test.ts`      | Smoke test do entrypoint: verifica que `scanWorkspace` e `generateFindingId` são funções exportadas. |
| `src/types.ts`           | **Tipos centrais compartilhados por todos os agentes.** Exporta `Finding`, `TriageCategory`, `EducationalFeedback`, `SupportedLanguage` e `generateFindingId`. Ver seção abaixo. |

---

### `src/types.ts` — Tipos centrais

Contém os exports usados em todo o pipeline:

```typescript
type SupportedLanguage = "pt-BR";
// Novos idiomas adicionados aqui; cada provider lança erro até implementar.
```
Controla o idioma do feedback gerado pelo Agente de Feedback Educativo.
Mesmo padrão BYOK: interface define o contrato, providers implementam individualmente.

```typescript
type TriageCategory =
  | "exposed-secret" | "dangerous-eval" | "sql-injection"
  | "unsafe-innerHTML" | "tls-disabled"
```
Enum fechado das categorias que o Agente de Triagem pode produzir. Usado
internamente em `triage/` para garantir tipagem estrita; ao construir um
`Finding`, é atribuído a `category: string` (subconjunto válido).

```typescript
interface Finding {
  id: string;                    // sha256(file:startLine:category)[0:12]
  file: string;                  // caminho absoluto do arquivo analisado
  startLine: number;             // linha onde o problema começa (1-indexed)
  endLine: number;               // linha onde o problema termina (1-indexed)
  severity: "critical" | "important";
  category: string;              // texto livre — TriageCategory ou livre (LLM)
  origin: "triage" | "analysis" | "feedback";
  technicalDescription: string;  // descrição técnica detalhada do problema
}
```
Saída padrão de todos os agentes. `category` é `string` (não enum) porque
agentes LLM categorizam livremente.

```typescript
function generateFindingId(file, startLine, category): string
```
Gera o `id` do `Finding` via SHA-256. Determinístico: o mesmo problema no
mesmo arquivo e linha sempre gera o mesmo ID, permitindo deduplicação.

---

### `src/triage/` — Agente de Triagem

Primeiro agente do pipeline. **Determinístico, sem LLM.** Detecta problemas
que podem ser identificados com certeza por análise estática (AST + regex).

| Arquivo               | O que faz |
| --------------------- | --------- |
| `index.ts`            | **Ponto de entrada do agente.** Exporta `scanWorkspace(rootPath)` e re-exporta `findFiles` (usado pelos orquestradores para contar `totalFiles` no log da execução). Chama `findFiles`, depois para cada arquivo executa `detectSecrets` e `detectDangerousPatterns` em paralelo (`Promise.all`). Achata e retorna o resultado. |
| `files.ts`            | Exporta `findFiles(rootPath)`. Usa `fast-glob` para descobrir arquivos `*.{js,ts,jsx,tsx}` no workspace, ignorando `node_modules`, `dist`, `out` e arquivos de teste (`*.test.*`, `*.spec.*`). Retorna caminhos absolutos com barras normais `/` (comportamento do fast-glob no Windows). |
| `secrets.ts`          | Exporta `detectSecrets(filePath)` e `getEngine()`. Usa `@secretlint/node` com o preset recomendado + regra customizada para chaves Google (`AIzaSy[A-Za-z0-9_-]{33}`). A engine é singleton lazy (criada na primeira chamada, reutilizada nas seguintes). Retorna `Finding[]` com `origin: "triage"` e `category: "exposed-secret"`. |
| `dangerousPatterns.ts`| Exporta `detectDangerousPatterns(filePath)`. Usa `@babel/parser` para gerar a AST do arquivo e `@babel/traverse` para visitá-la. Detecta 4 categorias: `dangerous-eval`, `sql-injection`, `unsafe-innerHTML`, `tls-disabled`. Faz interop com `@babel/traverse` para funcionar tanto em CJS quanto ESM. |
| `index.test.ts`       | **20 testes.** Cobre as 4 categorias de padrões perigosos (positivos e negativos), detecção de segredos (Slack, OpenAI, Anthropic, Google, process.env seguro) e integração do `scanWorkspace` (ignora node_modules, garante `origin`/`id`). |

Para detalhes ver [`docs/agentes/triagem.md`](agentes/triagem.md).

---

### `src/analysis/` — Agente de Análise Contextual

Segundo agente do pipeline. **Usa LLM via sistema BYOK.** Encontra problemas
sutis que análise estática não detecta.

| Arquivo        | O que faz |
| -------------- | --------- |
| `index.ts`     | **Ponto de entrada do agente.** Exporta `analyzeProject`, `postProcessFindings`, `applyDefensiveFilter`, `deduplicateByRange`, `isDefensiveCategory`, `DEFENSIVE_CATEGORIES`, `SECURITY_EXCEPTION_TERMS`, `TRIAGE_CRITICAL_CATEGORIES`. `analyzeProject` percorre os arquivos em série: lê o conteúdo, chama `provider.analyzeCode`, mapeia os `RawFinding[]` para `Finding[]` (com `expandToBlock` e deduplicação por id), e retorna os achados ordenados por severidade e depois por linha — sem limite por arquivo. Uma falha do provider é reportada via `onError` como `api-exception` e relançada. `postProcessFindings(triageFindings, analysisFindings)` é a função canônica de pós-processamento: aplica `applyDefensiveFilter` (descarta achados de categorias defensivas sem sobreposição de linha com triagem, registrando em `discardedByCategory`; cappa `"critical"` fora das categorias da Triagem para `"important"`) e depois `deduplicateByRange` (remove sobreposições de linha). Retorna `{ findings, discardedByCategory, cappedCriticalByCategory }`. **Regra de exceção de segurança:** `isDefensiveCategory` verifica primeiro se a categoria contém algum dos termos de `SECURITY_EXCEPTION_TERMS` ("auth", "access-control", "permission", "ownership", "idor", "privilege", "csrf", "session") — se sim, retorna `false` imediatamente, nunca descartando falhas de autenticação/autorização/controle de acesso mesmo que a categoria comece com "missing-". É chamada tanto pelo runner CLI quanto pela extensão, garantindo comportamento idêntico. FlyCheck exibe apenas falhas concretas (`critical` e `important`) — não há severidade `"suggestion"`. |
| `prompt.ts`    | Exporta `buildPrompt(code, triageFindings, fileName)`. Monta o prompt enviado ao LLM: inclui o código completo com numeração de linhas, a lista de achados já encontrados pela triagem (para o modelo não repetir), instruções de calibração de severidade e filtro de ruído (apenas `"critical"` e `"important"`, sem `"suggestion"`), e instrução para chamar `report_findings` com os problemas encontrados. |
| `index.test.ts`| **45 testes** no arquivo. Cobre: mapeamento para `Finding`, lista vazia, múltiplos arquivos, filtragem por arquivo, `api-exception` com relançamento, operação sem `onError`, bounds inválidos, `expandToBlock`, deduplicação por id; sem limite por arquivo (6+ achados passam todos); ordenação por severidade depois por linha; `isDefensiveCategory` (exact match, prefix, categorias removidas, exceção de segurança para "missing-authentication-check" e similares); `applyDefensiveFilter` (descarte de defensivos sem sobreposição, conservação com sobreposição, cap de critical, prefixos defensivos, contagem por categoria); `deduplicateByRange` (sobreposição de linhas, tiebreaker triage > analysis, arquivos distintos, adjacência); `postProcessFindings` (pass-through de triagem, descarte de defensivos e registro em `discardedByCategory`, exceção de segurança — "missing-authentication-check" mantido sem sobreposição de triagem, 4 categorias removidas não são defensivas, defensivo COM sobreposição mantido); `getProvider` para os 3 providers. |

Para detalhes ver [`docs/agentes/analise-contextual.md`](agentes/analise-contextual.md).

---

### `src/feedback/` — Agente de Feedback Educativo

Terceiro agente do pipeline. **Usa LLM via sistema BYOK.** Converte achados
técnicos em explicações didáticas para desenvolvedores sem formação técnica.

| Arquivo        | O que faz |
| -------------- | --------- |
| `index.ts`     | **Ponto de entrada do agente.** Exporta `generateFeedback(findings, code, provider, language?, onError?)` e `findInvalidFields(raw)`. Processa cada achado em paralelo com `Promise.allSettled` — 1 chamada de LLM por achado. Para qualquer achado cujo feedback seja rejeitado pela validação (`findInvalidFields` retorna campos) ou cuja resposta seja truncada/malformada (`TruncatedResponseError` / `MalformedResponseError`), retenativa automaticamente até `MAX_FEEDBACK_ATTEMPTS = 3` vezes antes de desistir. Erros de API (`api-exception`) não são retriados — relançados imediatamente. Mantém o fallback de texto seguro para `dangerous-eval` e `unsafe-innerHTML` quando a resposta é válida mas o campo `suggestedFix` ainda usa o padrão perigoso. Registra quantas tentativas foram necessárias via `console.warn` quando `attempt > 1`. Cada exclusão final é reportada via `onError` classificada em `truncation`, `validation` ou `api-exception`. Retorna `EducationalFeedback[]` na mesma ordem dos achados de entrada. |
| `prompt.ts`    | Exporta `buildFeedbackPrompt(finding, code)` e `extractCodeContext(code, startLine, endLine)`. Extrai um trecho de contexto ao redor do achado (±5 linhas, ou arquivo inteiro se ≤ 40 linhas). Monta prompt com calibração de tom e exemplos bom/ruim. |
| `index.test.ts`| **37 testes.** Usa `FakeProvider` sem chamada real à API. Cobre: lista vazia → sem chamadas, mapeamento correto de `findingId`, múltiplos achados na ordem correta, processamento paralelo verificado por ordem de resolução de promises, código correto por arquivo, arquivo ausente no mapa usa string vazia, provider que lança exceção em um achado (demais retornados), feedback com campo vazio ou markup suspeito (excluído sem afetar os demais), `findInvalidFields` isoladamente, reporte de erro para cada um dos três tipos (incluindo o caso sem `onError`), e a lógica de retentativas: inválido na 1.ª tentativa + válido na 2.ª → achado recebe feedback; inválido nas 3 tentativas → achado descartado. |

Para detalhes ver [`docs/agentes/feedback-educativo.md`](agentes/feedback-educativo.md).

---

### `src/providers/` — Adaptadores de LLM (BYOK)

Implementações do sistema Bring Your Own Key. Cada provider implementa a
mesma interface `AIProvider`, abstraindo o SDK e o formato de resposta de
cada fornecedor.

| Arquivo         | O que faz |
| --------------- | --------- |
| `types.ts`      | Define as interfaces do sistema de providers: `AIProvider` (contrato com `analyzeCode` e `generateFeedback`), `RawFinding` (formato bruto da análise contextual), `RawFeedback` (formato bruto do feedback educativo), `ProviderName` e `ProviderOptions` (`{ apiKey?: string }` — injeção de chave BYOK). |
| `errors.ts`     | Erros tipados que carregam a saída bruta da API para o log: `TruncatedResponseError` (`stop_reason: "max_tokens"` — guarda `rawResponse`, `stopReason` e o contexto do achado) e `MalformedResponseError` (modelo respondeu sem chamar a tool). Sem eles, o conteúdo parcial se perderia e o erro ficaria impossível de investigar depois. Exporta também `MissingApiKeyError` (nenhuma chave disponível — classe dedicada para a extensão oferecer "Configurar agora" sem comparar texto de mensagem). |
| `anthropic.ts`  | Implementa `AnthropicProvider`. Recebe `ProviderOptions` no construtor e resolve a chave em `resolveApiKey()` na hora da chamada: `options.apiKey` (extensão, via SecretStorage) e, como fallback, `process.env.ANTHROPIC_API_KEY` (scripts de CLI). Sem nenhuma das duas, lança `MissingApiKeyError`. Usa tool use com `tool_choice: { type: "any" }` para `report_findings` (análise) e `provide_feedback` (feedback). Garante JSON válido na saída. Lança os erros tipados de `errors.ts` preservando `response.content`. Modelo: `claude-haiku-4-5-20251001`. |
| `openai.ts`     | `OpenAIProvider` — placeholder. Lança erro `TODO` ao chamar `analyzeCode` ou `generateFeedback`. Será implementado com o SDK oficial `openai` lendo `OPENAI_API_KEY`. |
| `google.ts`     | `GoogleProvider` — placeholder. Lança erro `TODO` ao chamar `analyzeCode` ou `generateFeedback`. Será implementado com `@google/generative-ai` lendo `GOOGLE_API_KEY`. |
| `index.ts`      | Re-exporta `AnthropicProvider`, `OpenAIProvider`, `GoogleProvider`, `AIProvider`, `RawFinding`, `RawFeedback`, `TruncatedResponseError` e `MalformedResponseError`. Exporta `getProvider(name, options?)` — factory que recebe o nome do provedor e repassa `ProviderOptions` (a chave) para a instância. Exporta `PROVIDER_ENV_VARS`, o mapa provedor → variável de ambiente usada como fallback. |

---

### `src/logging/` — Sistema de logs do pipeline

Camada de **infraestrutura**, não um agente. É o único lugar do core que
escreve em disco: os agentes continuam puros e apenas *reportam* eventos
através do callback `ErrorReporter`, que o orquestrador injeta.

```
agentes (puros)  --onError(event)-->  RunLogger (infra)  --appendFileSync-->  logs/*.jsonl
```

| Arquivo          | O que faz |
| ---------------- | --------- |
| `types.ts`       | `RunSummary` (linha de `runs.jsonl`), `PipelineErrorEvent` (união discriminada por `errorType`: `truncation`, `validation`, `api-exception`), `ReportedError` (o evento sem `runId`/`timestamp`, que é o que os agentes emitem) e `ErrorReporter`. |
| `runId.ts`       | `createRunId()` — `${Date.now()}-${sufixo aleatório}`. Sem dependência externa: a unicidade só precisa valer entre execuções na mesma máquina. |
| `maskSecrets.ts` | `maskSecrets(text)` e `SECRET_PLACEHOLDER`. Substitui chaves OpenAI/Anthropic/Google/Slack/GitHub/AWS, blocos de chave privada, tokens `Bearer`, valores atribuídos a `apiKey`/`token`/`senha` e blobs longos de alta entropia por `[SEGREDO OCULTADO]`. |
| `logWriter.ts`   | `resolveLogDir()`, `appendRunSummary()`, `appendErrorEvent()`, constantes `RUNS_FILE`/`ERRORS_FILE`. Cria a pasta se preciso e grava 1 linha JSON por chamada. O diretório padrão é resolvido a partir de `__dirname` (não do cwd) e pode ser trocado por `FLYCHECK_LOG_DIR`. |
| `runLogger.ts`   | `createRunLogger({ targetPath, logDir? })` → `{ runId, reportError, finish(stats) }`. É a interface usada pelos orquestradores. Aplica `maskSecrets` em todo `rawResponse` no único ponto de escrita, calcula `findingsBySeverity` e `durationMs`, e engole falhas de escrita com `console.warn` — um log quebrado nunca pode derrubar uma análise. |
| `index.ts`       | Re-exporta a API pública do módulo. |
| `*.test.ts`      | **26 testes** somados: `maskSecrets` (10), `logWriter` (7), `runLogger` (6), `runId` (3). |

Para detalhes do formato e das decisões de privacidade ver
[`docs/sistema-de-logs.md`](sistema-de-logs.md).

---

### `scripts/` — Scripts de desenvolvimento

Não fazem parte da biblioteca publicada. Usados em desenvolvimento local.

| Arquivo                   | O que faz |
| ------------------------- | --------- |
| `pipeline-runner.ts`      | Módulo compartilhado (não executável diretamente). Exporta `printFeedback`, `buildCodeMap` e `runPipeline` — lógica comum usada por `check.ts` e `test-feedback-real.ts`. Cria o `RunLogger` da execução, repassa `reportError` para os agentes e grava o resumo em `logs/runs.jsonl` ao final (inclusive quando não há achado nenhum). |
| `log-summary.ts`          | **Leitura dos logs** (`npm run log-summary`). Agrega `runs.jsonl` (execuções, média de achados, duração, taxa de sucesso do Feedback por execução, totais por severidade) e `errors.jsonl` (contagem por tipo, categorias e arquivos que mais falham, execuções com mais erros). Aceita `--runs N` para detalhar as N execuções mais recentes. **Nunca imprime `rawResponse`.** |
| `check.ts`                | **Comando oficial de uso real** (`npm run check`). Aceita pasta como argumento posicional ou pergunta interativamente via `readline` nativo (Enter = pasta atual). Roda o pipeline completo dos 3 agentes contra todos os achados, sem limite. Requer `ANTHROPIC_API_KEY`. |
| `validate-triage.ts`      | Valida o Agente de Triagem contra os cenários de `test-scenarios/`. Dois modos: **cenários** (sem argumento) — compara resultado com o esperado (positivo/negativo) e imprime tabela; **scan livre** (`--path <dir>`) — varre qualquer pasta e imprime os achados. |
| `test-analysis-real.ts`   | Teste manual do Agente de Análise Contextual contra a API real da Anthropic. Dois modos: fixtures internas (sem argumento) ou qualquer pasta (`--path <dir>`). Requer `ANTHROPIC_API_KEY` no `.env`. **Não roda no CI.** |
| `test-feedback-real.ts`   | Teste manual do Agente de Feedback Educativo. Dois modos: **fixtures** (sem argumento) — smoke test com 2 achados; **scan livre** (`--path <dir>`) — pipeline completo contra qualquer pasta. Importa lógica de `pipeline-runner.ts`. Requer `ANTHROPIC_API_KEY`. **Não roda no CI.** |
| `validate.ts`             | **Script de validação técnica** (`npm run validate`). Roda o pipeline completo contra `validation/project`, casa os achados com o gabarito em `validation/expected.json` e calcula precisão, recall, FP/FN, custo e tempo. Aceita `--runs N` (média e desvio padrão de N execuções) e `--no-feedback` (pula o agente de feedback para rodadas mais baratas). Salva em `validation/results/<timestamp>.json`. Exporta `matchRun`, `computeMetrics`, `aggregateRuns` para os testes automatizados (sem API). **Não roda no CI** (requer `ANTHROPIC_API_KEY`). |
| `validate.test.ts`        | **30 testes da lógica de validação.** Cobre: casamento achado × gabarito nos dois modos (`strict` e `location`) com TP, FP, FN, `acceptCategories` e trecho safe; cálculo de precisão/recall por origem (triage vs analysis); agregação de N execuções (média, desvio padrão, taxa de detecção por vuln); e sanidade do `expected.json` (arquivos e linhas existem em `validation/project`). |

---

### `test-scenarios/` — Fixtures de validação manual

Arquivos JavaScript com código intencional para testar o Agente de Triagem.
Nomenclatura: `<categoria>.<tipo>.js`

| Tipo      | Significado | Comportamento esperado |
| --------- | ----------- | ---------------------- |
| `.positive.js` | Contém o problema | ≥ 1 achado esperado |
| `.negative.js` | Versão segura     | 0 achados esperados |

| Arquivo                          | O que contém |
| -------------------------------- | ------------ |
| `dangerous-eval.positive.js`     | `eval(userInput)` — deve detectar |
| `dangerous-eval.negative.js`     | `eval("1+1")` — não deve detectar |
| `unsafe-innerHTML.positive.js`   | `element.innerHTML = userInput` — deve detectar |
| `unsafe-innerHTML.negative.js`   | `element.innerHTML = "<b>ok</b>"` — não deve detectar |
| `exposed-secret.positive.js`     | Chave Slack hardcoded — deve detectar |
| `exposed-secret.negative.js`     | `process.env.SLACK_TOKEN` — não deve detectar |
| `secret-openai.positive.js`      | Chave OpenAI hardcoded — deve detectar |
| `secret-anthropic.positive.js`   | Chave Anthropic hardcoded — deve detectar |
| `secret-google.positive.js`      | Chave Google/Gemini hardcoded — deve detectar |
| `sql-injection.positive.js`      | `.query("SELECT " + userId)` — deve detectar |
| `sql-injection.negative.js`      | `.query("SELECT $1", [userId])` — não deve detectar |
| `tls-disabled.positive.js`       | `{ rejectUnauthorized: false }` — deve detectar |
| `tls-disabled.negative.js`       | `{ rejectUnauthorized: true }` — não deve detectar |
| `clean.js`                       | Código limpo — 0 achados esperados |

---

## `validation/` — Validação técnica

Mini projeto Node/Express gerado no estilo vibe coding, usado para medir a qualidade do pipeline com uma metodologia objetiva e reproduzível.

| Arquivo / Pasta    | O que contém |
| ------------------ | ------------ |
| `project/config.js`        | Arquivo limpo: todas as credenciais lidas de `process.env`. Nenhum achado esperado. |
| `project/db.js`            | Slack bot token hardcoded (`xoxb-...`) → **exposed-secret** (triagem). |
| `project/server.js`        | `rejectUnauthorized: false` no objeto `tlsOptions` → **tls-disabled** (triagem). |
| `project/routes/auth.js`   | Query SQL montada por concatenação → **sql-injection** (triagem); comparação e armazenamento de senha em texto puro → **plaintext-password** (análise). Contém também consulta parametrizada segura (armadilha de FP). |
| `project/routes/tasks.js`  | GET `/:id` sem verificação de dono → **broken-access-control/IDOR** (análise). Contém query parametrizada segura (armadilha de FP). |
| `project/utils/dom-helper.js`  | `innerHTML = task.description` → **unsafe-innerHTML** (triagem). Contém `textContent` (FP trap) e `innerHTML = ''` com literal vazia (FP trap). |
| `project/utils/formula-eval.js`| `eval(expression)` com variável dinâmica → **dangerous-eval** (triagem). Contém `eval('Math.PI')` com literal (FP trap). |
| `EXPECTED.md`              | Gabarito em tabela Markdown. Descreve cada vuln esperada e os trechos seguros que não devem gerar achado. |
| `expected.json`            | Gabarito em formato de máquina. Cada entrada tem `id`, `file`, `startLine`, `endLine`, `category`, `acceptCategories` (nomes equivalentes que o LLM pode usar), `origin`, `kind` (`vuln`/`safe`). |
| `results/`                 | Versionado. Cada execução de `npm run validate` salva `<timestamp>.json` com dois conjuntos de métricas (`strict` e `location`) lado a lado, custo, tokens e, com `--runs N > 1`, média e desvio padrão de cada métrica. Rodadas únicas incluem `rawFindings` para diagnóstico. |
| `README.md`                | Como rodar, custo estimado, como interpretar o JSON de resultado, algoritmo de casamento. |

**Script:** `packages/core/scripts/validate.ts` — roda o pipeline completo sobre `validation/project` e calcula dois conjuntos de métricas lado a lado: **strict** (arquivo + linhas + categoria em `acceptCategories`, critério principal) e **location** (arquivo + linhas, ignora categoria — revela se o modelo encontrou o local certo com nome errado). Ambos computam TP/FP/FN, precisão e recall gerais e por origem, FPs em regiões safe, custo e tempo. Com `--runs N`: média, desvio padrão e taxa de detecção por vuln. Com `--no-feedback`: pula o Agente de Feedback (mais barato). Rodada única também salva `rawFindings` no JSON de resultado para diagnóstico manual. Exporta `matchRun` (aceita `mode: "location" | "strict"`), `computeMetrics`, `aggregateRuns` e os tipos centrais para testes automáticos.

---

## `packages/extension` — Extensão VSCode

Integra o pipeline do `@flycheck/core` ao editor VSCode: store centralizado de
achados, decorações visuais (mosca no bloco), badges na árvore de arquivos e
limpeza automática ao editar.

| Arquivo / Pasta                           | O que faz |
| ----------------------------------------- | --------- |
| `src/extension.ts`                        | **Entry point da extensão.** `activate` inicializa os context keys (`flycheck.devMode`, `flycheck.emptyState`, `flycheck.scanning`), instancia todos os componentes e registra os comandos. Mantém `flycheck.emptyState` sincronizado com o `findingsStore` via `onDidChange`. Limpa achados obsoletos via `onDidChangeTextDocument`. |
| `src/store/findingsStore.ts`              | **Store centralizado de achados.** `FindingsStore` (singleton `findingsStore`) mantém `Map<uri, { findings, feedbacks }>`. API: `setResults(findings, feedbacks, workspaceRoot)`, `getForFile`, `getAllFiles`, `clearFile`, `clearAll`, `onDidChange` (dispara `vscode.Uri[]`). Resolve caminhos relativos para URI absoluta via `resolveToUri` (normaliza separadores Windows). |
| `src/commands/scanWorkspace.ts`           | Registra `flycheck.scanWorkspace`. Obtém `rootPath` de `workspace.workspaceFolders[0]` (independente de editor ativo). Sem pasta aberta: exibe "Abra uma pasta no VSCode para o FlyCheck analisar.". Com múltiplas pastas: analisa a primeira e registra aviso no Output (dentro do `try`, após a chave ser resolvida). Guard `isScanning` é levantado antes do primeiro `await` (resolver a chave antes abriria janela de reentrância). Resolve a chave da `SecretStorage` e injeta em `new AnthropicProvider({ apiKey })`; sem chave, oferece "Configurar agora" e aborta em silêncio se o usuário recusar; se a API responder 401/403, oferece "Reconfigurar chave". Executa o pipeline completo dentro de `vscode.window.withProgress({ location: ProgressLocation.Notification })` com etapas em português ("Triagem de padrões perigosos...", "Análise contextual com IA...", "Gerando explicações educativas..."): `scanWorkspace` → `analyzeProject` → `postProcessFindings` (filtro defensivo + dedup por linha) → `generateFeedback`. O painel Output **não é aberto automaticamente** — requer que o usuário escolha "Ver detalhes" na notificação de erro. Se `discardedTotal > 0`, imprime no Output a contagem e as categorias descartadas. Ao final, chama `findingsStore.setResults(allFindings, feedbacks, rootPath)`. Gerencia `flycheck.scanning` via `setContext`. O `runId` é impresso no Output para cruzar com os logs. |
| `src/commands/configureApiKey.ts`         | Registra `flycheck.configureApiKey` e `flycheck.clearApiKey`. Pede a chave num `showInputBox` com `password: true` e `ignoreFocusOut: true`, grava na `SecretStorage` e atualiza a context key `flycheck.hasApiKey`. Exporta `promptForApiKey()`, reaproveitada pelo `scanWorkspace` nos fluxos de "sem chave" e "chave recusada", e `refreshHasApiKeyContext()`, chamada no `activate` e no listener de `context.secrets.onDidChange`. |
| `src/secrets/apiKeyStore.ts`              | Acesso à `SecretStorage`, recebendo `vscode.SecretStorage` (não o `context` inteiro) para ser testável com um fake. Expõe `getApiKey`, `storeApiKey`, `deleteApiKey`, `secretKeyFor` (namespace `flycheck.apiKey.<provider>`), `validateApiKeyInput` (erros de forma, mostrados inline no input box) e `looksLikeProviderKey` (aviso suave de prefixo errado, que não bloqueia). `ACTIVE_PROVIDER` está fixo em `anthropic` enquanto os outros dois providers são placeholders. Não lê `process.env` de propósito — o fallback de ambiente pertence ao `core`. |
| `src/commands/clearFindings.ts`           | Registra `flycheck.clearFindings`. Chama `findingsStore.clearAll()`, que dispara `onDidChange` e atualiza `flycheck.emptyState` automaticamente. |
| `src/commands/debugLoadSample.ts`         | Registra `flycheck.debug.loadSample` (`[dev]`). Carrega 3 achados fictícios (critical, important, important) com feedbacks no arquivo atualmente aberto. Não chama a API. Exige editor ativo. |
| `src/commands/showFeedback.ts`           | Registra `flycheck.showFeedback`. Abre o arquivo do achado **sempre em `ViewColumn.One`** (fixo, independente do `workbench.editor.enablePreview` do usuário) com `preview: true` para reaproveitar a aba de pré-visualização. Gerencia o ciclo de vida das abas que ELA abriu: ao navegar para um arquivo diferente, fecha a aba anterior aberta pelo FlyCheck — a menos que o documento tenha alterações não salvas (`isDirty`) ou esteja fixado (`isPinned`). Abas que já estavam abertas antes do clique nunca são rastreadas nem fechadas. A referência `lastManagedTabUri` (URI string) é mantida dentro do closure da função de comando, com vida ligada ao registro. Localiza tabs via `vscode.window.tabGroups.all` com duck-typing no `tab.input.uri`. Depois de `showTextDocument`, chama `editor.revealRange(range, InCenter)` explicitamente: com `preserveFocus: true` e foco no painel WebView (`activeTextEditor === undefined`), a opção `selection` sozinha não rola o editor até a linha do achado — o `revealRange` garante o comportamento correto em 1 clique. Depois abre/atualiza o painel `FeedbackPanel` (que abre `ViewColumn.Beside`, portanto `ViewColumn.Two` quando o editor está em `ViewColumn.One`). |
| `src/decorations/flyDecorator.ts`         | `FlyDecorator` — 7 tipos de decoração: 3 blocos de fundo (uma por severidade), ícone no gutter (1 tipo, SVG `media/fly.svg`) e 3 balões de fala (uma por severidade). O balão usa `after` pseudo-elemento com fundo sólido, texto contrastante e cantos arredondados via `textDecoration` (não é API oficial — isolado na constante `BUBBLE_CSS`). Texto gerado por `buildBalloonText` (primeira frase da flySpeech truncada em 70 caracteres, ou categoria·severidade em português como fallback). **O texto do balão não inclui emoji de mosca** (diferente do CodeLens). Exporta `toEditorRange` e `buildBalloonText`. |
| `src/decorations/flyCodeLens.ts`          | `FlyCodeLensProvider` — implementa `vscode.CodeLensProvider`. Posiciona um CodeLens clicável ("🪰 FlyCheck: ver explicação da mosca") na primeira linha de cada bloco com achado, disparando `flycheck.showFeedback`. Reage ao store. |
| `src/decorations/flyFileDecoration.ts`    | `FlyFileDecorationProvider` — implementa `vscode.FileDecorationProvider`. Exibe badge com contagem (máx. "9+") e cor pela severidade máxima do arquivo na árvore do Explorer. Propaga para pastas pai via `propagate: true`. |
| `src/diagnostics/findingsDiagnostics.ts`  | `FindingsDiagnostics` — alimenta o painel "Problems" do VSCode (`DiagnosticCollection`). Scaffold; será conectado ao store em sprint futura. |
| `src/sidebar/findingsTreeProvider.ts`     | `FindingsTreeProvider` — provedor de dados para a `TreeView` `flycheck.findingsView`. Implementa árvore em dois níveis (arquivos na raiz e achados como filhos), conectado ao `findingsStore`. Cada achado traz severidade, tooltip com `flySpeech` e clique que abre o código e o painel de feedback. O label de cada achado inclui o número de linha e, para as 5 categorias da triagem (`TRIAGE_FRIENDLY_NAMES`), um nome amigável em português (ex.: "Linha 5: Chave ou senha exposta no código"); para categorias de LLM, exibe só o número de linha. |
| `src/webview/feedbackPanel.ts`            | `FeedbackPanel` — painel WebView lateral com feedback educativo do FlyCheck. Singleton com suporte a `update`. Renderiza "O que a mosca viu" (`flySpeech`), "Para pensar" (`socraticQuestion`), "Como corrigir" (`suggestedFix`). O cabeçalho exibe apenas severidade, nome de arquivo e número de linha; para as 5 categorias da triagem (`TRIAGE_FRIENDLY_NAMES`), um nome amigável em português aparece abaixo do cabeçalho (ex.: "Consulta ao banco montada com texto do usuário"); para categorias de LLM, nenhum nome é exibido. Estado "sem feedback": exibe aviso + "Descrição técnica" (`technicalDescription`) sem seções socrática/correção. Estado "achado removido": exibe mensagem quando o `id` do achado atual desaparece do store. Assina `findingsStore.onDidChange` e atualiza automaticamente (ou mostra a mensagem de remoção). Sem scripts no WebView: `enableScripts: false`, CSP com `script-src 'none'` (sem nonce, sem `crypto`). |
| `assets/icon.svg`                         | Ícone da extensão na barra de atividade (a mosca com `fill="currentColor"`). |
| `media/fly-light.svg` / `fly-dark.svg`    | Ícones 16 px do botão `scanWorkspace` na view/title (#424242 / #C5C5C5). |
| `.vscode/launch.json`                     | Configuração F5 para rodar a extensão em `ExtensionMode.Development`. Não tem mais `envFile`: a chave de API vem da `SecretStorage`, não do ambiente. |
| `esbuild.mjs`                             | Bundle de `src/extension.ts` → `dist/extension.js` (CJS, platform node). Mantém `vscode` e `@secretlint/*` externos: o primeiro é fornecido pelo Extension Host, o segundo resolve caminhos de regra via `import.meta.url` e quebra se embutido. |
| `scripts/package.mjs`                     | Gera o `.vsix` (`npm run package`). Monta um diretório de staging com o bundle, os assets e um `package.json` que declara só os `@secretlint/*`, roda `npm install` lá e chama o `vsce`. O staging existe porque num monorepo com workspaces as dependências ficam hoisted na raiz e `packages/extension/node_modules` fica vazio — sem ele o `.vsix` sairia sem o secretlint e a Triagem quebraria na máquina do usuário final. |
| `scripts/verify-vsix.mjs`                 | Verifica um `.vsix` já gerado sem abrir o VSCode (`npm run verify-vsix`). Extrai o pacote e, isolado do `node_modules` do repositório, confere que nenhuma fonte ou fixture vazou, que o `@secretlint` carrega as regras e detecta um segredo de verdade, e que o bundle carrega e ativa. Não substitui o teste no editor, mas pega dependência ausente. |
| `.vscodeignore`                           | Exclui do `.vsix` fontes, testes, source maps e — importante — `node_modules/@flycheck/**`: o core é um workspace symlinkado e já está embutido no bundle; sem essa linha o `vsce` segue o symlink e empacota `src/`, `dist/` e `test-scenarios/` do core, incluindo as fixtures com chaves falsas. |
| `package.json`                            | Manifesto VSCode. O campo `name` é `flycheck` sem escopo (o `vsce` rejeita `@flycheck/extension`), formando o ID `flycheck.flycheck`. Define 8 blocos de `viewsWelcome` (4 para estado vazio: `!hasApiKey+devMode`, `!hasApiKey+!devMode`, `hasApiKey+devMode`, `hasApiKey+!devMode`; 2 para analisando; 2 para com achados), `menus.commandPalette`, `menus.view/title` (botões "Analisar novamente" e "Limpar achados" visíveis quando `!flycheck.emptyState && !flycheck.scanning`), seis comandos, 18 tokens de cor (`contributes.colors` — 12 para blocos/badges/ruler e 6 para balões de fala: `*.bubble.background` e `*.bubble.foreground` por severidade, sobrescrevíveis no `settings.json`) e configuração BYOK. |

### Estados da sidebar (`viewsWelcome`)

O conteúdo da view muda de acordo com três context keys:

| estado | `when` | conteúdo |
|--------|--------|---------|
| **Vazio** (inicial) | `flycheck.emptyState && !flycheck.scanning` | Texto de boas-vindas + botão "Analisar código" + seção dev |
| **Analisando** | `flycheck.scanning` | Mensagem de progresso + seção dev |
| **Com achados** | `!flycheck.emptyState && !flycheck.scanning` | Texto de resultado + seção dev |

A seção dev (botão "Carregar achados de exemplo") está embutida em cada bloco e aparece sempre que `flycheck.devMode` for `true` (atualmente sempre ativo).

Quando há achados (`!flycheck.emptyState && !flycheck.scanning`), os botões **Analisar novamente** (ícone da mosca) e **Limpar achados** (`$(clear-all)`) também ficam visíveis como ações no título da view (`contributes.menus["view/title"]`).

### Como adicionar um novo botão à sidebar

1. Crie `src/commands/myCommand.ts` com `registerMyCommand(): vscode.Disposable`.
2. Adicione o comando em `contributes.commands` no `package.json` (título e ícone opcionais).
3. Adicione um bloco em `contributes.viewsWelcome` com o `when` adequado.
4. Chame `registerMyCommand()` em `activate()` e faça `push` em `context.subscriptions`.
5. Atualize `docs/arquitetura-tecnica.md` e o `README`.

---

## `docs/` — Documentação

| Arquivo / Pasta                          | O que contém |
| ---------------------------------------- | ------------ |
| `flycheck-spec.md`                       | Especificação completa do projeto: problema a resolver, objetivo, arquitetura de alto nível, pesquisa de mercado, referências. Documento fundacional do TCC. |
| `arquitetura-tecnica.md`                 | Este documento. Referência técnica de cada pasta e arquivo. |
| `agentes/triagem.md`                     | Documentação técnica detalhada do Agente de Triagem: o que detecta, contrato de saída, dependências, como testar. |
| `agentes/analise-contextual.md`          | Documentação técnica do Agente de Análise Contextual: interface, sistema de providers, tool use, como testar. |
| `agentes/feedback-educativo.md`          | Documentação técnica do Agente de Feedback Educativo: contrato de saída, estratégia de chamadas paralelas, validação defensiva, contexto de código, como testar. |
| `agentes/integracao-vscode.md`           | Documentação da integração com o VSCode: comando `flycheck.scanWorkspace`, pipeline completo dos 3 agentes, `npm run check`, como testar com F5, gestão provisória de chaves de API. |
| `sistema-de-logs.md`                     | Documentação do sistema de logs: formato de `runs.jsonl` e `errors.jsonl`, ligação por `runId`, decisões de privacidade (o que é gravado e por quê), mascaramento de segredos e como ler o resumo agregado. |

---

## Fluxo de dados completo

```
Usuário dispara flycheck.scanWorkspace
        │
        ▼
packages/extension/src/commands/scanWorkspace.ts
        │
        ├──► scanWorkspace(rootPath)                 ← src/triage/index.ts
        │         │
        │         ├──► findFiles(rootPath)            ← src/triage/files.ts
        │         ├──► detectSecrets(file)            ← src/triage/secrets.ts
        │         └──► detectDangerousPatterns(file)  ← src/triage/dangerousPatterns.ts
        │                   └──► Finding[] (origin: "triage")
        │
        ├──► analyzeProject(rootPath, triageFindings, provider, onError) ← src/analysis/index.ts
        │         │
        │         ├──► buildPrompt(code, triageFindings, fileName) ← src/analysis/prompt.ts
        │         └──► provider.analyzeCode(...)     ← src/providers/anthropic.ts
        │                   └──► Finding[] (origin: "analysis", ordenados por severidade·linha)
        │
        ├──► postProcessFindings(triageFindings, rawAnalysisFindings) ← src/analysis/index.ts
        │         │
        │         ├──► applyDefensiveFilter(analysisFindings, triageFindings)
        │         │         └──► 1. exceção de segurança: categorias com "auth", "access-control",
        │         │                   "permission", "ownership", "idor", "privilege", "csrf",
        │         │                   "session" NUNCA são defensivas — passam sem descarte
        │         │              2. descarta outras categorias defensivas sem sobreposição de triagem
        │         │              registra categorias descartadas em discardedByCategory
        │         │              cappa "critical" fora das categorias da Triagem → "important"
        │         └──► deduplicateByRange([...triage, ...filteredAnalysis])
        │                   └──► Finding[] sem sobreposições de linha (triage > analysis no empate)
        │
        └──► generateFeedback(allFindings, codeMap, provider, "pt-BR", onError) ← src/feedback/index.ts
                          └──► EducationalFeedback[] (1 por achado, em paralelo)

em paralelo a tudo isso, a camada de log:
  createRunLogger({ targetPath })          ← src/logging/runLogger.ts
        ├── onError (= reportError)  ──► logs/errors.jsonl  (1 linha por anomalia)
        └── finish(stats)            ──► logs/runs.jsonl    (1 linha por execução)

allFindings + feedbacks → findingsStore.setResults(findings, feedbacks, rootPath)
                   │
                   ▼ onDidChange (evento)
  ├── FlyDecorator          → ícone de mosca + fundo colorido nos blocos do editor
  ├── FlyCodeLensProvider   → CodeLens ("🪰 FlyCheck: ver explicação da mosca")
  ├── FlyFileDecorationProvider → badge de contagem na árvore de arquivos do Explorer
  ├── FindingsTreeProvider  → sidebar com lista hierárquica
  ├── FeedbackPanel (Webview) → painel com a fala da mosca, pergunta socrática e fix
  └── (futuramente)
       └── FindingsDiagnostics → painel Problems + sublinhados ondulados

Edição de arquivo → onDidChangeTextDocument → findingsStore.clearFile(uri)
                                              → mosca e badge somem imediatamente
```

> **Nota:** o pipeline completo está implementado. Os indicadores visuais
> (mosca, badge) foram implementados na Sprint 3 (`feature/indicadores-visuais`).
> A extensão ainda não foi validada rodando de fato no VSCode via F5 com
> ANTHROPIC_API_KEY — usar `flycheck.debug.loadSample` para testar a UI sem
> custo de API.

---

## Convenções

- **Todo código em inglês**: nomes de arquivo, função, tipo, campo, valor de string em tipos de domínio e comentários. READMEs e docs podem ser em português.
- **Cada agente é uma função pura**: recebe input, devolve output. Sem estado global, sem side effects além de leitura de arquivo.
- **Agentes não escrevem em disco**: quando um agente precisa registrar algo (um erro, uma métrica), ele recebe um callback `ErrorReporter` do orquestrador e chama esse callback. A escrita fica em `src/logging/`, fora dos agentes.
- **Testes ao lado do código**: um `index.test.ts` por módulo, na mesma pasta.
- **Fronteira arquitetural reforçada por ESLint**: `packages/core` não pode importar `vscode`.
- **Commits em português**, seguindo Conventional Commits (`feat:`, `fix:`, `chore:`, `test:`).
