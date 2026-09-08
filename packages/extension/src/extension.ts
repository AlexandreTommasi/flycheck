import * as vscode from "vscode";
import { registerScanWorkspaceCommand } from "./commands/scanWorkspace";
import { FlyDecorator } from "./decorations/flyDecorator";
import { FindingsDiagnostics } from "./diagnostics/findingsDiagnostics";
import { FindingsTreeProvider } from "./sidebar/findingsTreeProvider";

export function activate(context: vscode.ExtensionContext): void {
  // 1. Inicializa o provedor da barra lateral (sidebar)
  const findingsTreeProvider = new FindingsTreeProvider();
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider("flycheck.findingsView", findingsTreeProvider)
  );

  // 2. Inicializa o gerenciador de diagnósticos (Problems panel / badges)
  const diagnostics = new FindingsDiagnostics();
  context.subscriptions.push({
    dispose: () => diagnostics.dispose(),
  });

  // 3. Inicializa o gerenciador de decorações no editor (mosca no bloco)
  const decorator = new FlyDecorator();
  context.subscriptions.push({
    dispose: () => decorator.dispose(),
  });

  // 4. Registra os comandos do FlyCheck
  context.subscriptions.push(registerScanWorkspaceCommand(context));
}

export function deactivate(): void {}
