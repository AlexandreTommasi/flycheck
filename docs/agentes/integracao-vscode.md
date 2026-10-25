# Integração com o VSCode — Comando scanWorkspace

**Implementação original:** Antonio Augusto D'Assumpção (branch `Integracao_VScode`, mergeada em `main`)
**Conexão do Feedback Educativo:** branch `feature/agente-feedback-educativo`
**Arquivo:** `packages/extension/src/commands/scanWorkspace.ts`
**Comando registrado:** `flycheck.scanWorkspace`
**Título na paleta:** `FlyCheck: Analisar Workspace`

---

## Responsabilidade

Liga o pipeline completo do `@flycheck/core` ao editor VSCode. Quando
disparado, executa os três agentes em sequência e exibe o resultado formatado
no painel de saída "FlyCheck".

---

## Como o comando é disparado

Via **Command Palette** do VSCode:

1. Abra o projeto no VSCode
2. `Ctrl+Shift+P` (Windows/Linux) ou `Cmd+Shift+P` (macOS)
3. Digite `FlyCheck: Analisar Workspace` e pressione Enter

---

## Fluxo completo (implementação atual)

```
1. Obtém rootPath da primeira pasta do workspace aberto
2. Limpa e abre o Output Channel "FlyCheck"
3. scanWorkspace(rootPath)
       ↓ Finding[] (origin: "triage")
4. analyzeProject(rootPath, triageFindings, provider)
       ↓ Finding[] (origin: "analysis")
5. allFindings = [...triageFindings, ...analysisFindings]
6. buildCodeMap(allFindings)   ← lê cada arquivo distinto com fs.readFileSync
7. generateFeedback(allFindings, codeMap, provider)
       ↓ EducationalFeedback[] (1 por achado, em paralelo)
8. Imprime achado + feedback no Output Channel "FlyCheck"
9. Exibe notificação com contagem de achados
```

Para cada achado, a saída no Output Channel inclui:
- Severidade, arquivo, linha e categoria
- Descrição técnica (campo `technicalDescription` do Finding)
- Os 5 campos do feedback educativo: o que está errado, por que importa,
  consequência real, pergunta socrática e sugestão de correção

---

## Como a chave de API é obtida

