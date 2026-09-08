import * as vscode from "vscode";

/**
 * Gerenciador de decorações visuais no editor de código.
 * Responsável por renderizar a mosca e o destaque visual nos trechos de código com achados.
 */
export class FlyDecorator {
  private decorationType: vscode.TextEditorDecorationType;

  constructor() {
    this.decorationType = vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      overviewRulerLane: vscode.OverviewRulerLane.Right,
    });
  }

  clearDecorations(editor: vscode.TextEditor): void {
    editor.setDecorations(this.decorationType, []);
  }

  dispose(): void {
    this.decorationType.dispose();
  }
}
