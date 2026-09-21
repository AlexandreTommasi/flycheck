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
| `package.json`           | Declara o pacote `@flycheck/core`. Define scripts: `test`, `build`, `check`, `validate-triage`, `test-analysis-real`, `test-feedback-real`. Lista dependências: `@anthropic-ai/sdk`, `@babel/*`, `@secretlint/*`, `fast-glob`. |
| `tsconfig.json`          | Configuração TypeScript do core. Estende `tsconfig.base.json` da raiz. |
| `vitest.config.ts`       | Configuração do Vitest. Inclui `src/**/*.test.ts`, exclui `node_modules`, `dist` e `test-scenarios`. |
| `.env.example`           | Template de variáveis de ambiente. Contém `ANTHROPIC_API_KEY`. Copiar para `.env` antes de rodar `test-analysis-real`. |
| `src/index.ts`           | Ponto de entrada público do pacote. Re-exporta tudo de `types`, `triage`, `analysis`, `feedback` e `providers`. |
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
  severity: "critical" | "important" | "suggestion";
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
| `index.ts`            | **Ponto de entrada do agente.** Exporta `scanWorkspace(rootPath)`. Chama `findFiles`, depois para cada arquivo executa `detectSecrets` e `detectDangerousPatterns` em paralelo (`Promise.all`). Achata e retorna o resultado. |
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
| `index.ts`     | **Ponto de entrada do agente.** Exporta `analyzeProject(rootPath, triageFindings, provider)`. Para cada arquivo: lê o conteúdo, filtra os achados da triagem que pertencem a esse arquivo, chama `provider.analyzeCode(code, fileTriageFindings, fileName)`, mapeia os `RawFinding[]` retornados para `Finding[]` com `origin: "analysis"` e id gerado. |
| `prompt.ts`    | Exporta `buildPrompt(code, triageFindings, fileName)`. Monta o prompt enviado ao LLM: inclui o código completo, a lista de achados já encontrados pela triagem (para o modelo não repetir), e instruções para chamar `report_findings` com os problemas encontrados. |
| `index.test.ts`| **9 testes.** Usa `FakeProvider` (implementa `AIProvider` sem chamada real à API) para testar: mapeamento correto para `Finding`, lista vazia, múltiplos arquivos, filtragem de achados por arquivo. Testa também `getProvider` para os 3 nomes (incluindo verificação de que `OpenAIProvider` e `GoogleProvider` lançam erro `TODO` para `generateFeedback`). |

Para detalhes ver [`docs/agentes/analise-contextual.md`](agentes/analise-contextual.md).

---

### `src/feedback/` — Agente de Feedback Educativo

Terceiro agente do pipeline. **Usa LLM via sistema BYOK.** Converte achados
técnicos em explicações didáticas para desenvolvedores sem formação técnica.

| Arquivo        | O que faz |
| -------------- | --------- |
| `index.ts`     | **Ponto de entrada do agente.** Exporta `generateFeedback(findings, code, provider)`. Processa cada achado em paralelo com `Promise.allSettled` — 1 chamada de LLM por achado. Valida os 5 campos do retorno (não vazios, sem markup XML residual) e exclui feedbacks malformados com `console.warn`, sem derrubar os demais. Retorna `EducationalFeedback[]` na mesma ordem dos achados de entrada. |
| `prompt.ts`    | Exporta `buildFeedbackPrompt(finding, code)` e `extractCodeContext(code, startLine, endLine)`. Extrai um trecho de contexto ao redor do achado (±5 linhas, ou arquivo inteiro se ≤ 40 linhas). Monta prompt com calibração de tom e exemplos bom/ruim. |
| `index.test.ts`| **8 testes.** Usa `FakeProvider` sem chamada real à API. Cobre: lista vazia → sem chamadas, mapeamento correto de `findingId`, múltiplos achados na ordem correta, processamento paralelo verificado por ordem de resolução de promises, código correto por arquivo, arquivo ausente no mapa usa string vazia, provider que lança exceção em um achado (demais retornados), feedback com campo vazio ou markup suspeito (excluído sem afetar os demais). |

