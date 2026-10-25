# FlyCheck — Especificação do Projeto

> Documento de contexto para desenvolvimento assistido (Claude Code). Reúne tudo que foi decidido em brainstorm antes de começar a implementação. Nada aqui é imutável — sirva de ponto de partida e ajuste durante o desenvolvimento.

## 1. Visão Geral

**Nome:** FlyCheck (sujeito a confirmação do grupo)

**O que é:** extensão VSCode que analisa código JavaScript/TypeScript gerado com apoio de IA e devolve feedback **educativo** — não é uma ferramenta de auditoria para empresas, é um "buddy" que ensina conceitos de segurança e qualidade pra quem ainda não domina isso.

**Personagem:** uma mosca. A metáfora é literal — ela "pousa" onde tem sujeira (bug/problema) no código. Isso guia toda a linguagem visual do produto (ícones, badges, mensagens).

**Problema que resolve:** pessoas sem formação técnica (estudantes iniciantes, criadores solo de MVPs via "vibe coding") usam IA pra gerar código completo sem entender riscos de segurança, arquitetura ou manutenibilidade. O produto não é só corretivo — o objetivo central é que a pessoa **aprenda** com o feedback, não só corrija o erro apontado.

**Escopo de linguagem no MVP:** apenas JavaScript/TypeScript.

**Contexto acadêmico:** este projeto é o produto de um TCC de Engenharia de Software, com foco de pesquisa no **efeito educacional** do feedback (não em métricas de detecção de vulnerabilidade em si, que é meio, não fim).

---

## 2. Fluxo de Uso — Ponta a Ponta

### 2.1 Ponto de entrada
- Extensão adiciona um ícone próprio na **Activity Bar** (a barra lateral esquerda do VSCode, junto com Explorer/Search/Git), abrindo uma **view própria** (sidebar panel).
- Dentro dessa view: a mosca aparece "pousada" em cima de um botão (algo como "Check" ou "Analisar").

### 2.2 Disparo da análise
- Usuário clica no botão (ou roda um comando equivalente).
- A mosca "decola" do botão e entra em uma animação de busca dentro do próprio painel (sprite simples se movendo/circulando, com texto tipo "procurando problemas..."). Essa animação é 100% controlada via HTML/CSS/JS dentro da webview — não tem restrição da API nativa do VSCode aqui.
- Por trás da animação, a análise real roda (ver seção 3 — pipeline de agentes).

### 2.3 Conclusão da análise
- Quando a análise termina, o painel da sidebar **se fecha automaticamente** (efeito narrativo de "ela saiu voando pra trabalhar e já volta com o resultado").
- No **Explorer nativo** (árvore de arquivos padrão do VSCode), cada arquivo que teve algum problema encontrado ganha um **badge visual** (ex: 💩) via `FileDecorationProvider`. Isso é nativo do VSCode — mesma API que o Git usa pra mostrar letrinhas de status (M, U, A) do lado dos arquivos modificados.
- Observação técnica: o Explorer nativo tem limitações (não dá pra ter um sprite se movendo item por item ali, só badge + cor + tooltip). Se quiser dar sensação de "passeio" também nessa fase, dá pra simular trocando o badge de arquivo em arquivo em sequência rápida antes de fixar o resultado final — efeito visual, não é essencial pro MVP.

### 2.4 Abrindo um arquivo com problema
- Usuário clica em um arquivo marcado com o badge.
- A extensão já sabe (a análise já rodou) quais **blocos** de código têm problema — não linhas isoladas, porque o problema raramente é uma linha só (ex: uma função inteira sem validação).
- A mosca aparece diretamente nesses blocos, via `gutterIconPath` (decoration na margem esquerda) cobrindo o range do bloco.

### 2.5 Interação com o achado
- Ao clicar/hover na mosca pousada (via `CodeLens` acima do bloco, tipo "🪰 FlyCheck pousou aqui — clique pra ver"), abre um **painel lateral (webview)** com o "balão de fala":
  - O que está errado, em linguagem simples
  - Por que isso importa (exemplo de consequência real, não só teoria)
  - Pergunta socrática antes de revelar a correção (estimula a pessoa a pensar antes de só copiar a resposta)
  - (V2) Botão pra aplicar a correção sugerida, com aprovação explícita do usuário

---

## 3. Arquitetura de Agentes (pipeline)

Não é necessário um framework de orquestração pesado no MVP — um encadeamento de funções TypeScript, cada uma representando um agente com responsabilidade única, já é suficiente e mais fácil de testar isoladamente (bom ponto de rigor técnico pra banca). Se o grupo preferir formalizar como grafo de estados mais adiante (ex: pra viabilizar o ciclo de revalidação do V2), **LangGraph** é a opção mais atual pra isso; **CrewAI** é alternativa mais simples de prototipar por "papéis", mas esconde mais detalhes do fluxo.

