import * as vscode from "vscode";

/**
 * Gerenciador de diagnósticos nativos do VSCode.
 * Alimenta o painel "Problems", badges no Explorer e sublinhados ondulados nos arquivos com achados.
 */
export class FindingsDiagnostics {
  private collection: vscode.DiagnosticCollection;

  constructor() {
    this.collection = vscode.languages.createDiagnosticCollection("flycheck");
  }

  clear(): void {
    this.collection.clear();
  }

  dispose(): void {
    this.collection.dispose();
  }
}
