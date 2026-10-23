import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Finding, EducationalFeedback } from "@flycheck/core";
import * as vscode from "vscode";
import { FeedbackPanel } from "./feedbackPanel";
import { findingsStore } from "../store/findingsStore";

const makeFinding = (overrides: Partial<Finding> = {}): Finding => ({
  id: "f-101",
  file: "/workspace/src/database.ts",
  startLine: 12,
  endLine: 14,
  severity: "critical",
  category: "sql-injection",
  origin: "triage",
  technicalDescription: "Concatenação direta de input em consulta SQL",
  ...overrides,
});

const makeFeedback = (overrides: Partial<EducationalFeedback> = {}): EducationalFeedback => ({
  findingId: "f-101",
  flySpeech: "Pousei aqui porque essa query concatena dados de fora diretamente.",
  socraticQuestion: "O que acontece se um usuário digitar ' OR '1'='1 no formulário?",
  suggestedFix:
    "Use queries parametrizadas: db.query('SELECT * FROM users WHERE id = $1', [userId])",
  ...overrides,
});

describe("FeedbackPanel", () => {
  beforeEach(() => {
    if (FeedbackPanel.currentPanel) {
      FeedbackPanel.currentPanel.dispose();
    }
    findingsStore.clearAll();
    vi.clearAllMocks();
  });

  it("cria um novo WebviewPanel na primeira chamada a show", () => {
    const finding = makeFinding();
    const feedback = makeFeedback();
    const uri = vscode.Uri.file(finding.file);

    FeedbackPanel.show(uri, finding, feedback, uri);

    expect(vscode.window.createWebviewPanel).toHaveBeenCalledWith(
      "flycheckFeedback",
      "FlyCheck: Feedback Educativo",
      expect.anything(),
      expect.objectContaining({ enableScripts: true })
    );
    expect(FeedbackPanel.currentPanel).toBeDefined();
  });

  it("reutiliza e dá reveal no painel existente em chamadas subsequentes", () => {
    const finding1 = makeFinding({ id: "f-1" });
    const finding2 = makeFinding({ id: "f-2", category: "dangerous-eval" });
    const uri = vscode.Uri.file(finding1.file);

    FeedbackPanel.show(uri, finding1, undefined, uri);
    const firstInstance = FeedbackPanel.currentPanel;
    expect(vscode.window.createWebviewPanel).toHaveBeenCalledTimes(1);

    FeedbackPanel.show(uri, finding2, undefined, uri);
    expect(vscode.window.createWebviewPanel).toHaveBeenCalledTimes(1);
    expect(FeedbackPanel.currentPanel).toBe(firstInstance);
  });

  it("renderHtml contém as informações completas do feedback educativo", () => {
    const finding = makeFinding({ severity: "critical", category: "sql-injection" });
    const feedback = makeFeedback();
    const fileUri = vscode.Uri.file("/workspace/src/database.ts");

    FeedbackPanel.show(fileUri, finding, feedback, fileUri);
    const html = FeedbackPanel.currentPanel!.renderHtml(finding, feedback, fileUri);

    expect(html).toContain("Crítico");
    expect(html).toContain("sql-injection");
    expect(html).toContain("database.ts");
    expect(html).toContain("Linhas 12–14");
    expect(html).toContain("Pousei aqui porque essa query concatena dados");
    expect(html).toContain("O que a mosca viu");
    expect(html).toContain("Para pensar");
    expect(html).toContain("O que acontece se um usuário digitar &#039; OR &#039;1&#039;=&#039;1");
    expect(html).toContain("Como corrigir");
    expect(html).toContain("db.query");
    expect(html).toContain("Ir para o código");
  });

  it("renderHtml sem feedback exibe aviso e descrição técnica (sem pergunta nem correção)", () => {
    const finding = makeFinding({ technicalDescription: "Fallback técnico sem LLM" });
    const fileUri = vscode.Uri.file(finding.file);

    FeedbackPanel.show(fileUri, finding, undefined, fileUri);
    const html = FeedbackPanel.currentPanel!.renderHtml(finding, undefined, fileUri);

    expect(html).toContain("A mosca não conseguiu preparar a explicação deste achado.");
    expect(html).toContain("Descrição técnica");
    expect(html).toContain("Fallback técnico sem LLM");
    expect(html).not.toContain("Para pensar");
    expect(html).not.toContain("Como corrigir");
    expect(html).not.toContain("O que a mosca viu");
  });

  it("renderHtml inclui meta CSP com nonce e atributo nonce no script", () => {
    const finding = makeFinding();
    const feedback = makeFeedback();
    const fileUri = vscode.Uri.file(finding.file);

    FeedbackPanel.show(fileUri, finding, feedback, fileUri);
    const html = FeedbackPanel.currentPanel!.renderHtml(finding, feedback, fileUri, "testnonce123");

    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).toContain("nonce-testnonce123");
    expect(html).toContain('nonce="testnonce123"');
    expect(html).toContain("script-src 'nonce-testnonce123'");
  });

  it("renderHtml sem feedback também inclui meta CSP com nonce", () => {
    const finding = makeFinding();
    const fileUri = vscode.Uri.file(finding.file);

    FeedbackPanel.show(fileUri, finding, undefined, fileUri);
    const html = FeedbackPanel.currentPanel!.renderHtml(
      finding,
      undefined,
      fileUri,
      "testnonce456"
    );

    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).toContain("nonce-testnonce456");
    expect(html).toContain('nonce="testnonce456"');
  });

  it("escapa caracteres especiais para evitar quebra de HTML", () => {
    const finding = makeFinding({
      category: "<script>alert('x')</script>",
      technicalDescription: "desc & <tags>",
    });
    const fileUri = vscode.Uri.file(finding.file);

    FeedbackPanel.show(fileUri, finding, undefined, fileUri);
    const html = FeedbackPanel.currentPanel!.renderHtml(finding, undefined, fileUri);

    expect(html).not.toContain("<script>alert('x')</script>");
    expect(html).toContain("&lt;script&gt;alert(&#039;x&#039;)&lt;/script&gt;");
  });

  it("processa mensagem openFile abrindo o documento e posicionando o cursor", async () => {
    let messageHandler: ((msg: unknown) => Promise<void>) | undefined;
    const mockWebview = {
      html: "",
      onDidReceiveMessage: vi.fn((handler: (msg: unknown) => Promise<void>) => {
        messageHandler = handler;
        return { dispose: vi.fn() };
      }),
      postMessage: vi.fn(),
      asWebviewUri: vi.fn((uri: unknown) => uri),
    };

    (vscode.window.createWebviewPanel as ReturnType<typeof vi.fn>).mockReturnValueOnce({
      reveal: vi.fn(),
      dispose: vi.fn(),
      onDidDispose: vi.fn(),
      webview: mockWebview,
      title: "",
    });

    const mockDoc = { uri: vscode.Uri.file("/workspace/src/app.ts"), lineCount: 20 };
    const mockEditor = {
      selection: undefined as unknown,
      revealRange: vi.fn(),
    };
    (
      vscode.workspace as unknown as { openTextDocument: ReturnType<typeof vi.fn> }
    ).openTextDocument = vi.fn().mockResolvedValue(mockDoc);
    (vscode.window as unknown as { showTextDocument: ReturnType<typeof vi.fn> }).showTextDocument =
      vi.fn().mockResolvedValue(mockEditor);

    const finding = makeFinding({ startLine: 7 });
    const fileUri = vscode.Uri.file(finding.file);
    FeedbackPanel.show(fileUri, finding, undefined, fileUri);

    expect(messageHandler).toBeDefined();
    await messageHandler!({ command: "openFile", file: finding.file, line: 7 });

    expect(vscode.workspace.openTextDocument).toHaveBeenCalledWith(
      expect.objectContaining({ fsPath: finding.file })
    );
    expect(vscode.window.showTextDocument).toHaveBeenCalledWith(mockDoc, vscode.ViewColumn.One);
    expect(mockEditor.revealRange).toHaveBeenCalledWith(
      expect.anything(),
      vscode.TextEditorRevealType.InCenter
    );
  });

  it("reage a mudança na store: atualiza painel se achado ainda existe", () => {
    const finding = makeFinding();
    const feedback = makeFeedback();
    const fileUri = vscode.Uri.file(finding.file);

    FeedbackPanel.show(fileUri, finding, feedback, fileUri);
    const instance = FeedbackPanel.currentPanel!;
    const updateSpy = vi.spyOn(instance, "update");

    const updatedFeedback: EducationalFeedback = {
      ...feedback,
      flySpeech: "Novo discurso da mosca",
    };
    findingsStore.setResults([finding], [updatedFeedback], "/workspace");

    expect(updateSpy).toHaveBeenCalledWith(
      finding,
      expect.objectContaining({ flySpeech: "Novo discurso da mosca" }),
      expect.anything()
    );
  });

  it("reage a mudança na store: mostra 'achado removido' se achado não existe mais", () => {
    const finding = makeFinding();
    const feedback = makeFeedback();
    const fileUri = vscode.Uri.file(finding.file);

    findingsStore.setResults([finding], [feedback], "/workspace");
    FeedbackPanel.show(fileUri, finding, feedback, fileUri);
    const instance = FeedbackPanel.currentPanel!;
    const renderNotFoundSpy = vi.spyOn(instance, "renderNotFoundHtml");

    findingsStore.clearAll();

    expect(renderNotFoundSpy).toHaveBeenCalled();
  });

  it("renderNotFoundHtml contém a mensagem de achado removido", () => {
    const finding = makeFinding();
    const fileUri = vscode.Uri.file(finding.file);

    FeedbackPanel.show(fileUri, finding, undefined, fileUri);
    const html = FeedbackPanel.currentPanel!.renderNotFoundHtml();

    expect(html).toContain("Esse achado não existe mais. Rode a análise de novo.");
  });

  it("dispose limpa o currentPanel", () => {
    const finding = makeFinding();
    const fileUri = vscode.Uri.file(finding.file);

    FeedbackPanel.show(fileUri, finding, undefined, fileUri);
    expect(FeedbackPanel.currentPanel).toBeDefined();

    FeedbackPanel.currentPanel!.dispose();
    expect(FeedbackPanel.currentPanel).toBeUndefined();
  });
});
