import * as vscode from "vscode";
import { registerScanWorkspaceCommand } from "./commands/scanWorkspace";
import { registerClearFindingsCommand } from "./commands/clearFindings";
import { registerDebugLoadSampleCommand } from "./commands/debugLoadSample";
import { registerShowFeedbackCommand } from "./commands/showFeedback";
import {
  refreshHasApiKeyContext,
  registerClearApiKeyCommand,
  registerConfigureApiKeyCommand,
} from "./commands/configureApiKey";
import { FlyDecorator } from "./decorations/flyDecorator";
import { FlyFileDecorationProvider } from "./decorations/flyFileDecoration";
import { FlyCodeLensProvider } from "./decorations/flyCodeLens";
import { FindingsDiagnostics } from "./diagnostics/findingsDiagnostics";
import { FindingsTreeProvider } from "./sidebar/findingsTreeProvider";
import { findingsStore } from "./store/findingsStore";

// HOW TO ADD A NEW SIDEBAR BUTTON
// 1. Create src/commands/myCommand.ts with registerMyCommand() → vscode.Disposable
// 2. Add the command to contributes.commands in package.json (title + icon optional)
// 3. Add a viewsWelcome block in package.json with the desired when condition
// 4. Call registerMyCommand() in activate() and push to context.subscriptions
// 5. Update docs/arquitetura-tecnica.md and README

export function activate(context: vscode.ExtensionContext): void {
  // Context keys drive visibility of menu items and welcome-view buttons (package.json).
  void vscode.commands.executeCommand(
    "setContext",
    "flycheck.devMode",
    context.extensionMode === vscode.ExtensionMode.Development
  );
  void vscode.commands.executeCommand("setContext", "flycheck.emptyState", true);
  void vscode.commands.executeCommand("setContext", "flycheck.scanning", false);

  // Keep flycheck.emptyState in sync with the store so viewsWelcome hides after analysis.
  context.subscriptions.push(
    findingsStore.onDidChange((_uris) => {
      void vscode.commands.executeCommand(
        "setContext",
        "flycheck.emptyState",
        findingsStore.getAllFiles().length === 0
      );
    })
  );

  // 1. Sidebar tree view
  const findingsTreeProvider = new FindingsTreeProvider();
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider("flycheck.findingsView", findingsTreeProvider),
    findingsTreeProvider
  );

  // 2. Problems panel / file badges
  const diagnostics = new FindingsDiagnostics();
  context.subscriptions.push({ dispose: () => diagnostics.dispose() });

  // 3. Editor decorations (fly block markers)
  const decorator = new FlyDecorator(context.extensionUri);
  context.subscriptions.push({
    dispose: () => decorator.dispose(),
  });

  // 4. File badges in Explorer (FileDecorationProvider)
  const fileDecoProv = new FlyFileDecorationProvider();
  context.subscriptions.push(vscode.window.registerFileDecorationProvider(fileDecoProv));

  // 5. CodeLens (clickable fly above problem blocks)
  const codeLensProvider = new FlyCodeLensProvider();
  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider({ scheme: "file" }, codeLensProvider),
    codeLensProvider
  );

  // 6. Clear stale findings when the user edits a file
  //    (line numbers become outdated on any modification)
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

  // 7. Commands
  context.subscriptions.push(registerScanWorkspaceCommand(context));
  context.subscriptions.push(registerClearFindingsCommand());
  context.subscriptions.push(registerDebugLoadSampleCommand());
  context.subscriptions.push(registerShowFeedbackCommand(context));
  context.subscriptions.push(registerConfigureApiKeyCommand(context));
  context.subscriptions.push(registerClearApiKeyCommand(context));

  // 8. Reflect whether a key is configured, so the sidebar welcome view can
  //    offer "Configurar chave" instead of an analyse button that would fail.
  void refreshHasApiKeyContext(context.secrets);
  context.subscriptions.push(
    context.secrets.onDidChange((event) => {
      if (event.key.startsWith("flycheck.apiKey.")) {
        void refreshHasApiKeyContext(context.secrets);
      }
    })
  );
}

export function deactivate(): void {}
