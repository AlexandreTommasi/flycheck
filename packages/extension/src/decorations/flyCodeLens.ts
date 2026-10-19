import * as vscode from "vscode";
import { findingsStore } from "../store/findingsStore";

/**
 * Provides a CodeLens above the first line of each finding block.
 * Allows the developer to open the educational feedback panel with one click directly from the code editor.
 */
export class FlyCodeLensProvider implements vscode.CodeLensProvider, vscode.Disposable {
  private _onDidChangeCodeLenses = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this._onDidChangeCodeLenses.event;
  private disposables: vscode.Disposable[] = [];

  constructor() {
    this.disposables.push(
      findingsStore.onDidChange(() => {
        this._onDidChangeCodeLenses.fire();
      })
    );
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    const entry = findingsStore.getForFile(document.uri);
    if (!entry || entry.findings.length === 0) {
      return [];
    }

    const lenses: vscode.CodeLens[] = [];
    const lineCount = document.lineCount;

    for (const finding of entry.findings) {
      const line = Math.max(0, Math.min(finding.startLine - 1, lineCount - 1));
      const range = new vscode.Range(line, 0, line, 0);
      const feedback = entry.feedbacks.get(finding.id);

      lenses.push(
        new vscode.CodeLens(range, {
          title: "🪰 FlyCheck: ver explicação da mosca",
          command: "flycheck.showFeedback",
          arguments: [finding, feedback, document.uri],
        })
      );
    }

    return lenses;
  }

  dispose(): void {
    while (this.disposables.length) {
      const d = this.disposables.pop();
      if (d) {
        d.dispose();
      }
    }
  }
}
