# FlyCheck

Extensão VSCode que analisa código gerado com apoio de IA e devolve feedback
educativo através de um personagem: uma mosca que pousa nos trechos
problemáticos do código, guiando o aprendizado de quem ainda não tem domínio
técnico (estudantes iniciantes e criadores de MVP sem formação técnica em
"vibe coding").

Projeto desenvolvido como Trabalho de Conclusão de Curso (Engenharia de
Software, INATEL).

## Status atual

- ✅ **Agente de Triagem** implementado: detecção de segredos expostos
  (OpenAI, Anthropic, Google/Gemini, Slack) e de 5 padrões de código
  perigosos via análise de AST (eval, SQL injection, innerHTML não
  sanitizado, TLS desabilitado). 20 testes automatizados passando.
- ✅ **Agente de Análise Contextual** implementado: usa LLM via sistema
  BYOK (Anthropic implementado; OpenAI e Google como placeholders). Recebe
  o código e os achados da Triagem, identifica problemas sutis via tool use
  estruturado. 7 testes automatizados passando.
- 🚧 **Agente de Feedback Educativo**: ainda não implementado (próxima
  etapa do pipeline).
- 🚧 **Integração mínima com o VSCode**: implementada, ainda não validada
  em execução. O comando `FlyCheck: Analisar Workspace` conecta o pipeline
  real (Triagem + Análise Contextual) e imprime os achados no painel
  Output ("FlyCheck"). Falta rodar de ponta a ponta e confirmar que
  funciona (ver tarefa de validação no roadmap). Ainda sem interface
  visual (badges, mosca, webview) — só texto no console por enquanto.
- 🚧 **Extensão VSCode**: scaffold do restante (decorations, painel de
  diagnósticos, sidebar, webview) criado, mas ainda sem lógica conectada ao
  `@flycheck/core`.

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
3. **Feedback Educativo** *(planejado)* — converterá cada achado técnico
   numa explicação didática: o que está errado, por que importa, um exemplo
   de consequência real, e uma pergunta que estimula quem está aprendendo a
   pensar antes de ver a correção.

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
│   │   ├── providers/      # adaptadores de LLM (BYOK)
│   │   │   ├── anthropic.ts      # AnthropicProvider (real)
│   │   │   ├── openai.ts         # OpenAIProvider (placeholder)
│   │   │   ├── google.ts         # GoogleProvider (placeholder)
│   │   │   └── types.ts          # AIProvider, RawFinding
│   │   └── types.ts        # tipos compartilhados (Finding, TriageCategory)
│   └── test-scenarios/     # fixtures manuais de validação (positivo/negativo)
└── extension/              # extensão VSCode
    └── src/
        ├── commands/       # comandos disparados pelo usuário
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
- [`CLAUDE.md`](CLAUDE.md) — contexto e convenções do projeto para
  desenvolvimento assistido por IA.

## Equipe

- Alexandre Tommasi Alves — Engenharia de Software
- Matheus Augusto de Faria Silveira — Engenharia de Software
- Antonio Augusto D'Assumpção — Engenharia de Software
- Davi Padula Rabelo — Engenharia de Computação

**Orientador:** Prof. Daniel Albino Mosca Rodrigues

INATEL (Instituto Nacional de Telecomunicações).
