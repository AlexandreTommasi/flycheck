import * as vscode from "vscode";
import type { Finding } from "@flycheck/core";
import { findingsStore } from "../store/findingsStore";

const SAMPLE_FINDINGS: Omit<Finding, "file">[] = [
  {
    id: "dev000000001",
    startLine: 1,
    endLine: 5,
    severity: "critical",
    category: "exposed-secret",
    origin: "triage",
    technicalDescription: "[dev] Chave de API exposta em variável hardcoded",
  },
  {
    id: "dev000000002",
    startLine: 10,
    endLine: 15,
    severity: "important",
    category: "sql-injection",
    origin: "analysis",
    technicalDescription: "[dev] Concatenação direta de entrada do usuário em query SQL",
  },
];

export function registerDebugLoadSampleCommand(): vscode.Disposable {
  return vscode.commands.registerCommand("flycheck.debug.loadSample", () => {
    const activeEditor = vscode.window.activeTextEditor;
    if (!activeEditor) {
      void vscode.window.showWarningMessage("FlyCheck [dev]: abra um arquivo JS/TS primeiro.");
      return;
    }
    const file = activeEditor.document.uri.fsPath;
    findingsStore.setResults(SAMPLE_FINDINGS.map((f) => ({ ...f, file })));
    void vscode.window.showInformationMessage("FlyCheck [dev]: achados de exemplo carregados.");
  });
}
