import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Finding, EducationalFeedback } from "@flycheck/core";
import * as vscode from "vscode";
import { registerShowFeedbackCommand } from "./showFeedback";
import { FeedbackPanel } from "../webview/feedbackPanel";

const makeFinding = (): Finding => ({
  id: "f-cmd-1",
  file: "/workspace/src/app.ts",
  startLine: 5,
  endLine: 8,
  severity: "critical",
  category: "exposed-secret",
  origin: "triage",
  technicalDescription: "Chave exposta",
});

describe("registerShowFeedbackCommand", () => {
  const extensionUri = vscode.Uri.file("/extension");
  const context = {
    extensionUri,
    subscriptions: [],
  } as unknown as vscode.ExtensionContext;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("registra o comando flycheck.showFeedback", () => {
    const disposable = registerShowFeedbackCommand(context);
    expect(vscode.commands.registerCommand).toHaveBeenCalledWith(
      "flycheck.showFeedback",
      expect.any(Function)
    );
    expect(disposable).toBeDefined();
  });

  it("ao executar o comando com fileUri, abre o documento e exibe o FeedbackPanel", async () => {
    const showSpy = vi.spyOn(FeedbackPanel, "show").mockImplementation(() => {});

    const mockDoc = {
      lineCount: 30,
      uri: vscode.Uri.file("/workspace/src/app.ts"),
    };
    (
      vscode.workspace as unknown as { openTextDocument: ReturnType<typeof vi.fn> }
    ).openTextDocument = vi.fn().mockResolvedValue(mockDoc);

    registerShowFeedbackCommand(context);

    // Recupera a função de callback registrada
    const call = (vscode.commands.registerCommand as ReturnType<typeof vi.fn>).mock.calls.find(
      (c) => c[0] === "flycheck.showFeedback"
    );
    expect(call).toBeDefined();

    const handler = call![1];
    const finding = makeFinding();
    const feedback: EducationalFeedback = {
      findingId: finding.id,
      flySpeech: "Fala da mosca",
      socraticQuestion: "Pergunta socrática",
      suggestedFix: "Fix sugerido",
    };
    const fileUri = mockDoc.uri;

    await handler(finding, feedback, fileUri);

    expect(vscode.workspace.openTextDocument).toHaveBeenCalledWith(fileUri);
    expect(vscode.window.showTextDocument).toHaveBeenCalledWith(
      mockDoc,
      expect.objectContaining({ preserveFocus: true })
    );
    expect(showSpy).toHaveBeenCalledWith(extensionUri, finding, feedback, fileUri);

    showSpy.mockRestore();
  });

  it("ao executar sem argumentos mas com editor ativo contendo achados, foca o achado da linha atual", async () => {
    const showSpy = vi.spyOn(FeedbackPanel, "show").mockImplementation(() => {});
    const { findingsStore } = await import("../store/findingsStore");

    const finding = makeFinding();
    const docUri = vscode.Uri.file(finding.file);
    findingsStore.setResults([finding], [], "/workspace");

    const mockDoc = { lineCount: 30, uri: docUri };
    (
      vscode.workspace as unknown as { openTextDocument: ReturnType<typeof vi.fn> }
    ).openTextDocument = vi.fn().mockResolvedValue(mockDoc);

    // Simula editor ativo na linha 6 (dentro de 5..8)
    (vscode.window as unknown as { activeTextEditor: unknown }).activeTextEditor = {
      document: { uri: docUri, lineCount: 30 },
      selection: { active: { line: 5, character: 0 } },
    };

    registerShowFeedbackCommand(context);
    const call = (vscode.commands.registerCommand as ReturnType<typeof vi.fn>).mock.calls.find(
      (c) => c[0] === "flycheck.showFeedback"
    );
    const handler = call![1];

    await handler();

    expect(showSpy).toHaveBeenCalledWith(extensionUri, finding, undefined, docUri);

    showSpy.mockRestore();
    (vscode.window as unknown as { activeTextEditor: unknown }).activeTextEditor = undefined;
    findingsStore.clearAll();
  });

  it("ao executar sem argumentos e sem achados ativos, exibe mensagem informativa", async () => {
    const showSpy = vi.spyOn(FeedbackPanel, "show").mockImplementation(() => {});

    registerShowFeedbackCommand(context);
    const call = (vscode.commands.registerCommand as ReturnType<typeof vi.fn>).mock.calls.find(
      (c) => c[0] === "flycheck.showFeedback"
    );
    const handler = call![1];

    await handler();

    expect(vscode.window.showInformationMessage).toHaveBeenCalledWith(
      "FlyCheck: nenhum achado encontrado para exibição."
    );
    expect(showSpy).not.toHaveBeenCalled();

    showSpy.mockRestore();
  });
});
