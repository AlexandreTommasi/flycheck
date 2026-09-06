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

packages/core/src/triagem/
├── arquivos.ts — encontra todos os .js/.ts/.jsx/.tsx do workspace (ignora node_modules, dist, out)
├── secrets.ts — roda o secretlint em cada arquivo
├── padroesPerigosos.ts — analisa a AST de cada arquivo, procurando os 4 padrões perigosos
└── index.ts — scanWorkspace(rootPath): orquestra tudo e devolve a lista de achados


---

## 3. Contrato de dados (o que ele devolve)

`scanWorkspace(rootPath: string): Promise<Achado[]>`

Cada achado segue o tipo `Achado`, definido em `packages/core/src/types.ts`:

```typescript
interface Achado {
  id: string;                    // hash único (arquivo + linha + categoria)
  arquivo: string;
  linhaInicio: number;
  linhaFim: number;               // cobre o bloco/statement inteiro, não só a linha do token
  severidade: "critico" | "importante" | "sugestao";
  categoria: string;               // sempre um valor de CategoriaTriagem quando origem = "triagem"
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

## 4. Como testar

### 4.1 Testes automatizados (Vitest)

```powershell
npm run test --workspace=@flycheck/core
```

20 testes cobrindo: caso positivo e negativo de cada um dos 4 padrões perigosos, detecção de secrets dos 3 provedores do BYOK (OpenAI, Anthropic, Google) + Slack (via preset padrão), e o comportamento do `scanWorkspace` (ignora `node_modules`, gera `id` e `origem` corretamente, retorna lista vazia quando não há problema).

Esses testes rodam automaticamente no CI a cada Pull Request — se algum quebrar, o merge fica bloqueado.

### 4.2 Validação manual (cenários realistas)

Além dos testes automatizados, existe um script que roda o agente contra 14 arquivos de exemplo (código real, não mockado) e mostra visualmente se o agente acertou:

```powershell
cd packages/core
npm run validar-triagem
```

Isso imprime uma tabela mostrando cada cenário, se era esperado positivo (deveria gerar achado) ou negativo (não deveria), e destaca em vermelho qualquer divergência (falso positivo ou falso negativo).

Os cenários ficam em `packages/core/cenarios-manuais/` — arquivos nomeados `categoria.positivo.js` / `categoria.negativo.js`. Pra testar um caso novo que você suspeita que o agente erraria, é só adicionar um arquivo novo nessa pasta seguindo essa convenção de nome e rodar o script de novo.

**Resultado atual:** 8/8 cenários positivos detectados corretamente, 6/6 cenários negativos sem falso positivo.

### 4.3 Limitação conhecida

A detecção de chave da Google/Gemini usa uma regra **customizada** (regex `AIzaSy[A-Za-z0-9_-]{33}`), não uma regra oficial mantida por um projeto — porque o ecossistema `secretlint` não tem regra dedicada pra esse formato ainda (diferente de OpenAI e Anthropic, que têm pacotes oficiais). Isso é uma limitação real, documentável no artigo (seção de Discussão/Limitações), não um bug do FlyCheck.

---

## 5. Como isso se integra ao resto do pipeline

### 5.1 Fluxo completo (visão geral)

Comando disparado na extensão
↓
scanWorkspace(rootPath) ← você está aqui (Agente de Triagem)
↓
Achado[] (só achados determinísticos, origem: "triagem")
↓
Agente de Análise Contextual (recebe o código + os achados da Triagem como contexto)
↓
Achado[] (achados adicionais, origem: "analise", mais os da Triagem)
↓
Agente de Feedback Educativo (transforma cada achado técnico em explicação didática)
↓
Extensão VSCode (badge no Explorer, mosca no bloco, balão de explicação)


### 5.2 Quem chama a Triagem

A extensão VSCode (`packages/extension`) vai chamar `scanWorkspace` assim:

```typescript
import { scanWorkspace } from "@flycheck/core";

const rootPath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
if (rootPath) {
  const achadosTriagem = await scanWorkspace(rootPath);
  // achadosTriagem alimenta o próximo agente (Análise Contextual)
}
```

Importante: a extensão só precisa saber o **caminho do workspace**. Ela não sabe nada de como a Triagem funciona por dentro — é isso que garante a fronteira de arquitetura (core não depende de vscode, extension não reimplementa lógica de análise).

### 5.3 Por que a Análise Contextual precisa do resultado da Triagem

Quando o próximo agente (Análise Contextual, que usa LLM) for implementado, ele vai receber o código-fonte **junto com** a lista de achados que a Triagem já encontrou. Isso evita que o LLM "redescubra" um problema que já é certeza (economiza tokens e reduz achados duplicados/inconsistentes entre os dois agentes).

### 5.4 O que ainda falta pra essa integração funcionar de ponta a ponta

- Agente de Análise Contextual (ainda não implementado)
- Agente de Feedback Educativo (ainda não implementado)
- Comando na extensão que dispara o pipeline (ainda não implementado — é a próxima sprint, junto com Antonio/Davi revezando pro dev geral)

---

## 6. Débito técnico conhecido (não bloqueante)

- `eslint-config-prettier` e `eslint-plugin-import` instalados mas não usados ainda
- `lint-staged` usa padrão `*.ts` em vez de `**/*.ts` (funciona na prática, mas o padrão é ambíguo de ler)
- 5 vulnerabilidades reportadas pelo `npm audit`, todas em dependências de desenvolvimento (eslint/vitest), sem impacto no produto final