A chave fica guardada na [`SecretStorage` do VSCode](https://code.visualstudio.com/api/references/vscode-api#SecretStorage),
que usa o cofre de credenciais do sistema operacional (no Windows, DPAPI) —
nunca em arquivo do projeto nem em `settings.json`, que sincronizaria a chave
pelo Settings Sync e poderia acabar num commit.

### Comandos

| Comando | Título na paleta | O que faz |
| ------- | ---------------- | --------- |
| `flycheck.configureApiKey` | FlyCheck: Configurar chave | Pede a chave num `showInputBox` com `password: true` (mascara os caracteres) e `ignoreFocusOut: true` (não perde o valor colado se a janela perder foco). Salva na `SecretStorage`. |
| `flycheck.clearApiKey` | FlyCheck: Remover chave | Remove a chave salva, com confirmação modal. |

Além da paleta, a view da sidebar oferece **Configurar chave** quando nenhuma
está salva, e **Trocar chave de API** quando já existe — controlado pela context
key `flycheck.hasApiKey`, mantida em sincronia por `refreshHasApiKeyContext()`
e por um listener de `context.secrets.onDidChange`.

### Como a chave chega no `core`

`packages/core` não pode importar `vscode`, então ele não lê a `SecretStorage`.
A injeção é por construtor:

```typescript
const apiKey = await getApiKey(context.secrets);   // extensão
const provider = new AnthropicProvider({ apiKey }); // core
```

`AnthropicProvider` resolve a chave em `resolveApiKey()`, na hora da chamada,
nesta ordem:

1. `options.apiKey` passado no construtor — caminho da extensão
2. `process.env.ANTHROPIC_API_KEY` — caminho dos scripts de CLI (`npm run check`)

Se nenhuma das duas existir, lança `MissingApiKeyError`, que carrega o nome do
provedor e da variável de ambiente. É uma classe dedicada justamente para a
extensão poder oferecer "Configurar agora" sem comparar texto de mensagem.

`getProvider(name, { apiKey })` repassa a opção, e os três providers aceitam
`ProviderOptions` para os call sites ficarem uniformes — `OpenAIProvider` e
`GoogleProvider` recebem e ignoram, até terem implementação.

### Duas fontes de chave, de propósito

| Quem roda | Fonte da chave |
| --------- | -------------- |
| Extensão (comando na paleta / sidebar) | `SecretStorage` |
| CLI (`npm run check`, `test-feedback-real`) | `.env` de `packages/core` |

`getApiKey()` **não** olha `process.env` de propósito: a extensão precisa
distinguir "o usuário configurou uma chave aqui" de "existe algo no ambiente",
porque é isso que decide se o aviso de "Configurar agora" aparece.

### Fluxos de erro

- **Sem chave configurada:** antes de qualquer chamada à API, o comando mostra
  um aviso modal com o botão "Configurar agora", que abre o prompt e segue a
  análise se a chave for salva. Se o usuário recusar, a análise é abortada em
  silêncio — sem erro técnico na tela.
- **Chave recusada pela API (401/403):** em vez da mensagem crua do SDK, mostra
  "a API recusou sua chave" com o botão "Reconfigurar chave".

O `maskSecrets` da camada de log já cobre o resto: se a chave aparecer em
alguma mensagem de erro, ela é mascarada antes de ir para `errors.jsonl`.

### Provedor ativo

A BYOK prevê três provedores, mas OpenAI e Google ainda lançam `TODO`. Oferecer
um seletor levaria o usuário a um erro, então `ACTIVE_PROVIDER` está fixo em
`anthropic`. As chaves já são salvas com namespace por provedor
(`flycheck.apiKey.<provider>`), então acrescentar o `showQuickPick` depois não
exige migrar nada do que já estiver guardado.

---

## Como testar manualmente

1. Abra a **raiz do monorepo** no VSCode (não a pasta `packages/extension`
   sozinha — o `launch.json` usa `${workspaceFolder}` que precisa apontar
   para a raiz do projeto).

2. Pressione **F5** — o VSCode compilará a extensão (`npm run build`) e
   abrirá uma **janela de desenvolvimento** ("Extension Development Host")
   com a extensão FlyCheck ativa.

3. Na janela de desenvolvimento, abra um projeto JavaScript/TypeScript
   qualquer (ou use um dos fixtures em `packages/core/test-scenarios/`).

4. Execute `FlyCheck: Configurar chave` na Command Palette e cole sua chave.
   Não é preciso `.env` nem reiniciar o VSCode — a chave vai para o cofre do
   sistema e vale para as próximas sessões. Se você pular este passo, o próprio
   comando de análise vai oferecer configurar.

5. Abra a Command Palette e execute `FlyCheck: Analisar código`.

6. O painel **Output → FlyCheck** aparecerá com o log de execução e, para
   cada achado, a descrição técnica e o feedback educativo completo.

---

## Rodando o pipeline pelo terminal (npm run check)

Para rodar o pipeline completo sem abrir o VSCode, use o comando oficial:

```powershell
cd packages/core
npm run check
```

Isso pergunta interativamente qual pasta você quer analisar (aperte Enter para
usar a pasta atual). Ou, se preferir pular a pergunta, passe a pasta direto:

```powershell
npm run check -- "caminho/da/pasta"
```

Exemplo contra os fixtures do próprio projeto:

```powershell
npm run check -- "test-scenarios"
```

Requer a variável `ANTHROPIC_API_KEY` configurada (no `.env` de `packages/core`
ou exportada no terminal). Processa **todos** os achados encontrados, sem
limite de quantidade — é o comportamento de produção, equivalente ao que roda
dentro do VSCode.

> **Diferença do `test-feedback-real`:** o `check` é o comando de uso real,
> pensado para qualquer projeto. O `test-feedback-real` é um script de
> desenvolvimento: sem `--path`, roda só contra fixtures fixas e limita a 2
> achados para validação rápida.

---

## Sprint 3 — Indicadores visuais (branch `feature/indicadores-visuais`)

### Store centralizado

`findingsStore` (`src/store/findingsStore.ts`) é o hub de dados da UI. O
comando `flycheck.scanWorkspace` chama `findingsStore.setResults(findings,
feedbacks, rootPath)` assim que o pipeline termina. Todos os componentes
visuais ouvem `onDidChange` e reagem automaticamente.

### Mosca nos blocos (flyDecorator)

`FlyDecorator` aplica três tipos de decoração (critical / important /
suggestion) nos blocos com achados de cada editor visível:
- ícone de mosca no gutter (`media/fly.svg`)
- fundo colorido na linha inteira (ThemeColor por severidade)
- borda à esquerda de 2 px
- indicador na overview ruler (direita)
- `hoverMessage` com `flySpeech` do feedback, ou `categoria (severidade)` se não houver feedback

Reage ao store, ao editor ativo e aos editores visíveis.

### Badge na árvore de arquivos (flyFileDecoration)

`FlyFileDecorationProvider` registra `vscode.FileDecorationProvider`:
- badge = contagem de achados (máx. `"9+"`)
- cor = severidade máxima do arquivo
- tooltip = "FlyCheck: N achado(s)"
- `propagate: true` pede ao VSCode que propague o badge para pastas pai

### Limpeza automática ao editar

`onDidChangeTextDocument` detecta mudanças de texto (ignora salvar sem diff)
e chama `findingsStore.clearFile(uri)`. Mosca e badge somem imediatamente.
Uma mensagem discreta na status bar avisa uma vez por sessão para reanalisa.

### Comando de debug (sem custo de API)

`flycheck.debug.loadSample` (`FlyCheck: Mostrar achados de exemplo [dev]`)
carrega achados fictícios no store sem chamar nenhuma API. Útil para
testar a mosca e os badges no F5 sem depender do pipeline completo.

---

## Estado atual da extensão

| Componente                    | Arquivo                                         | Estado |
| ----------------------------- | ----------------------------------------------- | ------ |
| Decorações (mosca no código)  | `src/decorations/flyDecorator.ts`               | ✅ implementado |
| CodeLens (clique na mosca)    | `src/decorations/flyCodeLens.ts`                | ✅ implementado |
| Badge na árvore de arquivos   | `src/decorations/flyFileDecoration.ts`          | ✅ implementado |
| Store centralizado            | `src/store/findingsStore.ts`                    | ✅ implementado |
| Sidebar / TreeView            | `src/sidebar/findingsTreeProvider.ts`           | ✅ implementado |
| Webview (explicação didática) | `src/webview/feedbackPanel.ts`                  | ✅ implementado |
| Painel de diagnósticos        | `src/diagnostics/findingsDiagnostics.ts`        | 🚧 scaffold (sprint futura) |
