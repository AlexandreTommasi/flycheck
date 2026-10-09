# Agente de Análise Contextual

**Tipo:** LLM (usa modelo de linguagem)
**Pacote:** `packages/core/src/analysis/`
**Ponto de entrada:** `analyzeProject(rootPath, triageFindings, provider, onError?): Promise<Finding[]>`

---

## Responsabilidade

Segundo agente do pipeline FlyCheck. Recebe o código-fonte e os achados já
detectados pelo Agente de Triagem e usa um LLM para encontrar problemas
**sutis** que análise estática não consegue detectar sozinha.

---

## O que detecta

- Lógica de negócio perigosa (fluxo sem autenticação, autorização faltando)
- Falta de validação de entrada em funções que recebem dados externos
- Edge cases não tratados (array vazio, divisão por zero, `undefined`, etc.)
- Race conditions e problemas de concorrência
- Tratamento incorreto de erros que silencia falhas importantes
- Estados inconsistentes em variáveis ou objetos

O agente **não repete** os achados da Triagem — o prompt inclui a lista
deles explicitamente e instrui o modelo a ignorá-los.

---

## Interface pública

```typescript
// packages/core/src/analysis/index.ts
export async function analyzeProject(
  rootPath: string,
  triageFindings: Finding[],
  provider: AIProvider,
  onError?: ErrorReporter,
  onTotalUsage?: (usage: TokenUsage) => void
): Promise<Finding[]>

export function applyDefensiveFilter(
  analysisFindings: Finding[],
  triageFindings: Finding[]
): DefensiveFilterResult   // { findings, downgradedByCategory: Map<string, number> }

export function isDefensiveCategory(category: string): boolean
```

`analyzeProject` retorna uma lista de `Finding` com `origin: "analysis"`.
O campo `category` é texto livre em kebab-case (ex: `"missing-validation"`,
`"dangerous-logic"`), pois o LLM categoriza livremente — diferente do Agente
de Triagem que usa categorias fixas (`TriageCategory`).

`onError` é um callback opcional para registro de erros. Se a chamada ao
provider falhar, o agente reporta um evento `api-exception` (com o arquivo em
que parou, a mensagem e as 3 primeiras linhas do stack) e **relança** a
exceção — o comportamento de abortar a execução não mudou; o que mudou é que
a falha deixa rastro. Sem `onError`, o agente se comporta exatamente como
antes. O agente não escreve em disco: quem grava é o orquestrador. Ver
[`docs/sistema-de-logs.md`](../sistema-de-logs.md).

---

## Filtro defensivo de ruído (`applyDefensiveFilter`)

Achados de análise cujas categorias são puramente **defensivas** (falta de
validação, ausência de try/catch genérico, null-checks, etc.) são rebaixados
para `"suggestion"` pelo filtro — a menos que um achado da Triagem no mesmo
arquivo cubra linhas sobrepostas (o que indica que o contexto já é problemático
de forma comprovada).

Achados com `severity: "suggestion"` não chegam ao Feedback Educativo, pois
`FEEDBACK_SEVERITIES` inclui apenas `"critical"` e `"important"`.

O filtro usa duas formas de correspondência:
- **Lista exata:** `DEFENSIVE_CATEGORIES` (19 entradas, ex: `"missing-validation"`,
  `"unhandled-error"`, `"unsafe-data-access"`)
- **Prefixos:** `"missing-"`, `"unhandled-"`, `"unsafe-data-"` cobrem variantes
  geradas pelo LLM que não constam da lista exata.

O filtro é chamado **no orquestrador** (`pipeline-runner.ts` / `scanWorkspace.ts`),
depois de `analyzeProject` e **antes** do plano de execução — assim o número de
chamadas ao Feedback exibido ao usuário é sempre o número real.

---

## Sistema de providers (BYOK)

O agente não acopla a nenhum provedor específico — recebe qualquer
implementação de `AIProvider`:

```typescript
// packages/core/src/providers/types.ts
interface AIProvider {
  analyzeCode(code: string, triageFindings: Finding[], fileName: string): Promise<RawFinding[]>;
  generateFeedback(finding: Finding, code: string, language: SupportedLanguage): Promise<RawFeedback>;
}
```

