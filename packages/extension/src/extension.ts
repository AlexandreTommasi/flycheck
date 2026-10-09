import * as vscode from "vscode";
import { registerScanWorkspaceCommand } from "./commands/scanWorkspace";
import { registerDebugLoadSampleCommand } from "./commands/debugLoadSample";
import { FlyDecorator } from "./decorations/flyDecorator";
import { FlyFileDecorationProvider } from "./decorations/flyFileDecoration";
import { FindingsDiagnostics } from "./diagnostics/findingsDiagnostics";
import { FindingsTreeProvider } from "./sidebar/findingsTreeProvider";
import { findingsStore } from "./store/findingsStore";

export function activate(context: vscode.ExtensionContext): void {
  // 1. Inicializa o provedor da barra lateral (sidebar)
  const findingsTreeProvider = new FindingsTreeProvider();
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider("flycheck.findingsView", findingsTreeProvider)
  );

  // 2. Inicializa o gerenciador de diagnósticos (Problems panel)
  const diagnostics = new FindingsDiagnostics();
  context.subscriptions.push({
    dispose: () => diagnostics.dispose(),
  });

  // 3. Inicializa o gerenciador de decorações no editor (mosca no bloco)
  const decorator = new FlyDecorator(context.extensionUri);
  context.subscriptions.push({
    dispose: () => decorator.dispose(),
  });

  // 4. Registra o provedor de badges nos arquivos da árvore de pastas
  const fileDecoProv = new FlyFileDecorationProvider();
  context.subscriptions.push(vscode.window.registerFileDecorationProvider(fileDecoProv));

  // 5. Limpa achados obsoletos quando o usuário edita um arquivo
  //    (os números de linha ficam desatualizados com qualquer modificação)
  let staleWarningShown = false;
  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.contentChanges.length === 0) return;
      findingsStore.clearFile(event.document.uri);
      if (!staleWarningShown) {
        staleWarningShown = true;
        vscode.window.setStatusBarMessage(
          "$(warning) FlyCheck: arquivo alterado, rode a análise novamente",
          5000
        );
      }
    })
  );

  // 6. Registra os comandos do FlyCheck
  context.subscriptions.push(registerScanWorkspaceCommand(context));
  context.subscriptions.push(registerDebugLoadSampleCommand());
}

export function deactivate(): void {}
