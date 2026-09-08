import * as vscode from "vscode";

/**
 * Registra o comando de varredura do workspace no VSCode.
 * A lógica de integração com o pipeline de agentes (@flycheck/core) será conectada aqui.
 */
export function registerScanWorkspaceCommand(_context: vscode.ExtensionContext): vscode.Disposable {
  return vscode.commands.registerCommand("flycheck.scanWorkspace", async () => {
    vscode.window.showInformationMessage(
      "FlyCheck: Comando de análise disparado (scaffold inicial)."
    );
  });
}