| Provider            | Status              | Chave de ambiente    |
| ------------------- | ------------------- | -------------------- |
| `AnthropicProvider` | ✅ implementado     | `ANTHROPIC_API_KEY`  |
| `OpenAIProvider`    | 🚧 placeholder      | `OPENAI_API_KEY`     |
| `GoogleProvider`    | 🚧 placeholder      | `GOOGLE_API_KEY`     |

```typescript
import { getProvider } from "@flycheck/core";
const provider = getProvider("anthropic"); // ou "openai" / "google"
```

---

## Saída estruturada via tool use

O `AnthropicProvider` usa *tool use* (function calling) da API da Anthropic
com `tool_choice: { type: "any" }` para forçar a chamada à ferramenta
`report_findings`. Isso garante que a resposta seja sempre JSON válido,
independente do conteúdo do código analisado — sem necessidade de parsear
texto livre.

**Modelo atual:** `claude-haiku-4-5-20251001` (barato para desenvolvimento).
Trocar por modelo mais capaz antes da entrega final — ver TODO em `anthropic.ts`.

---

## Contrato de saída

```typescript
interface Finding {
  id: string;                    // sha256(file + startLine + category)[0:12], calculado APÓS expansão
  file: string;                  // caminho absoluto do arquivo
  startLine: number;             // início do statement/Declaration que contém o problema
  endLine: number;               // fim do mesmo bloco
  severity: "critical" | "important" | "suggestion";
  category: string;              // texto livre em kebab-case
  origin: "analysis";            // sempre "analysis" para achados deste agente
  technicalDescription: string;
}
```

## Regra do bloco exato

O agente aplica três transformações a cada achado bruto devolvido pelo LLM:

1. **Validação de bounds**: se `startLine < 1` ou `startLine > totalLines`,
   o achado é descartado com um evento `api-exception` via `onError`. Nunca
   lança exceção por isso.

2. **Expansão**: `expandToBlock` encontra o menor *statement* ou *Declaration*
   da AST que contém o range reportado pelo LLM. O `id` é recalculado com o
   `startLine` expandido.

3. **Deduplicação**: achados do mesmo arquivo que, após expansão, resultam no
   mesmo `id` (mesma categoria no mesmo bloco) são deduplicados — mantém-se o
   de maior severidade, com aviso no stderr.

## Numeração de linha no prompt

O código enviado ao LLM é prefixado com números de linha no formato
`"N | código"`. A instrução de grounding no prompt instrui o modelo a usar
esses números nos campos `startLine`/`endLine`, reduzindo erros de contagem.

---

## Como testar

**Testes automatizados** (não fazem chamada real à API, rodam no CI):

```bash
npm run test:core
```

Os testes usam `FakeProvider` — implementação de `AIProvider` que retorna
dados configuráveis sem chamar nenhuma API. Cobertura em
`src/analysis/index.test.ts` (**26 testes**), incluindo o reporte de
`api-exception` com relançamento, o funcionamento sem `onError`, o filtro
defensivo (`applyDefensiveFilter`) e a correspondência por prefixo
(`isDefensiveCategory`).

**Teste manual** (chama a API real da Anthropic):

```bash
cd packages/core
cp .env.example .env    # preencha ANTHROPIC_API_KEY
npm run test-analysis-real
```

---

## Integração no pipeline

```typescript
import { scanWorkspace } from "@flycheck/core"; // triage
import { analyzeProject, getProvider } from "@flycheck/core"; // analysis + providers

const triageFindings = await scanWorkspace(rootPath);
const provider = getProvider("anthropic");
const analysisFindings = await analyzeProject(rootPath, triageFindings, provider);

const allFindings = [...triageFindings, ...analysisFindings];
// → passa allFindings para o Agente de Feedback Educativo
```

---

## Posição no pipeline

```
[Agente de Triagem]  →  [Agente de Análise Contextual]  →  [Agente de Feedback Educativo]
  determinístico           usa LLM (1 chamada/arquivo)        usa LLM (1 chamada por achado)
  sem custo de API         recebe achados da Triagem           gera explicação didática
```

---

## Trabalho futuro

- Implementar `OpenAIProvider` usando o SDK oficial `openai`
- Implementar `GoogleProvider` usando `@google/generative-ai`
- Expor seleção de provider na UI da extensão VSCode (configuração do usuário)
- Trocar modelo para `claude-sonnet-5` (ou equivalente) antes da entrega final