1. **Agente de Triagem** — recebe o código-fonte, roda checagens determinísticas (regex/AST) por segredos expostos e padrões inseguros óbvios. Rápido, não depende de LLM.
2. **Agente de Análise Contextual** — um LLM recebe o código + contexto da triagem, identifica problemas mais sutis (lógica perigosa, falta de validação, edge cases). Retorna achados estruturados em JSON: `{ arquivo, linhaInicio, linhaFim, severidade, categoria, descricaoTecnica }`.
3. **Agente de Feedback Educativo** — converte cada achado técnico em explicação didática (o "balão de fala" da mosca): o quê, por quê, exemplo de consequência, pergunta socrática.
4. **Agente de Correção** *(V2)* — recebe aprovação do usuário e aplica a correção sugerida diretamente no código.

Uso de AST (`@babel/parser` ou TypeScript Compiler API) é recomendado pra identificar corretamente os limites de um bloco/função a partir de uma linha apontada pelo LLM, em vez de confiar só em número de linha solto.

---

## 4. Seleção de Provedor de IA (BYOK)

Pra não gerar custo de operação pros desenvolvedores em produção, o usuário final configura sua própria chave de API de um entre três provedores: **OpenAI (ChatGPT)**, **Anthropic (Claude)** ou **Google (Gemini)**.

- Chave armazenada localmente via `SecretStorage` do VSCode (criptografada, não fica em texto puro).
- O pacote "core" expõe uma interface única (ex: `analisarCodigo()`) com um adaptador por trás pra cada provedor, garantindo retorno estruturado em JSON independente de qual API foi chamada.
- **Implicação pra pesquisa:** durante a coleta de dados de validação com participantes, fixar um único provedor/modelo (chave dos próprios pesquisadores) pra todos, evitando que a variação de modelo interfira na comparação pré/pós-teste.
- **Prioridade de implementação:** interface pronta pra 3 provedores, mas testar em profundidade só 1 primeiro; plugar os demais se sobrar tempo.

---

## 5. Estrutura do Projeto (sugestão)

```
flycheck/
├── packages/
│   ├── core/                 # "cérebro" — pacote npm isolado e testável
│   │   ├── triagem/          # checagens determinísticas (regex/AST)
│   │   ├── providers/        # adaptadores OpenAI / Claude / Gemini
│   │   ├── analise/          # agente de análise contextual (LLM)
│   │   └── feedback/         # agente de feedback educativo (LLM)
│   └── extension/            # extensão VSCode
│       ├── src/
│       │   ├── sidebarView.ts     # painel com botão + animação da mosca
│       │   ├── fileDecorations.ts # badge nos arquivos (Explorer)
│       │   ├── blockDecorations.ts# mosca pousando em blocos de código
│       │   ├── codeLens.ts        # "🪰 FlyCheck pousou aqui"
│       │   └── balloonWebview.ts  # painel de explicação didática
│       └── package.json
```

Monorepo com npm/pnpm workspaces: `core` não depende de nada do VSCode (testável fora do editor), `extension` importa `core`.

---

## 6. Hospedagem

- Com BYOK, a extensão roda 100% local — chama a API do provedor direto da máquina do usuário. **Não precisa de hospedagem em uso real.**
- Um backend hospedado (Render, Fly.io ou Railway, todos com free tier suficiente pro volume de um TCC) só entraria em cena como alternativa **opcional** para os testes de validação com participantes, caso o grupo prefira fornecer uma chave compartilhada em vez de pedir que cada participante configure a própria.

---

## 7. Escopo V1 (o que entra no MVP do TCC)

- [ ] Sidebar view com botão de análise + animação simples da mosca "procurando"
- [ ] Pipeline de 3 agentes (Triagem → Análise Contextual → Feedback Educativo)
- [x] Seleção de provedor de IA (BYOK) com pelo menos 1 provedor funcional de ponta a ponta (os outros 2 podem vir depois) — Anthropic funcional; chave guardada na `SecretStorage` via `FlyCheck: Configurar chave`. Falta o seletor de provedor, que só faz sentido quando OpenAI/Google saírem de placeholder.
- [ ] Badge nos arquivos com problema no Explorer nativo
- [ ] Mosca pousando em blocos de código (não linhas soltas) ao abrir arquivo já analisado
- [ ] CodeLens + webview com balão de explicação didática
- [ ] Fechamento automático do painel da sidebar ao concluir análise

## 8. Escopo V2 (trabalhos futuros / se sobrar tempo)

- [ ] Agente de Correção com aplicação automática (aprovada pelo usuário)
- [ ] Varredura automática de repositório inteiro em background (sem exigir clique)
- [ ] Memória de sessão (mosca reconhece progresso, celebra correções)
- [ ] Suporte a outras linguagens além de JS/TS
- [ ] Efeito de "passeio" simulado no Explorer nativo (troca sequencial de badge durante a análise)

---

## 9. Em aberto (decidir antes ou durante o desenvolvimento)

- Nome final do projeto/personagem (grupo ainda vai bater o martelo — "FlyCheck" é o favorito atual)
- Desenho definitivo da validação de aprendizado com usuários (formato, número de participantes, instrumento pré/pós-teste)
- Se o pipeline vai usar LangGraph formalmente ou seguir como funções encadeadas simples
