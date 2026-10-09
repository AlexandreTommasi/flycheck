# Agente de Feedback Educativo

**Tipo:** LLM (usa modelo de linguagem)
**Pacote:** `packages/core/src/feedback/`
**Ponto de entrada:** `generateFeedback(findings, code, provider, language?, onError?, onTotalUsage?): Promise<EducationalFeedback[]>`

---

## Responsabilidade

Terceiro e último agente do pipeline FlyCheck. Recebe a lista consolidada de
achados (`Finding[]`) produzida pelos agentes de Triagem e Análise Contextual
e converte cada um em uma explicação didática pensada para alguém **sem
formação técnica em programação** — estudantes iniciantes e criadores de MVP
em "vibe coding".

Para cada achado, o agente gera cinco campos:

- **whatIsWrong** — o que está errado, em linguagem simples e sem jargão inexplicado
- **whyItMatters** — por que o problema importa (impacto em usuários, dados ou segurança)
- **realWorldConsequence** — um cenário concreto e plausível das consequências
- **socraticQuestion** — pergunta que estimula o dev a descobrir a solução por conta própria
- **suggestedFix** — sugestão de correção específica ao código real do achado

---

## Interface pública

```typescript
// packages/core/src/feedback/index.ts
export async function generateFeedback(
  findings: Finding[],
  code: Map<string, string>,
  provider: AIProvider,
  language: SupportedLanguage = "pt-BR",
  onError?: ErrorReporter,
  onTotalUsage?: (usage: TokenUsage) => void
): Promise<EducationalFeedback[]>
```

