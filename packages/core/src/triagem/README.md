# Agente de Triagem — Documentação Técnica

> Primeira peça do pipeline de agentes do FlyCheck. Este documento explica o que ele faz, como testar, e como ele se conecta com o resto do sistema.

---

## 1. O que é

O Agente de Triagem é a camada **determinística** do pipeline: não usa LLM, não tem custo de API, e roda instantaneamente. Ele existe pra pegar tudo que dá pra detectar com certeza via padrão de código, antes de gastar uma chamada de IA em algo óbvio.

Ele faz duas coisas:
1. **Detecta segredos expostos** (chaves de API, tokens) via `secretlint`
2. **Detecta padrões de código perigosos** (eval, SQL injection, innerHTML não sanitizado, TLS desabilitado) via análise de AST (Babel)

---

## 2. Onde está o código

```
packages/core/src/triagem/
├── arquivos.ts        — descobre arquivos do workspace (ignora node_modules, dist, out, *.test.*, *.spec.*)
├── secrets.ts         — detecta segredos expostos via secretlint
├── padroesPerigosos.ts — detecta padrões perigosos via AST (Babel)
└── index.ts           — scanWorkspace(rootPath): orquestra tudo e devolve a lista de achados
```

---

## 3. Contrato de dados (o que ele devolve)

`scanWorkspace(rootPath: string): Promise<Achado[]>`

Cada achado segue o tipo `Achado`, definido em `packages/core/src/types.ts`:

```typescript
interface Achado {
  id: string;              // sha256(arquivo + linhaInicio + categoria)[0:12]
  arquivo: string;
  linhaInicio: number;
  linhaFim: number;        // cobre o bloco/statement inteiro, não só a linha do token
  severidade: "critico" | "importante" | "sugestao";
  categoria: string;       // sempre um valor de CategoriaTriagem quando origem = "triagem"
  origem: "triagem" | "analise" | "feedback";
  descricaoTecnica: string;
}
```

**Categorias que a Triagem usa** (`CategoriaTriagem`, também em `types.ts`):
- `secret-exposto` (severidade: crítico)
- `eval-perigoso` (crítico)
- `sql-injection` (crítico)
- `innerhtml-nao-sanitizado` (importante)
- `tls-desabilitado` (importante)

---

## 4. O que o agente ignora

Por design, o agente **não analisa**:
- `node_modules/`, `dist/`, `out/` — dependências e artefatos de build
- `*.test.{js,ts,jsx,tsx}` e `*.spec.*` — arquivos de teste contêm padrões perigosos intencionais (chaves fake em assertions, eval em testes de segurança, etc.) que gerariam falsos positivos

---

## 5. Como testar

### 5.1 Testes automatizados (Vitest)

```powershell
npm run test --workspace=@flycheck/core
```

20 testes cobrindo: caso positivo e negativo de cada um dos 4 padrões perigosos, detecção de secrets dos 3 provedores do BYOK (OpenAI, Anthropic, Google) + Slack (via preset padrão), e o comportamento do `scanWorkspace` (ignora `node_modules`, gera `id` e `origem` corretamente, retorna lista vazia quando não há problema).

Esses testes rodam automaticamente no CI a cada Pull Request — se algum quebrar, o merge fica bloqueado.

### 5.2 Validação manual — cenários de referência

Script que roda o agente contra 14 arquivos de exemplo (código real, não mockado) e mostra visualmente se acertou:

```powershell
cd packages/core
npm run validar-triagem
```

Imprime tabela com ✓/✗ por cenário e destaca falsos positivos/negativos em vermelho. Os cenários ficam em `packages/core/cenarios-manuais/` — nomeados `categoria.positivo.js` / `categoria.negativo.js`. Para testar um caso novo, basta adicionar um arquivo seguindo essa convenção e rodar o script de novo.

**Resultado atual:** 8/8 cenários positivos detectados, 6/6 negativos sem falso positivo.

### 5.3 Validação manual — scan de qualquer projeto

```powershell
cd packages/core
npm run validar-triagem -- --path "C:\caminho\para\qualquer\projeto"
```

Exibe achados reais agrupados por arquivo, com severidade, categoria, descrição e id. Útil para testar o agente contra código real fora dos cenários de referência.

### 5.4 Limitação conhecida

A detecção de chave da Google/Gemini usa uma regra **customizada** (regex `AIzaSy[A-Za-z0-9_-]{33}`), não uma regra oficial mantida pelo ecossistema `secretlint` — diferente de OpenAI e Anthropic, que têm pacotes oficiais (`secretlint-rule-openai` e `secretlint-rule-anthropic`). Isso é uma limitação documentável no artigo (seção de Discussão/Limitações), não um bug do FlyCheck.

---

## 6. Como isso se integra ao resto do pipeline

### 6.1 Fluxo completo (visão geral)

```
Comando disparado na extensão
↓
scanWorkspace(rootPath)  ← você está aqui (Agente de Triagem)
↓
Achado[]  (achados determinísticos, origem: "triagem")
↓
Agente de Análise Contextual  (recebe código + achados da Triagem como contexto)
↓
Achado[]  (achados adicionais, origem: "analise")
↓
Agente de Feedback Educativo  (transforma achado técnico em explicação didática)
↓
Extensão VSCode  (badge no Explorer, mosca no bloco, balão de explicação)
```

### 6.2 Quem chama a Triagem

A extensão VSCode (`packages/extension`) vai chamar `scanWorkspace` assim:

```typescript
import { scanWorkspace } from "@flycheck/core";

const rootPath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
if (rootPath) {
  const achadosTriagem = await scanWorkspace(rootPath);
  // achadosTriagem alimenta o próximo agente (Análise Contextual)
}
```

A extensão só precisa saber o **caminho do workspace**. A fronteira de arquitetura garante que `core` não depende de `vscode` e `extension` não reimplementa lógica de análise.

### 6.3 Por que a Análise Contextual precisa do resultado da Triagem

O próximo agente recebe o código-fonte **junto com** os achados que a Triagem já encontrou. Isso evita que o LLM "redescubra" problemas que já são certeza — economiza tokens e evita achados duplicados entre os dois agentes.

### 6.4 O que ainda falta para a integração funcionar de ponta a ponta

- Agente de Análise Contextual (não implementado)
- Agente de Feedback Educativo (não implementado)
- Comando na extensão que dispara o pipeline (não implementado)

