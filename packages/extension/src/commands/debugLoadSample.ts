import * as vscode from "vscode";
import type { Finding, EducationalFeedback } from "@flycheck/core";
import { findingsStore } from "../store/findingsStore";

/** Builds sample findings anchored to a real file URI already open in the editor. */
function buildSamples(fileUri: vscode.Uri): {
  findings: Finding[];
  feedbacks: EducationalFeedback[];
} {
  // Use the absolute fsPath so resolveToUri stores the exact same key
  // as what vscode.TextEditor.document.uri.toString() produces.
  const file = fileUri.fsPath;

  const findings: Finding[] = [
    {
      id: "sample-001",
      file,
      startLine: 1,
      endLine: 3,
      severity: "critical",
      category: "exposed-secret",
      origin: "triage",
      technicalDescription: "API key hardcoded directly in source file.",
    },
    {
      id: "sample-002",
      file,
      startLine: 5,
      endLine: 7,
      severity: "important",
      category: "sql-injection",
      origin: "triage",
      technicalDescription: "User input concatenated directly into SQL query string.",
    },
    {
      id: "sample-003",
      file,
      startLine: 9,
      endLine: 9,
      severity: "suggestion",
      category: "unsafe-innerHTML",
      origin: "triage",
      technicalDescription: "Direct innerHTML assignment without sanitization.",
    },
  ];

  const feedbacks: EducationalFeedback[] = [
    {
      findingId: "sample-001",
      flySpeech:
        "Pousei aqui porque encontrei uma chave de API exposta diretamente no código-fonte.",
      socraticQuestion: "O que acontece se esse arquivo for versionado no GitHub público?",
      suggestedFix: "Use variáveis de ambiente: process.env.API_KEY e adicione ao .gitignore.",
    },
    {
      findingId: "sample-002",
      flySpeech:
        "Pousei aqui porque o input do usuário vai direto pra query SQL sem parametrização.",
      socraticQuestion: "Como parâmetros preparados previnem SQL injection?",
      suggestedFix: "Use queries parametrizadas: db.query('SELECT ... WHERE id = $1', [id]).",
    },
    {
      findingId: "sample-003",
      flySpeech:
        "Pousei aqui porque innerHTML recebe conteúdo sem sanitização, abrindo porta pra XSS.",
      socraticQuestion: "O que acontece se o conteúdo vier de um usuário mal-intencionado?",
      suggestedFix: "Use textContent para texto puro ou uma biblioteca de sanitização para HTML.",
    },
  ];

  return { findings, feedbacks };
}

export function registerDebugLoadSampleCommand(): vscode.Disposable {
  return vscode.commands.registerCommand("flycheck.debug.loadSample", () => {
    // Use the active editor's file so the URI matches exactly what the decorator sees.
    const targetEditor = vscode.window.activeTextEditor;
    if (!targetEditor) {
      vscode.window.showErrorMessage(
        "[dev] FlyCheck: abra um arquivo no editor antes de carregar os achados de exemplo."
      );
      return;
    }

    const fileUri = targetEditor.document.uri;
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? "";
    const { findings, feedbacks } = buildSamples(fileUri);

    // Pass root only for the relative-path fallback in resolveToUri;
    // since file is already absolute, root is not used.
    findingsStore.setResults(findings, feedbacks, root);

    vscode.window.showInformationMessage(
      `[dev] FlyCheck: mosca ativada em ${fileUri.fsPath.split(/[\\/]/).pop()}`
    );
  });
}
