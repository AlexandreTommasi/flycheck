import * as vscode from "vscode";
import type { Finding } from "@flycheck/core";

class FindingsStore {
  private findings: Finding[] = [];
  private _onDidChange = new vscode.EventEmitter<Finding[]>();
  readonly onDidChange = this._onDidChange.event;

  setResults(findings: Finding[]): void {
    this.findings = findings;
    this._onDidChange.fire(this.findings);
  }

  clearAll(): void {
    this.findings = [];
    this._onDidChange.fire(this.findings);
  }

  getResults(): Finding[] {
    return this.findings;
  }
}

export const findingsStore = new FindingsStore();
