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

## Como a chave de API é obtida hoje

O `AnthropicProvider` lê `ANTHROPIC_API_KEY` diretamente de `process.env` no
momento da chamada. Para que o comando funcione, a chave precisa estar
disponível no ambiente em que o VSCode é iniciado.

Em desenvolvimento (F5), isso é resolvido pelo `envFile` no `launch.json`:

```json
"envFile": "${workspaceFolder}/packages/extension/.env"
```

Copie `.env.example` para `packages/extension/.env` e preencha `ANTHROPIC_API_KEY`
antes de rodar a extensão em modo de desenvolvimento.

**Dívida técnica registrada:** a leitura direta de `process.env` é provisória.
A abordagem correta para uma extensão VSCode publicada é usar a
[`SecretStorage` API do VSCode](https://code.visualstudio.com/api/references/vscode-api#SecretStorage),
que armazena chaves de forma segura no keychain do sistema operacional. Essa
migração está registrada como tarefa no backlog de BYOK
(ver `docs/flycheck-spec.md`, seção BYOK).

---

## Como testar manualmente

1. Crie o arquivo de ambiente:
   ```bash
   cp packages/extension/.env.example packages/extension/.env
   # edite packages/extension/.env e preencha ANTHROPIC_API_KEY
   ```

2. Abra a **raiz do monorepo** no VSCode (não a pasta `packages/extension`
   sozinha — o `launch.json` usa `${workspaceFolder}` que precisa apontar
   para a raiz do projeto).

3. Pressione **F5** — o VSCode compilará a extensão (`npm run build`) e
   abrirá uma **janela de desenvolvimento** ("Extension Development Host")
   com a extensão FlyCheck ativa.

4. Na janela de desenvolvimento, abra um projeto JavaScript/TypeScript
   qualquer (ou use um dos fixtures em `packages/core/test-scenarios/`).

5. Na janela de desenvolvimento, abra a Command Palette e execute:
   `FlyCheck: Analisar Workspace`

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

## Estado atual da extensão (scaffold)

O restante da interface visual está scaffolded mas ainda sem lógica conectada:

| Componente                    | Arquivo                                         | Estado |
| ----------------------------- | ----------------------------------------------- | ------ |
| Decorações (a mosca no código)| `src/decorations/flyDecorator.ts`               | 🚧 scaffold |
| Painel de diagnósticos        | `src/diagnostics/findingsDiagnostics.ts`        | 🚧 scaffold |
| Sidebar / TreeView            | `src/sidebar/findingsTreeProvider.ts`           | 🚧 scaffold |
| Webview (explicação didática) | `src/webview/feedbackPanel.ts`                  | 🚧 scaffold |
