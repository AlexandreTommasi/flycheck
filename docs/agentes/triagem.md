# Agente de Triagem

**Tipo:** Determinístico (sem LLM)
**Pacote:** `packages/core/src/triagem/`
**Ponto de entrada:** `scanWorkspace(rootPath: string): Promise<Achado[]>`

---

## Responsabilidade

Primeiro agente do pipeline do FlyCheck. Varre o workspace inteiro e detecta problemas que podem ser identificados com certeza — sem custo de API, sem latência de rede, sem ambiguidade. O resultado alimenta o Agente de Análise Contextual como contexto pré-computado.

---

## O que detecta

### Segredos expostos (`secret-exposto`)

Detectados via [secretlint](https://github.com/secretlint/secretlint) com o preset recomendado mais regras explícitas para os 3 provedores BYOK do FlyCheck:

| Provedor                    | Formato detectado               | Regra                                                     |
| --------------------------- | ------------------------------- | --------------------------------------------------------- |
| OpenAI                      | `sk-<20chars>T3BlbkFJ<20chars>` | `@secretlint/secretlint-rule-openai` (via preset)         |
| Anthropic                   | `sk-ant-api0X-<90+chars>AA`     | `@secretlint/secretlint-rule-anthropic` (via preset)      |
| Google/Gemini               | `AIzaSy<33chars>`               | `@secretlint/secretlint-rule-pattern` (regex customizado) |
| Slack, GitHub, AWS e outros | vários formatos                 | preset recomendado                                        |

### Padrões de código perigosos (via AST com Babel)

| Categoria                  | Severidade | O que detecta                                                                              |
| -------------------------- | ---------- | ------------------------------------------------------------------------------------------ |
| `eval-perigoso`            | crítico    | `eval(expr)` e `new Function(expr)` com argumento não-literal                              |
| `sql-injection`            | crítico    | `.query()`, `.execute()`, `.run()` com concatenação de string ou template literal dinâmico |
| `innerhtml-nao-sanitizado` | importante | `element.innerHTML = expr` com valor não-literal; `dangerouslySetInnerHTML` em JSX         |
| `tls-desabilitado`         | importante | `{ rejectUnauthorized: false }` em opções de requisição HTTPS                              |

---

## O que não detecta (por design)

- **Problemas de lógica de negócio** — esses ficam para o Agente de Análise Contextual (usa LLM)
- **Arquivos de teste** (`*.test.*`, `*.spec.*`) — ignorados para evitar falsos positivos com padrões perigosos intencionais nos testes
- **Dependências externas** (`node_modules/`, `dist/`, `out/`) — não são código do projeto

---

## Contrato de saída

```typescript
interface Achado {
  id: string; // sha256(arquivo + linhaInicio + categoria)[0:12]
  arquivo: string; // caminho absoluto
  linhaInicio: number;
  linhaFim: number;
  severidade: "critico" | "importante" | "sugestao";
  categoria: string; // valor de CategoriaTriagem
  origem: "triagem"; // sempre "triagem" para achados deste agente
  descricaoTecnica: string;
}
```

---

## Dependências

| Pacote                                         | Uso                                                                |
| ---------------------------------------------- | ------------------------------------------------------------------ |
| `fast-glob`                                    | Descoberta de arquivos no workspace                                |
| `@secretlint/node`                             | Engine de detecção de segredos                                     |
| `@secretlint/secretlint-rule-preset-recommend` | Preset com regras para OpenAI, Anthropic, Slack, GitHub, AWS, etc. |
| `@secretlint/secretlint-rule-pattern`          | Regex customizado para Google/Gemini API key                       |
| `@babel/parser`                                | Parse do código-fonte em AST                                       |
| `@babel/traverse`                              | Navegação na AST para detecção de padrões                          |
| `@babel/types`                                 | Helpers para verificar tipos de nó na AST                          |

---

## Como testar

```powershell
# Testes automatizados (20 testes, roda no CI)
npm run test --workspace=@flycheck/core

# Validação visual contra os 14 cenários de referência
cd packages/core && npm run validar-triagem

# Scan de qualquer projeto real
cd packages/core && npm run validar-triagem -- --path "C:\caminho\para\projeto"
```

Para documentação completa de testes e integração, ver [`packages/core/src/triagem/README.md`](../../packages/core/src/triagem/README.md).

---

## Posição no pipeline

```
[Agente de Triagem]  →  [Agente de Análise Contextual]  →  [Agente de Feedback Educativo]
  determinístico           usa LLM (1 chamada)                  usa LLM (1 chamada por achado)
  sem custo de API         recebe achados da Triagem             gera explicação didática
```

O resultado da Triagem é passado como contexto para a Análise Contextual — o LLM recebe tanto o código quanto os achados já encontrados, evitando redescobrir o que já é certeza.
