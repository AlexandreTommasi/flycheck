import * as vscode from "vscode";
import * as path from "path";
import type { Finding, EducationalFeedback } from "@flycheck/core";
import { findingsStore } from "../store/findingsStore";

const TRIAGE_FRIENDLY_NAMES: Record<string, string> = {
  "exposed-secret": "Chave ou senha exposta no código",
  "dangerous-eval": "Execução de código digitado pelo usuário",
  "sql-injection": "Consulta ao banco montada com texto do usuário",
  "unsafe-innerHTML": "Conteúdo da página montado com texto do usuário",
  "tls-disabled": "Verificação de segurança da conexão desligada",
};

/**
 * Tree item representing a file containing one or more findings.
 */
export class FileTreeItem extends vscode.TreeItem {
  constructor(
    public readonly uri: vscode.Uri,
    public readonly findingCount: number
  ) {
    const label =
      typeof vscode.workspace.asRelativePath === "function"
        ? vscode.workspace.asRelativePath(uri, false)
        : path.basename(uri.fsPath);

    super(label, vscode.TreeItemCollapsibleState.Expanded);

    const suffix = findingCount === 1 ? "ponto de atenção" : "pontos de atenção";
    this.description = `(${findingCount} ${suffix})`;
    this.tooltip = uri.fsPath;
    this.resourceUri = uri;
    this.iconPath = vscode.ThemeIcon.File;
    this.contextValue = "flycheck.file";
  }
}

/**
 * Tree item representing an individual finding in a file.
 */
export class FindingTreeItem extends vscode.TreeItem {
  constructor(
    public readonly finding: Finding,
    public readonly feedback: EducationalFeedback | undefined,
    public readonly fileUri: vscode.Uri
  ) {
    const isCritical = finding.severity === "critical";
    const lineLabel =
      finding.startLine === finding.endLine
        ? `Linha ${finding.startLine}`
        : `Linhas ${finding.startLine}–${finding.endLine}`;

    const friendlyName = TRIAGE_FRIENDLY_NAMES[finding.category];
    super(
      friendlyName ? `${lineLabel}: ${friendlyName}` : lineLabel,
      vscode.TreeItemCollapsibleState.None
    );

    this.description = isCritical ? "crítico" : "importante";
    this.tooltip = feedback?.flySpeech ?? finding.technicalDescription;
    this.contextValue = "flycheck.finding";

    this.iconPath = isCritical
      ? new vscode.ThemeIcon("error", new vscode.ThemeColor("flycheck.critical.border"))
      : new vscode.ThemeIcon("warning", new vscode.ThemeColor("flycheck.important.border"));

    this.command = {
      command: "flycheck.showFeedback",
      title: "Ver feedback educativo",
      arguments: [finding, feedback, fileUri],
    };
  }
}

/**
 * Data provider for the FlyCheck sidebar TreeView (`flycheck.findingsView`).
 * Displays a 2-level hierarchy: files at the root, and findings as children.
 */
export class FindingsTreeProvider
  implements vscode.TreeDataProvider<vscode.TreeItem>, vscode.Disposable
{
  private _onDidChangeTreeData = new vscode.EventEmitter<
    vscode.TreeItem | undefined | null | void
  >();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;
  private disposables: vscode.Disposable[] = [];

  constructor() {
    this.disposables.push(
      findingsStore.onDidChange(() => {
        this.refresh();
      })
    );
  }

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element: vscode.TreeItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: vscode.TreeItem): vscode.ProviderResult<vscode.TreeItem[]> {
    if (!element) {
      const files = findingsStore.getAllFiles();
      if (files.length === 0) {
        return [];
      }

      files.sort((a, b) => a.fsPath.localeCompare(b.fsPath));

      return files.map((uri) => {
        const entry = findingsStore.getForFile(uri);
        const count = entry?.findings.length ?? 0;
        return new FileTreeItem(uri, count);
      });
    }

    if (element instanceof FileTreeItem) {
      const entry = findingsStore.getForFile(element.uri);
      if (!entry || entry.findings.length === 0) {
        return [];
      }

      return entry.findings.map(
        (finding) => new FindingTreeItem(finding, entry.feedbacks.get(finding.id), element.uri)
      );
    }

    return [];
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