**Parâmetros:**
- `findings` — lista de achados a processar (origem triage, analysis ou ambas)
- `code` — mapa de `filePath → conteúdo` dos arquivos (necessário para extrair o snippet de contexto)
- `provider` — implementação de `AIProvider` (BYOK)
- `language` — idioma do feedback gerado (padrão: `"pt-BR"`). Tipo `SupportedLanguage` em `types.ts`.
- `onError` — callback opcional chamado a cada achado descartado (ver
  [Reporte de erros](#reporte-de-erros)). Omitir não muda o comportamento: o
  agente continua avisando no `console.warn` e seguindo com os demais achados.
- `onTotalUsage` — callback opcional chamado com a soma dos tokens consumidos em todos os achados após o processamento paralelo. Recebe um `TokenUsage` com `inputTokens`, `outputTokens`, `estimatedCostUsd` e campos de cache opcionais.

O agente também exporta `findInvalidFields(raw): string[]`, usado internamente
pela validação e testável isoladamente.

**Retorno:** uma lista de `EducationalFeedback` na **mesma ordem** dos achados de entrada.
Lista vazia retorna `[]` sem chamar o provider.

---

## Estratégia de chamadas

**1 chamada de LLM por achado**, processadas **em paralelo** com `Promise.allSettled`.

Cada achado recebe sua própria chamada isolada para manter o foco do modelo
num único problema. Chamadas paralelas reduzem o tempo total de resposta sem
risco de interferência, já que os achados são independentes entre si.

`Promise.allSettled` (em vez de `Promise.all`) garante que uma falha em um
achado não cancela os demais: feedbacks válidos são retornados normalmente,
os falhos são registrados via `console.warn` e excluídos do resultado.

---

## Reporte de erros

Um achado descartado é reportado duas vezes, de propósito: no `console.warn`,
para quem está olhando a saída na hora, e no callback `onError`, para que o
problema sobreviva à execução. O agente **não escreve em disco** — quem injeta
o `onError` (o orquestrador) é que grava em `logs/errors.jsonl`. Ver
[`docs/sistema-de-logs.md`](../sistema-de-logs.md).

Cada descarte é classificado num dos três tipos:

| `errorType` | Quando | Campos próprios |
| ----------- | ------ | --------------- |
| `truncation` | O provider lançou `TruncatedResponseError` (`stop_reason: "max_tokens"`) | `stopReason`, `rawResponse` com o conteúdo parcial |
| `validation` | A resposta chegou inteira mas reprovou na validação dos 5 campos, ou o modelo não chamou a tool (`MalformedResponseError`) | `invalidFields`, `rawResponse` com o objeto cru |
| `api-exception` | Qualquer outra exceção do provider (rede, auth, rate limit) | `provider`, `stack` (3 primeiras linhas) |

`invalidFields` é o que torna um problema de prompt acionável: em vez de
"o achado X foi excluído", o log mostra que `suggestedFix` vem vazio
sistematicamente numa certa categoria.

---

## Contexto de código enviado ao LLM

O agente não envia o arquivo inteiro para cada chamada — extrai um trecho de
contexto ao redor do problema via `extractCodeContext()` em `src/feedback/prompt.ts`:

- **Arquivo pequeno (≤ 40 linhas):** envia o arquivo inteiro
- **Arquivo maior:** envia `startLine − 5` até `endLine + 5` (5 linhas de
  contexto antes e depois do trecho problemático)

Todas as linhas retornadas têm o número de linha prefixado (`"42 | código"`),
o que permite ao modelo referenciar linhas exatas no `suggestedFix`.

Essa escolha equilibra contexto suficiente para o modelo entender o problema
com economia de tokens (e foco na explicação certa).

---

## Suporte a idiomas

O campo `language: SupportedLanguage` controla o idioma do feedback gerado pelo modelo.
Segue o mesmo padrão BYOK: a interface define o contrato, cada provider implementa
quando suportado, e lança erro descritivo para idiomas não implementados.

```typescript
// packages/core/src/types.ts
type SupportedLanguage = "pt-BR";
// Novos idiomas serão adicionados aqui — cada provider lança erro até implementar.
```

**Estado atual:**

| Idioma | Status |
| ------ | ------ |
| `"pt-BR"` | ✅ implementado em `AnthropicProvider` |

O prompt enviado ao modelo é inteiramente em português brasileiro. Os nomes dos campos
do schema (`flySpeech`, `socraticQuestion`, `suggestedFix`) ficam em inglês por convenção
de código; o conteúdo gerado pelo modelo é em português.

---

## Sistema de providers (BYOK)

O método `generateFeedback` foi adicionado à interface `AIProvider`:

```typescript
// packages/core/src/providers/types.ts
interface AIProvider {
  analyzeCode(code: string, triageFindings: Finding[], fileName: string, onUsage?: (usage: TokenUsage) => void): Promise<RawFinding[]>;
  generateFeedback(finding: Finding, code: string, language: SupportedLanguage, onUsage?: (usage: TokenUsage) => void): Promise<RawFeedback>;
}
```

| Provider            | Status              | Chave de ambiente    |
| ------------------- | ------------------- | -------------------- |
| `AnthropicProvider` | ✅ implementado     | `ANTHROPIC_API_KEY`  |
| `OpenAIProvider`    | 🚧 placeholder      | `OPENAI_API_KEY`     |
| `GoogleProvider`    | 🚧 placeholder      | `GOOGLE_API_KEY`     |

---

## Saída via tool use

O `AnthropicProvider` usa *tool use* com a ferramenta `provide_feedback` e
`tool_choice: { type: "any" }` — mesmo padrão do `report_findings` na
Análise Contextual. Garante JSON válido na saída sempre, sem precisar parsear
texto livre.

**Modelo atual:** `claude-haiku-4-5-20251001` (barato para desenvolvimento).
Trocar por modelo mais capaz antes da entrega final — ver TODO em `anthropic.ts`.

**`max_tokens`:** 500. O Feedback gera 3 campos curtos (`flySpeech` ≤ 400 chars,
`socraticQuestion` ~1 frase, `suggestedFix` ≤ 3 linhas de código), totalizando
~150–350 tokens de output. 500 garante margem sem desperdiçar janela de contexto.

**Prompt caching:** o `FEEDBACK_SYSTEM_PROMPT` (~850 tokens) está abaixo do mínimo
de 1024 tokens exigido pelo haiku-4-5 para caching, portanto o caching não está
ativo no momento. O bloco estático é mantido separado do conteúdo dinâmico
para facilitar a ativação do cache se o prompt crescer com exemplos adicionais.

---

## Contrato de saída

```typescript
// packages/core/src/types.ts
interface EducationalFeedback {
  findingId: string;            // id do Finding original (referência cruzada)
  flySpeech: string;            // a mosca fala em 1ª pessoa; máx 400 chars
  socraticQuestion: string;     // 1 pergunta que estimula reflexão
  suggestedFix: string;         // ≤ 3 linhas de código + 1 frase de contexto
}
```

---

## Como testar

**Testes automatizados** (não fazem chamada real à API, rodam no CI):

```bash
npm run test:core
```

Os testes usam `FakeProvider` — implementação de `AIProvider` que retorna
dados configuráveis sem chamar nenhuma API. Cobertura em `src/feedback/index.test.ts` (**18 testes**):

- Lista vazia retorna `[]` sem chamar o provider
- Um achado → `EducationalFeedback` com `findingId` correto e todos os campos mapeados
- Múltiplos achados → lista na mesma ordem dos achados de entrada, cada um com ID correto
- Processamento paralelo verificado: promises resolvidas fora de ordem, saída mantém ordem de entrada
- Código correto do arquivo enviado para cada achado (sem cruzamento entre arquivos)
- Arquivo ausente no mapa de código → usa string vazia (não lança exceção)
- Provider lança exceção em um achado → achado excluído, demais feedbacks retornados normalmente (`Promise.allSettled`)
- Feedback com campo vazio, markup XML suspeito, entidade HTML ou cirílico em `flySpeech` → achado excluído, demais retornados normalmente
- `findInvalidFields` isolado: resposta válida, campo vazio, markup suspeito, entidade HTML (`&lt;`), cirílico em `flySpeech`, resposta que nem é objeto
- Reporte de erro: `truncation` preserva o conteúdo parcial; `validation` lista os `invalidFields`; resposta malformada vira `validation`; qualquer outra exceção vira `api-exception` com stack de 3 linhas
- Um evento por achado falho, nenhum para os bem-sucedidos
- Sem `onError`, o comportamento é idêntico ao anterior

**Teste manual** (chama a API real da Anthropic):

```bash
cd packages/core
cp .env.example .env    # preencha ANTHROPIC_API_KEY
npm run test-feedback-real
```

Roda o pipeline completo (Triagem → Análise Contextual → Feedback Educativo)
contra dois fixtures de exemplo (`calculation.ts` e `data.ts`) e imprime o
feedback gerado para os 2 primeiros achados. **Não roda no CI.**

---

## Integração no pipeline

```typescript
import { scanWorkspace, analyzeProject, generateFeedback, getProvider } from "@flycheck/core";
import { readFileSync } from "fs";

const provider = getProvider("anthropic");

// 1. Triage (deterministic)
const triageFindings = await scanWorkspace(rootPath);

// 2. Contextual Analysis (LLM, 1 call per file)
const analysisFindings = await analyzeProject(rootPath, triageFindings, provider);

// 3. Educational Feedback (LLM, 1 call per finding, parallel)
const allFindings = [...triageFindings, ...analysisFindings];
const codeMap = new Map(files.map((f) => [f, readFileSync(f, "utf-8")]));
const feedbacks = await generateFeedback(allFindings, codeMap, provider);

// feedbacks[i] corresponds to allFindings[i]
```

---

## Posição no pipeline

```
[Agente de Triagem]  →  [Agente de Análise Contextual]  →  [Agente de Feedback Educativo]
  determinístico           usa LLM (1 chamada/arquivo)        usa LLM (1 chamada/achado)
  sem custo de API         detecta problemas sutis             gera explicação didática
```

---

## Trabalho futuro

- Implementar `generateFeedback` em `OpenAIProvider` e `GoogleProvider`
- Adicionar `"en-US"` a `SupportedLanguage` e implementar prompt em inglês (arquitetura já pronta)
- Cache de feedback por `findingId` para evitar chamadas repetidas em sessões consecutivas
- Trocar modelo para `claude-sonnet-5` antes da entrega final (atualmente usa `claude-haiku-4-5-20251001`)
