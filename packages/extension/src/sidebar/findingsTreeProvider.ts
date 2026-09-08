import * as vscode from "vscode";

/**
 * Provedor de dados para a TreeView da barra lateral do FlyCheck.
 * Responsável por exibir a lista hierárquica de achados detectados no workspace.
 */
export class FindingsTreeProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
  private _onDidChangeTreeData = new vscode.EventEmitter<
    vscode.TreeItem | undefined | null | void
  >();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element: vscode.TreeItem): vscode.TreeItem {
    return element;
  }

  getChildren(_element?: vscode.TreeItem): vscode.ProviderResult<vscode.TreeItem[]> {
    // Scaffold: lista vazia até a integração com os achados do core
    return [];
  }
}
