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
- core/          # lógica de análise: pipeline de agentes, providers de IA
  - src/
    - triagem/       # Agente de Triagem (determinístico, sem LLM)
    - analise/       # Agente de Análise Contextual (usa LLM)
    - feedback/       # Agente de Feedback Educativo (usa LLM)
    - providers/      # adaptadores para OpenAI, Anthropic, Google (BYOK)
    - types.ts        # tipos compartilhados (Achado, Severidade, etc.)
- extension/      # extensão VSCode: sidebar, badges, decorations, webview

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
- Nomes de arquivo e função em português quando forem específicos do domínio
  do projeto (ex: triagem, achado), em inglês para conceitos técnicos
  genéricos (ex: parser, scanner).
- Cada agente é uma função pura que recebe input e devolve output, sem
  estado global, sem side effect além de leitura de arquivo.
- Testes com Vitest, um arquivo .test.ts ao lado de cada módulo.
- Commits em português, seguindo Conventional Commits (feat:, fix:,
  chore:, test:).

## Tipo central: Achado

Toda saída de agente de análise usa essa estrutura (ajustar em types.ts
conforme necessário, mas manter os agentes consistentes entre si):

interface Achado {
  id: string;           // sha256(arquivo + linhaInicio + categoria)[0:12]
  arquivo: string;
  linhaInicio: number;
  linhaFim: number;
  severidade: "critico" | "importante" | "sugestao";
  categoria: string;    // texto livre — ver nota abaixo
  origem: "triagem" | "analise" | "feedback";
  descricaoTecnica: string;
}

O campo "categoria" serve para agrupamento e exibição na UI. A descrição
detalhada do problema sempre vai em "descricaoTecnica", independente do
valor de categoria.

O design intencional é: categoria é string (texto livre) na interface Achado
porque agentes baseados em LLM (Análise Contextual, Feedback Educativo)
categorizam livremente — problemas detectados por LLM não cabem em um enum
fixo. Já o Agente de Triagem, por ser determinístico (AST/regex), usa apenas
um conjunto fechado de categorias, declarado como CategoriaTriagem em types.ts:

type CategoriaTriagem =
  | "secret-exposto"
  | "eval-perigoso"
  | "sql-injection"
  | "innerhtml-nao-sanitizado"
  | "tls-desabilitado";

O módulo triagem/ usa CategoriaTriagem internamente para tipar suas funções
(garantindo que só produza essas 5 categorias conhecidas). Ao construir o
objeto Achado final, o valor é atribuído normalmente a categoria: string,
pois CategoriaTriagem é um subconjunto válido de string.

## Status atual

Escopo e arquitetura fechados. Repositório e CI configurados. Implementação
dos agentes começando agora — ver tarefa atual antes de cada sessão.