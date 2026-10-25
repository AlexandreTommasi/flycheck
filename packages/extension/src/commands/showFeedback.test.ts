import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Finding, EducationalFeedback } from "@flycheck/core";
import * as vscode from "vscode";
import { mockTabGroups, mockEditorRevealRange } from "../__mocks__/vscode";
import { registerShowFeedbackCommand } from "./showFeedback";
import { FeedbackPanel } from "../webview/feedbackPanel";

const makeFinding = (id = "f-cmd-1", file = "/workspace/src/app.ts"): Finding => ({
  id,
  file,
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
    mockTabGroups.all = [];
    mockTabGroups.close.mockResolvedValue(true);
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
      expect.objectContaining({ preserveFocus: true, viewColumn: vscode.ViewColumn.One })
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

// ---------------------------------------------------------------------------
// Tab management tests
// ---------------------------------------------------------------------------

describe("gerenciamento de abas (showFeedback)", () => {
  const extensionUri = vscode.Uri.file("/extension");
  const context = {
    extensionUri,
    subscriptions: [],
  } as unknown as vscode.ExtensionContext;

  const uriA = vscode.Uri.file("/workspace/src/a.ts");
  const uriB = vscode.Uri.file("/workspace/src/b.ts");
  const uriC = vscode.Uri.file("/workspace/src/c.ts");

  function makeTab(uri: ReturnType<typeof vscode.Uri.file>, isDirty = false, isPinned = false) {
    return { input: { uri }, isDirty, isPinned };
  }

  function getHandler(ctx: vscode.ExtensionContext) {
    registerShowFeedbackCommand(ctx);
    const calls = (vscode.commands.registerCommand as ReturnType<typeof vi.fn>).mock.calls;
    const call = calls.find((c) => c[0] === "flycheck.showFeedback");
    return call![1] as (f?: Finding, fb?: EducationalFeedback, uri?: vscode.Uri) => Promise<void>;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockTabGroups.all = [];
    mockTabGroups.close.mockResolvedValue(true);
    vi.spyOn(FeedbackPanel, "show").mockImplementation(() => {});
    // openTextDocument returns a stub document for any URI
    (
      vscode.workspace as unknown as { openTextDocument: ReturnType<typeof vi.fn> }
    ).openTextDocument = vi.fn().mockImplementation(async (uri: vscode.Uri) => ({
      lineCount: 30,
      uri,
    }));
  });

  it("fecha a aba anterior ao clicar em achado de arquivo diferente", async () => {
    const handler = getHandler(context);
    const findingA = makeFinding("a-1", uriA.fsPath);
    const findingB = makeFinding("b-1", uriB.fsPath);

    // Passo 1: clique em achado do arquivo A (não estava aberto)
    mockTabGroups.all = [];
    await handler(findingA, undefined, uriA);

    // Simula que a aba de A foi aberta após o showTextDocument
    const tabA = makeTab(uriA);
    mockTabGroups.all = [{ tabs: [tabA] }];

    // Passo 2: clique em achado do arquivo B (diferente)
    await handler(findingB, undefined, uriB);

    expect(mockTabGroups.close).toHaveBeenCalledWith(tabA);
  });

  it("não fecha arquivo que já estava aberto antes do primeiro clique do FlyCheck", async () => {
    const handler = getHandler(context);
    const findingA = makeFinding("a-1", uriA.fsPath);
    const findingB = makeFinding("b-1", uriB.fsPath);

    // A aba de A já estava aberta antes de qualquer clique
    const tabA = makeTab(uriA);
    mockTabGroups.all = [{ tabs: [tabA] }];

    // Clique em A (já estava aberto → não é rastreado pelo FlyCheck)
    await handler(findingA, undefined, uriA);

    // Clique em B (A não deve ser fechado pois não foi aberto pelo FlyCheck)
    await handler(findingB, undefined, uriB);

    expect(mockTabGroups.close).not.toHaveBeenCalled();
  });

  it("não fecha arquivo com alterações não salvas", async () => {
    const handler = getHandler(context);
    const findingA = makeFinding("a-1", uriA.fsPath);
    const findingB = makeFinding("b-1", uriB.fsPath);

    // Passo 1: FlyCheck abre A (não estava aberto)
    mockTabGroups.all = [];
    await handler(findingA, undefined, uriA);

    // Simula que o usuário editou o arquivo A (isDirty = true)
    const tabA = makeTab(uriA, true /* isDirty */);
    mockTabGroups.all = [{ tabs: [tabA] }];

    // Passo 2: clique em B → A tem alterações, NÃO deve ser fechado
    await handler(findingB, undefined, uriB);

    expect(mockTabGroups.close).not.toHaveBeenCalled();
  });

  it("dois achados do mesmo arquivo não acumulam abas e não fecham nada", async () => {
    const handler = getHandler(context);
    const finding1 = makeFinding("a-1", uriA.fsPath);
    const finding2 = { ...makeFinding("a-2", uriA.fsPath), startLine: 20, endLine: 22 };

    // Primeiro clique em A (não estava aberto)
    mockTabGroups.all = [];
    await handler(finding1, undefined, uriA);

    const tabA = makeTab(uriA);
    mockTabGroups.all = [{ tabs: [tabA] }];

    // Segundo clique no mesmo arquivo A
    await handler(finding2, undefined, uriA);

    // showTextDocument foi chamado 2 vezes (um por achado)
    expect(vscode.window.showTextDocument).toHaveBeenCalledTimes(2);
    // Nenhuma aba foi fechada
    expect(mockTabGroups.close).not.toHaveBeenCalled();
  });

  it("aba fixada (isPinned) não é fechada por closeManagedTabIfSafe", async () => {
    const handler = getHandler(context);
    const findingA = makeFinding("a-1", uriA.fsPath);
    const findingB = makeFinding("b-1", uriB.fsPath);

    // FlyCheck abre A (não estava aberta)
    mockTabGroups.all = [];
    await handler(findingA, undefined, uriA);

    // A está aberta e fixada
    const tabA = makeTab(uriA, false, true /* isPinned */);
    mockTabGroups.all = [{ tabs: [tabA] }];

    // Clique em B → A está fixada, NÃO deve ser fechada
    await handler(findingB, undefined, uriB);

    expect(mockTabGroups.close).not.toHaveBeenCalled();
  });

  it("com foco no painel (activeTextEditor undefined), clicar em mesmo arquivo aplica seleção com revealRange", async () => {
    // Simula foco no WebView: activeTextEditor = undefined
    (vscode.window as unknown as { activeTextEditor: unknown }).activeTextEditor = undefined;

    const handler = getHandler(context);
    const finding = { ...makeFinding("a-2", uriA.fsPath), startLine: 20, endLine: 22 };

    // Clicar uma vez no achado do arquivo A já aberto
    const tabA = makeTab(uriA);
    mockTabGroups.all = [{ tabs: [tabA] }];
    await handler(finding, undefined, uriA);

    // revealRange deve ser chamado independente de activeTextEditor
    expect(mockEditorRevealRange).toHaveBeenCalledWith(
      expect.anything(),
      vscode.TextEditorRevealType.InCenter
    );

    (vscode.window as unknown as { activeTextEditor: unknown }).activeTextEditor = undefined;
  });

  it("3 arquivos em sequência → fecha o anterior a cada troca, mantém só o último", async () => {
    const handler = getHandler(context);
    const findingA = makeFinding("a-1", uriA.fsPath);
    const findingB = makeFinding("b-1", uriB.fsPath);
    const findingC = makeFinding("c-1", uriC.fsPath);

    // Abre A
    mockTabGroups.all = [];
    await handler(findingA, undefined, uriA);
    const tabA = makeTab(uriA);
    mockTabGroups.all = [{ tabs: [tabA] }];

    // Abre B → deve fechar A
    await handler(findingB, undefined, uriB);
    expect(mockTabGroups.close).toHaveBeenCalledWith(tabA);

    const tabB = makeTab(uriB);
    mockTabGroups.all = [{ tabs: [tabB] }];

    // Abre C → deve fechar B
    await handler(findingC, undefined, uriC);
    expect(mockTabGroups.close).toHaveBeenCalledWith(tabB);

    // Total de fechamentos: 2 (A e B)
    expect(mockTabGroups.close).toHaveBeenCalledTimes(2);
  });
});