Para detalhes ver [`docs/agentes/feedback-educativo.md`](agentes/feedback-educativo.md).

---

### `src/providers/` — Adaptadores de LLM (BYOK)

Implementações do sistema Bring Your Own Key. Cada provider implementa a
mesma interface `AIProvider`, abstraindo o SDK e o formato de resposta de
cada fornecedor.

| Arquivo         | O que faz |
| --------------- | --------- |
| `types.ts`      | Define as interfaces do sistema de providers: `AIProvider` (contrato com `analyzeCode` e `generateFeedback`), `RawFinding` (formato bruto da análise contextual) e `RawFeedback` (formato bruto do feedback educativo). |
| `anthropic.ts`  | Implementa `AnthropicProvider`. Lê `ANTHROPIC_API_KEY` de `process.env` no momento da chamada. Usa tool use com `tool_choice: { type: "any" }` para `report_findings` (análise) e `provide_feedback` (feedback). Garante JSON válido na saída. Modelo: `claude-haiku-4-5-20251001`. |
| `openai.ts`     | `OpenAIProvider` — placeholder. Lança erro `TODO` ao chamar `analyzeCode` ou `generateFeedback`. Será implementado com o SDK oficial `openai` lendo `OPENAI_API_KEY`. |
| `google.ts`     | `GoogleProvider` — placeholder. Lança erro `TODO` ao chamar `analyzeCode` ou `generateFeedback`. Será implementado com `@google/generative-ai` lendo `GOOGLE_API_KEY`. |
| `index.ts`      | Re-exporta `AnthropicProvider`, `OpenAIProvider`, `GoogleProvider`, `AIProvider`, `RawFinding`, `RawFeedback`. Exporta `getProvider(name)` — factory function que recebe `"anthropic" \| "openai" \| "google"` e retorna a instância correspondente. |

---

### `scripts/` — Scripts de desenvolvimento

Não fazem parte da biblioteca publicada. Usados em desenvolvimento local.

| Arquivo                   | O que faz |
| ------------------------- | --------- |
| `pipeline-runner.ts`      | Módulo compartilhado (não executável diretamente). Exporta `printFeedback`, `buildCodeMap` e `runPipeline` — lógica comum usada por `check.ts` e `test-feedback-real.ts`. |
| `check.ts`                | **Comando oficial de uso real** (`npm run check`). Aceita pasta como argumento posicional ou pergunta interativamente via `readline` nativo (Enter = pasta atual). Roda o pipeline completo dos 3 agentes contra todos os achados, sem limite. Requer `ANTHROPIC_API_KEY`. |
| `validate-triage.ts`      | Valida o Agente de Triagem contra os cenários de `test-scenarios/`. Dois modos: **cenários** (sem argumento) — compara resultado com o esperado (positivo/negativo) e imprime tabela; **scan livre** (`--path <dir>`) — varre qualquer pasta e imprime os achados. |
| `test-analysis-real.ts`   | Teste manual do Agente de Análise Contextual contra a API real da Anthropic. Dois modos: fixtures internas (sem argumento) ou qualquer pasta (`--path <dir>`). Requer `ANTHROPIC_API_KEY` no `.env`. **Não roda no CI.** |
| `test-feedback-real.ts`   | Teste manual do Agente de Feedback Educativo. Dois modos: **fixtures** (sem argumento) — smoke test com 2 achados; **scan livre** (`--path <dir>`) — pipeline completo contra qualquer pasta. Importa lógica de `pipeline-runner.ts`. Requer `ANTHROPIC_API_KEY`. **Não roda no CI.** |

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

## `packages/extension` — Extensão VSCode

Scaffold inicial. Registra os pontos de extensão do VSCode, mas ainda sem
lógica conectada ao `@flycheck/core`.

