# FlyCheck

Extensão VSCode que analisa código JavaScript/TypeScript gerado com apoio de
IA e devolve feedback educativo através de um personagem: uma mosca que pousa
nos trechos problemáticos do código, guiando o aprendizado de quem ainda não
tem domínio técnico (estudantes iniciantes e criadores de MVP sem formação
técnica em "vibe coding").

TCC de Engenharia de Software (INATEL). Documentação completa do projeto em
docs/flycheck-spec.md — consulte antes de tomar decisões de arquitetura que
não estão claras aqui.

## Estrutura do monorepo

packages/

- core/ # lógica de análise: pipeline de agentes, providers de IA
  - src/
    - triage/ # Triage Agent (deterministic, no LLM)
    - analysis/ # Contextual Analysis Agent (uses LLM)
    - feedback/ # Educational Feedback Agent (uses LLM)
    - providers/ # adapters for OpenAI, Anthropic, Google (BYOK)
    - logging/ # run/error logs (infrastructure, not an agent)
    - types.ts # shared types (Finding, TriageCategory, etc.)
  - logs/ # runtime output, gitignored (runs.jsonl, errors.jsonl)
  - test-scenarios/ # manual test fixture files
- extension/ # extensão VSCode: sidebar, badges, decorations, webview

packages/core NÃO depende de nenhuma API do VSCode — precisa ser testável
isoladamente, fora do editor. Só packages/extension importa core e usa
APIs do VSCode.

## Pipeline de agentes (ordem de execução)

1. Triagem — determinístico (regex/AST), sem LLM. Varre o repositório
   inteiro. Detecta segredos expostos e padrões perigosos óbvios (eval,
   SQL injection por concatenação, etc). Gera a lista inicial de achados.
2. Análise Contextual — usa 1 provedor de LLM. Recebe o código junto
   com os achados da Triagem, identifica problemas mais sutis (lógica
   perigosa, falta de validação, edge cases). Retorna JSON estruturado.
3. Feedback Educativo — usa LLM. Converte achado técnico em explicação
   didática: o quê, por quê, exemplo de consequência, pergunta socrática.

## Convenções de código

- TypeScript em tudo.
- **Todo código em inglês**: nomes de arquivo, diretório, função, tipo,
  interface, campo, constante, variável, valor de string em tipos de domínio
  (ex: `"triage"`, `"critical"`, `"exposed-secret"`) e comentários de código.
  Documentação em README.md e docs/ pode ficar em português.
- Cada agente é uma função pura que recebe input e devolve output, sem
  estado global, sem side effect além de leitura de arquivo.
- **Agentes não escrevem em disco.** Quando um agente precisa registrar algo
  (um erro, uma métrica), ele recebe um callback `ErrorReporter` como
  parâmetro opcional e chama esse callback. Quem injeta o callback é o
  orquestrador (`scripts/pipeline-runner.ts` na CLI,
  `commands/scanWorkspace.ts` na extensão), e a escrita fica concentrada em
  `src/logging/` — ver docs/sistema-de-logs.md.
- **Chaves de API não são lidas pelo core.** `packages/core` nunca acessa a
  `SecretStorage` do VSCode. A chave é injetada por construtor
  (`new AnthropicProvider({ apiKey })` / `getProvider(name, { apiKey })`), com
  `process.env` como fallback para os scripts de CLI. Quem lê a `SecretStorage`
  é a extensão, em `src/secrets/apiKeyStore.ts`. Mesma razão do
  `ErrorReporter`: manter o core testável fora do editor.
- **O pacote da extensão (`.vsix`) é gerado por `npm run package`**, não por
  `vsce package` direto. O monorepo hoista as dependências para a raiz, então
  `packages/extension/node_modules` fica vazio; o script monta um staging com
  o bundle e só os `@secretlint/*` (as únicas deps que não podem ser embutidas)
  e instala a árvore lá. `npm run verify-vsix` confere o pacote gerado sem
  abrir o editor. O `name` da extensão é `flycheck`, sem escopo — o `vsce`
  rejeita nomes com `@escopo/`.
- Testes com Vitest, um arquivo .test.ts ao lado de cada módulo.
- Commits em português, seguindo Conventional Commits (feat:, fix:,
  chore:, test:).

## Documentação — regra obrigatória

**Toda alteração de código deve vir acompanhada da atualização das docs.**
Antes de considerar uma tarefa concluída, verificar e atualizar:

- `README.md` — status atual, contagem de testes, comandos (se mudaram)
- `docs/arquitetura-tecnica.md` — se um arquivo, pasta, função pública ou
  tipo central foi criado, renomeado ou removido
- `docs/agentes/<agente>.md` — se a interface, o comportamento ou as
  dependências do agente mudaram
- `docs/sistema-de-logs.md` — se o formato dos logs, os campos gravados ou
  as regras de mascaramento mudaram
- `CLAUDE.md` — se uma nova convenção foi estabelecida ou uma existente mudou

Documentação desatualizada é tão problemática quanto código quebrado: engana
quem lê e gera decisões erradas nas próximas sessões de desenvolvimento.

## Central type: Finding

All agent output uses this structure (adjust in types.ts as needed, but
keep agents consistent with each other):

interface Finding {
id: string; // sha256(file + startLine + category)[0:12]
file: string;
startLine: number;
endLine: number;
severity: "critical" | "important" | "suggestion";
category: string; // free text — see note below
origin: "triage" | "analysis" | "feedback";
technicalDescription: string;
}

The "category" field is used for grouping and UI display. The detailed
problem description always goes in "technicalDescription", regardless of
the category value.

Intentional design: category is string (free text) in the Finding interface
because LLM-based agents (Contextual Analysis, Educational Feedback)
categorize freely — problems detected by LLM don't fit a fixed enum.
The Triage Agent, being deterministic (AST/regex), uses only a closed set
of categories, declared as TriageCategory in types.ts:

type TriageCategory =
| "exposed-secret"
| "dangerous-eval"
| "sql-injection"
| "unsafe-innerHTML"
| "tls-disabled";

The triage/ module uses TriageCategory internally to type its functions
(ensuring it only produces these 5 known categories). When building the
final Finding object, the value is assigned normally to category: string,
since TriageCategory is a valid subset of string.

## Status atual

Escopo e arquitetura fechados. Repositório e CI configurados. Os três agentes
estão implementados, assim como o sistema de logs do pipeline. A integração
com o VSCode existe mas ainda não foi validada rodando de fato no editor —
ver tarefa atual antes de cada sessão.
