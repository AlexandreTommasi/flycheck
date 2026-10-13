import * as vscode from "vscode";
import { findingsStore } from "../store/findingsStore";
import type { Finding } from "@flycheck/core";

function maxSeverity(findings: Finding[]): Finding["severity"] {
  if (findings.some((f) => f.severity === "critical")) return "critical";
  if (findings.some((f) => f.severity === "important")) return "important";
  return "suggestion";
}

const SEVERITY_COLOR: Record<Finding["severity"], vscode.ThemeColor> = {
  critical: new vscode.ThemeColor("flycheck.critical.badge"),
  important: new vscode.ThemeColor("flycheck.important.badge"),
  suggestion: new vscode.ThemeColor("flycheck.suggestion.badge"),
};

/** Provides Explorer badge decorations for files that have FlyCheck findings.
 *
 *  Badge shows the finding count (capped at "9+") and uses the color of the
 *  most severe finding in that file. Setting `propagate: true` on the returned
 *  FileDecoration asks VSCode to bubble the badge up to parent folders —
 *  this mirrors how the Git extension marks dirty folders.
 *
 *  Note: VSCode's propagation behaviour is editor-side only. Parent folders
 *  are not registered as separate URIs here; if VSCode does not propagate
 *  automatically via the `propagate` flag, parent folders will show no badge.
 *  This is a known limitation of the FileDecorationProvider API.
 */
export class FlyFileDecorationProvider implements vscode.FileDecorationProvider {
  private emitter = new vscode.EventEmitter<vscode.Uri | vscode.Uri[]>();
  readonly onDidChangeFileDecorations = this.emitter.event;

  constructor() {
    findingsStore.onDidChange((uris) => this.emitter.fire(uris));
  }

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    const entry = findingsStore.getForFile(uri);
    if (!entry || entry.findings.length === 0) return undefined;

    const count = entry.findings.length;
    return {
      badge: count > 9 ? "9+" : String(count),
      color: SEVERITY_COLOR[maxSeverity(entry.findings)],
      tooltip: `FlyCheck: ${count} achado(s)`,
      propagate: true,
    };
  }

  dispose(): void {
    this.emitter.dispose();
  }
}
