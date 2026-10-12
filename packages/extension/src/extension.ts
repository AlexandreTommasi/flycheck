import * as vscode from "vscode";
import { registerScanWorkspaceCommand } from "./commands/scanWorkspace";
import { registerClearFindingsCommand } from "./commands/clearFindings";
import { registerDebugLoadSampleCommand } from "./commands/debugLoadSample";
import { FlyDecorator } from "./decorations/flyDecorator";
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
  void vscode.commands.executeCommand("setContext", "flycheck.devMode", true);
  void vscode.commands.executeCommand("setContext", "flycheck.emptyState", true);
  void vscode.commands.executeCommand("setContext", "flycheck.scanning", false);

  // Keep flycheck.emptyState in sync with the store so viewsWelcome hides after analysis.
  context.subscriptions.push(
    findingsStore.onDidChange((findings) => {
      void vscode.commands.executeCommand(
        "setContext",
        "flycheck.emptyState",
        findings.length === 0
      );
    })
  );

  // 1. Sidebar tree view
  const findingsTreeProvider = new FindingsTreeProvider();
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider("flycheck.findingsView", findingsTreeProvider)
  );

  // 2. Problems panel / file badges
  const diagnostics = new FindingsDiagnostics();
  context.subscriptions.push({ dispose: () => diagnostics.dispose() });

  // 3. Editor decorations (fly block markers)
  const decorator = new FlyDecorator();
  context.subscriptions.push({ dispose: () => decorator.dispose() });

  // 4. Commands
  context.subscriptions.push(registerScanWorkspaceCommand(context));
  context.subscriptions.push(registerClearFindingsCommand());

  context.subscriptions.push(registerDebugLoadSampleCommand());
}

export function deactivate(): void {}
