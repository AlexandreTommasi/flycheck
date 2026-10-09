# Sistema de Logs do Pipeline

Registro automático de cada execução do pipeline FlyCheck e de cada erro que
acontece durante ela.

---

## Por que existe

Antes disso, o resultado de uma execução só aparecia na tela e sumia. Três
consequências práticas:

1. **Não dava para acompanhar a qualidade do pipeline ao longo do tempo.**
   Quando alguém ajusta o prompt do Agente de Análise ou do Feedback, a
   validação era manual — rodar, ler a saída, comparar de memória com a vez
   anterior.
2. **Erros sumiam sem deixar rastro.** Truncamento por `max_tokens` e resposta
   malformada da API já aconteceram de verdade, e só foram descobertos porque
   alguém estava olhando o terminal naquele instante.
3. **Faltava dado real para o artigo.** A seção de Resultados/Discussão do TCC
   precisa de números concretos (achados por categoria, taxa de sucesso do
   Feedback), e esse dado não era guardado em lugar nenhum.

---

## Onde ficam os arquivos

```
packages/core/logs/          ← pasta inteira no .gitignore
├── runs.jsonl                ← 1 linha por execução (resumo, sem conteúdo)
└── errors.jsonl              ← 1 linha por erro (detalhado, com saída bruta da LLM)
```

O caminho é resolvido a partir da localização do próprio módulo, não do
diretório de onde você chamou o comando — então vale tanto rodando
`npm run check` no terminal quanto rodando a extensão dentro do VSCode.

Para mandar os logs para outro lugar, defina `FLYCHECK_LOG_DIR`:

```bash
FLYCHECK_LOG_DIR=/tmp/flycheck-logs npm run check -- "minha-pasta"
```

Formato **JSONL**: um objeto JSON completo por linha, sem vírgula nem colchete
entre eles. Isso permite acrescentar linhas com `append` (várias execuções
gravando no mesmo arquivo, sem reescrever nada) e ler o arquivo linha a linha
sem carregar tudo na memória.

---

## `runId` — o que liga os dois arquivos

No começo de cada execução é gerado um `runId` no formato
`<timestamp>-<sufixo aleatório>` (ex: `1758400500000-a1b2c3`). Esse mesmo valor
vai na linha que a execução grava em `runs.jsonl` **e** em toda linha de
`errors.jsonl` gerada durante ela.

É isso que permite responder com precisão "quais erros aconteceram nesta
execução específica", sem adivinhar por proximidade de horário — importante
porque duas execuções podem rodar com poucos segundos de diferença.

---

## `runs.jsonl` — resumo de cada execução

```
{"runId":"1758400500000-a1b2c3","timestamp":"2026-09-20T22:15:00.000Z","targetPath":"test-scenarios","totalFiles":14,"triageFindings":11,"analysisFindings":45,"totalFindings":56,"feedbacksGenerated":53,"feedbacksExcluded":3,"findingsBySeverity":{"critical":22,"important":30,"suggestion":4},"language":"pt-BR","durationMs":184320,"analysisTokens":{"inputTokens":12400,"outputTokens":830,"cacheCreationTokens":0,"cacheReadTokens":0,"estimatedCostUsd":0.013240},"feedbackTokens":{"inputTokens":68900,"outputTokens":14200,"cacheCreationTokens":1180,"cacheReadTokens":67720,"estimatedCostUsd":0.066332}}
```

| Campo                                                   | O que é                                                                                                                                     |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `runId`                                                 | Identificador da execução, compartilhado com `errors.jsonl`.                                                                                |
| `timestamp`                                             | ISO 8601, momento em que a execução terminou.                                                                                               |
| `targetPath`                                            | **Só o nome da pasta analisada**, nunca o caminho completo do disco — evita registrar a estrutura de pastas pessoal de quem rodou.          |
| `totalFiles`                                            | Quantos arquivos a varredura cobriu.                                                                                                        |
| `triageFindings` / `analysisFindings` / `totalFindings` | Achados por agente e o total.                                                                                                               |
| `feedbacksGenerated` / `feedbacksExcluded`              | Quantos feedbacks saíram bem e quantos foram descartados (truncamento ou validação). A razão entre os dois é a taxa de sucesso do Feedback. |
| `findingsBySeverity`                                    | Contagem por `critical` / `important` / `suggestion`.                                                                                       |
| `language`                                              | Idioma do feedback gerado.                                                                                                                  |
| `durationMs`                                            | Duração total da execução.                                                                                                                  |
| `analysisTokens` *(opcional)*                           | Soma de tokens de todas as chamadas do Agente de Análise: `inputTokens`, `outputTokens`, `cacheCreationTokens`, `cacheReadTokens`, `estimatedCostUsd`. Ausente se `--only-triage` foi usado ou o provider não reporta uso. |
| `feedbackTokens` *(opcional)*                           | Idem para o Agente de Feedback Educativo. Ausente se `--no-feedback` / `--only-triage` foi usado.                                          |

