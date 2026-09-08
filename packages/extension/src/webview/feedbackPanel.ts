import * as vscode from "vscode";

/**
 * Painel Webview do FlyCheck para exibição de explicações didáticas (Feedback Educativo).
 * Exibe a fala da mosca, o conceito técnico explicado de forma simples e perguntas reflexivas.
 */
export class FeedbackPanel {
  public static currentPanel: FeedbackPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private disposables: vscode.Disposable[] = [];

  private constructor(panel: vscode.WebviewPanel) {
    this.panel = panel;
    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
  }

  public static show(_extensionUri: vscode.Uri): void {
    const column = vscode.window.activeTextEditor
      ? vscode.window.activeTextEditor.viewColumn
      : undefined;

    if (FeedbackPanel.currentPanel) {
      FeedbackPanel.currentPanel.panel.reveal(column);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      "flycheckFeedback",
      "FlyCheck: Feedback Educativo",
      column ?? vscode.ViewColumn.Beside,
      { enableScripts: true }
    );

    FeedbackPanel.currentPanel = new FeedbackPanel(panel);
  }

  public dispose(): void {
    FeedbackPanel.currentPanel = undefined;
    this.panel.dispose();
    while (this.disposables.length) {
      const d = this.disposables.pop();
      if (d) {
        d.dispose();
      }
    }
  }
}