| Arquivo / Pasta                           | O que faz |
| ----------------------------------------- | --------- |
| `src/extension.ts`                        | **Entry point da extensão.** Função `activate` chamada pelo VSCode ao ativar a extensão. Instancia `FindingsTreeProvider`, `FindingsDiagnostics` e `FlyDecorator` e registra o comando `flycheck.scanWorkspace`. |
| `src/commands/scanWorkspace.ts`           | Registra o comando `flycheck.scanWorkspace`. Conecta o pipeline completo do `@flycheck/core`: `scanWorkspace` (Triagem) → `analyzeProject` (Análise Contextual) → `generateFeedback` (Feedback Educativo). Imprime achados com feedback completo no `OutputChannel` "FlyCheck". Arquivos ilegíveis são excluídos do feedback com aviso. Implementado, mas ainda não validado em execução real no VSCode. |
| `src/decorations/flyDecorator.ts`         | `FlyDecorator` — gerencia as decorações visuais no editor. Responsável por renderizar a mosca e o destaque de linha nos trechos com achados. Usa `vscode.TextEditorDecorationType` com destaque na linha inteira e indicador na régua lateral direita. |
| `src/diagnostics/findingsDiagnostics.ts`  | `FindingsDiagnostics` — alimenta o painel "Problems" do VSCode (`DiagnosticCollection`). Gera os sublinhados ondulados nos arquivos, os badges com contagem de erros no Explorer e as entradas no painel de problemas. |
| `src/sidebar/findingsTreeProvider.ts`     | `FindingsTreeProvider` — provedor de dados para a `TreeView` da sidebar. Implementa `vscode.TreeDataProvider`. Hoje retorna lista vazia; quando conectado ao core, exibirá achados agrupados por arquivo. |
| `src/webview/feedbackPanel.ts`            | `FeedbackPanel` — painel WebView para exibir a explicação didática do Agente de Feedback Educativo. Singleton: só uma instância aberta por vez. Quando conectado, exibirá a fala da mosca com o problema, por que importa e a pergunta socrática. |
| `assets/icon.svg`                         | Ícone da extensão (a mosca). |
| `.vscode/launch.json`                     | Configuração para rodar a extensão em modo de desenvolvimento (F5 no VSCode). |
| `package.json`                            | Manifesto da extensão VSCode. Define ponto de ativação, contribuições (comandos, view), dependências. |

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
        ├──► analyzeProject(rootPath, triageFindings, provider) ← src/analysis/index.ts
        │         │
        │         ├──► buildPrompt(code, triageFindings, fileName) ← src/analysis/prompt.ts
        │         └──► provider.analyzeCode(...)     ← src/providers/anthropic.ts
        │                   └──► Finding[] (origin: "analysis")
        │
        └──► generateFeedback(allFindings, codeMap, provider) ← src/feedback/index.ts
                          └──► EducationalFeedback[] (1 por achado, em paralelo)

allFindings → extension:
  ├── FindingsDiagnostics.set(findings)   → painel Problems + sublinhados
  ├── FlyDecorator.decorate(findings)     → mosca na linha do código
  ├── FindingsTreeProvider.refresh()      → sidebar com lista
  └── FeedbackPanel.show(finding)         → explicação didática (webview)
```

> **Nota:** o pipeline completo (Triagem → Análise Contextual → Feedback Educativo)
> está implementado em `scanWorkspace.ts` e validado via `npm run check` contra
> projetos reais. Ainda não foi validado rodando de fato dentro do VSCode via F5
> — fazer isso antes de considerar a integração completa.

---

## Convenções

- **Todo código em inglês**: nomes de arquivo, função, tipo, campo, valor de string em tipos de domínio e comentários. READMEs e docs podem ser em português.
- **Cada agente é uma função pura**: recebe input, devolve output. Sem estado global, sem side effects além de leitura de arquivo.
- **Testes ao lado do código**: um `index.test.ts` por módulo, na mesma pasta.
- **Fronteira arquitetural reforçada por ESLint**: `packages/core` não pode importar `vscode`.
- **Commits em português**, seguindo Conventional Commits (`feat:`, `fix:`, `chore:`, `test:`).