**Contrato de privacidade:** este arquivo nunca contém código-fonte, saída de
LLM nem `technicalDescription`. Só números, categorias e o nome da pasta. Pode
ser lido e compartilhado livremente.

---

## `errors.jsonl` — cada anomalia, com detalhe

Toda vez que algo sai do esperado, uma linha é gravada aqui. Todas as linhas
compartilham `runId`, `timestamp`, `errorType` e `message`; cada tipo acrescenta
os campos que fazem sentido para ele.

### `truncation` — o modelo estourou `max_tokens` no meio da tool call

```
{"runId":"1758400500000-a1b2c3","timestamp":"2026-09-20T22:15:03.000Z","errorType":"truncation","findingId":"7b222b7022f5","category":"sql-injection","file":"sql-injection.positive.js","stopReason":"max_tokens","message":"generateFeedback truncated by max_tokens for finding 7b222b7022f5 (...)","rawResponse":"conteúdo bruto retornado pela API antes de ser descartado"}
```

### `validation` — a resposta veio, mas reprovou na validação

```
{"runId":"1758400500000-a1b2c3","timestamp":"2026-09-20T22:16:10.000Z","errorType":"validation","findingId":"4f81cb890c7b","category":"unsafe-innerHTML","file":"unsafe-innerHTML.positive.js","message":"Feedback inválido — achado 4f81cb890c7b excluído. Campos reprovados: suggestedFix (...)","invalidFields":["suggestedFix"],"rawResponse":"o objeto completo que a LLM devolveu, antes da validação rejeitar"}
```

`invalidFields` lista exatamente quais dos 5 campos reprovaram — é o que
transforma "deu erro de novo" em "o `suggestedFix` sempre vem vazio nessa
categoria", que é um problema de prompt acionável.

Uma resposta em que o modelo não chamou a tool (`MalformedResponseError`)
também entra como `validation`, com `invalidFields` vazio.

### `api-exception` — a chamada em si falhou

```
{"runId":"1758400500000-a1b2c3","timestamp":"2026-09-20T22:20:44.000Z","errorType":"api-exception","provider":"anthropic","message":"Request timed out after 30000ms","stack":"primeiras 3 linhas do stack trace"}
```

Aqui normalmente não há `rawResponse`: a chamada falhou antes de qualquer
conteúdo voltar, então `message` e `stack` são a informação disponível. O stack
é cortado nas 3 primeiras linhas — o suficiente para localizar a falha, sem
arrastar payload junto.

---

## Privacidade: por que `errors.jsonl` guarda a saída bruta

Decisão consciente: **sim, `rawResponse` é gravado**, e isso significa que o
arquivo pode conter trechos do código analisado (a LLM cita código real ao
explicar um problema ou sugerir a correção).

Sem isso, fica quase impossível investigar por que um feedback específico veio
quebrado — o erro viraria só "achado X foi excluído", que é exatamente o
problema que este sistema veio resolver. Por isso a pasta `packages/core/logs/`
inteira está no `.gitignore`: é dado local de cada máquina e não vai para o
repositório.

### Mascaramento de segredos

Antes de qualquer `rawResponse` chegar ao disco, ele passa por
`maskSecrets()` (`src/logging/maskSecrets.ts`), que substitui por
`[SEGREDO OCULTADO]` qualquer trecho com cara de credencial: chaves
OpenAI/Anthropic/Google/Slack/GitHub/AWS, blocos de chave privada, tokens
`Bearer` e valores atribuídos a `apiKey`, `token`, `secret`, `senha`.

Exemplo de linha já mascarada:

