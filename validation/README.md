# FlyCheck — Validação Técnica

Conjunto de artefatos para medir objetivamente a qualidade do pipeline de agentes do FlyCheck, conforme a metodologia do artigo do TCC.

## O que é

Uma API Node/Express de "lista de tarefas" gerada no estilo vibe coding, com:

- **10 vulnerabilidades plantadas** cobrindo todas as 5 categorias da Triagem + 5 falhas que só a Análise Contextual deve detectar
- **Trechos seguros** (armadilhas de falso positivo) parecidos com os vulneráveis
- **1 arquivo completamente limpo** (`config.js`)

> **Nota:** Os tokens e credenciais nos arquivos do projeto são **sintéticos e sem valor real**, plantados propositalmente para testar a detecção de segredos expostos. O repositório usa `.github/secret_scanning.yml` para excluir `validation/project/**` e `test-scenarios/**` do GitHub Secret Scanning.

Ver `EXPECTED.md` para o gabarito completo e `expected.json` para o formato de máquina.

## Como rodar

```bash
# 1. Build do core (só necessário na primeira vez ou após mudanças)
npm run build

# 2. Rodar a validação (requer ANTHROPIC_API_KEY)
export ANTHROPIC_API_KEY="sk-ant-..."
npm run validate

# 3. Rodar com múltiplas execuções (para medir variância do LLM)
npm run validate -- --runs 5

# 4. Rodar só Triagem + Análise, sem Feedback (mais barato)
npm run validate -- --runs 3 --no-feedback
```

## Custo aproximado por execução

| Modo | Chamadas à API | Custo estimado |
|------|---------------|----------------|
| Só Triagem | 0 | US$ 0.00 |
| Triagem + Análise (`--no-feedback`) | 9 (1/arquivo) | ~US$ 0.02–0.03 |
| Pipeline completo | 9 análise + N feedback | ~US$ 0.07–0.15 |

*Estimativa para claude-3-5-haiku. Com claude-3-5-sonnet o custo é ~4×.*

## Como ler o resultado

O arquivo `validation/results/<data-hora>.json` contém dois conjuntos de métricas lado a lado:

```json
{
  "runs": 1,
  "strict": {
    "metrics": {
      "tp": 6, "fp": 8, "fn": 4,
      "precision": 0.429, "recall": 0.6,
      "triageTp": 5, "triageFp": 0, "triageFn": 0,
      "analysisTp": 1, "analysisFp": 8, "analysisFn": 4,
      "fpInSafeRegion": 2,
      "falseNegativeIds": ["vuln-006", "vuln-007", "vuln-008", "vuln-010"],
      "discardedByCategory": { "missing-authentication-check": 2, ... },
      "totalCostUsd": 0.0925,
      "durationMs": 54104
    },
    "vulnDetectionRate": {
      "vuln-001": { "found": 1, "total": 1, "rate": 1.0 }
    }
  },
  "location": { "metrics": { ... }, "vulnDetectionRate": { ... } },
  "rawFindings": [
    { "file": "routes/auth.js", "startLine": 13, "endLine": 16,
      "category": "sql-injection", "origin": "triage", ... }
  ]
}
```

Com `--runs N > 1`, o formato muda para `{ strict: { aggregated: ... }, location: { aggregated: ... } }`, onde cada métrica numérica vira `{ "mean": ..., "stddev": ... }`.

O campo `rawFindings` (apenas em rodada única) lista todos os achados com caminhos relativos, permitindo diagnóstico manual comparado ao `expected.json`.

## Dois critérios de casamento

O resultado traz sempre **dois conjuntos de métricas**:

| Critério | Arquivo | Linhas | Categoria |
|----------|---------|--------|-----------|
| **location** | ✓ | ✓ | ignorada |
| **strict** | ✓ | ✓ | deve estar em `acceptCategories` |

- **location** é o teto teórico: mostra se o modelo encontrou a localização certa independente de como nomeou o problema.
- **strict** é a métrica principal: exige que a categoria esteja no conjunto aceito pelo gabarito.

A diferença `location.recall − strict.recall` revela quanto recall se perde por nomenclatura inadequada versus não-detecção real.

Cada entrada do gabarito casa com no máximo um finding em cada modo. Findings extras são FP; entradas não casadas são FN.

## Diagnosticando FNs com o discardedByCategory

Categorias com prefixo `missing-` são descartadas pelo filtro defensivo do pipeline (exceto quando há um achado de Triagem na mesma linha). Se um FN aparece e há entradas em `discardedByCategory` com `missing-authentication-check`, `missing-authorization` ou similares, o modelo provavelmente **encontrou** o problema mas o categorizou de forma defensiva. A métrica `location` também ajuda a distinguir esses casos.