```
{"runId":"1758400680000-d4e5f6","errorType":"validation","findingId":"99b2499ecca3","category":"exposed-secret","file":"secret-anthropic.positive.js","invalidFields":["whatIsWrong"],"rawResponse":"...sua chave é [SEGREDO OCULTADO], que precisa ser movida para uma variável de ambiente..."}
```

**O mascaramento roda em todos os achados, não só nos de categoria
`exposed-secret`.** O risco óbvio é o achado de segredo, onde a LLM cita o valor
da chave dentro da explicação. Mas a LLM também pode citar uma chave que está no
mesmo arquivo enquanto explica um problema de outra categoria, e o custo de
mascarar sempre é o mesmo. Uma linha de log é escrita uma vez e lida muitas.

O mascaramento acontece num único ponto, dentro de `createRunLogger`, logo antes
da escrita — nenhum chamador consegue esquecer de aplicá-lo.

---

## Ler os logs: `npm run log-summary`

```bash
npm run log-summary                 # da raiz do repositório
npm run log-summary -- --runs 5     # detalha só as 5 execuções mais recentes
```

Saída (exemplo):

```
=== FlyCheck — Resumo dos Logs ===
Pasta de logs: C:\Users\...\packages\core\logs

EXECUÇÕES (runs.jsonl)
────────────────────────────────────────────────────────────────────────
  Execuções registradas : 3
  Período               : 2026-09-26T00:24:39.781Z → 2026-09-26T00:25:03.267Z
  Achados (total)       : 33
  Achados por execução  : 11.0 em média
  Duração média         : 198ms
  Feedback bem-sucedido : 30/33 (90.9%)
  Severidade            : 24 critical, 9 important, 0 suggestion

  Tokens (médias por execução):
    Análise Contextual : 4133 in / 277 out — US$ 0.0044
    Feedback Educativo : 22967 in / 4733 out — US$ 0.0372 (cache: 393 write, 22574 read)
    Total              :                        US$ 0.0416/execução

  Últimas 3 execuções:
  runId                  pasta              achados  feedback   taxa  duração
  1790382279598-69ri4g   test-scenarios          11     10/11  90.9%    183ms
  ...

ERROS (errors.jsonl)
────────────────────────────────────────────────────────────────────────
  Eventos registrados: 3

  Por tipo:
     2  truncation
     1  validation

  Categorias de achado que mais falham:
     2  exposed-secret
     1  unsafe-innerHTML
  ...
```

A tabela por execução é o que mostra a evolução ao longo do tempo: depois de
ajustar um prompt, rode de novo e compare a coluna `taxa` com as linhas
anteriores.

**O resumo nunca imprime `rawResponse`.** Para investigar um caso específico,
abra `packages/core/logs/errors.jsonl` e procure pelo `runId` ou `findingId`:

```bash
grep '7b222b7022f5' packages/core/logs/errors.jsonl
```

---

## Como isso se encaixa na arquitetura

Os agentes continuam sendo funções puras: nenhum deles abre arquivo para
escrita. Quando algo dá errado, o agente chama o callback `onError` que recebeu
por parâmetro, e quem injetou esse callback (o orquestrador) é que decide o que
fazer com o evento.

```
agentes (puros)  --onError(event)-->  RunLogger (infra)  --appendFileSync-->  logs/*.jsonl
```

Consequências práticas:

- Testar um agente não precisa de sistema de arquivos — basta passar um
  callback que acumula os eventos num array.
- O `onError` é opcional: sem ele, os agentes se comportam exatamente como
  antes (aviso no `console.warn` e segue o baile).
- Uma falha ao gravar o log nunca derruba a análise: `createRunLogger` engole a
  exceção e emite um `console.warn`.

Os dois orquestradores criam o logger:

| Onde                                                | Arquivo                                            |
| --------------------------------------------------- | -------------------------------------------------- |
| CLI (`npm run check`, `npm run test-feedback-real`) | `packages/core/scripts/pipeline-runner.ts`         |
| Extensão (`FlyCheck: Analisar Workspace`)           | `packages/extension/src/commands/scanWorkspace.ts` |

Ambos imprimem o `runId` no começo da execução (terminal e painel Output,
respectivamente), para facilitar cruzar com os logs depois.

> **Follow-up conhecido:** a orquestração do pipeline hoje está duplicada entre
> esses dois arquivos. Unificá-la num `runPipeline()` dentro do core deixaria a
> criação do logger num lugar só — ficou fora do escopo desta implementação.
