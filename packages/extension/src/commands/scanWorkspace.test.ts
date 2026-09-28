import { beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import { mockOutputChannel, window, workspace, commands } from "../__mocks__/vscode";
import { registerScanWorkspaceCommand } from "./scanWorkspace";
import type { EducationalFeedback, Finding } from "@flycheck/core";

// Mock "fs" for readFileSync
vi.mock("fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fs")>();
  return {
    ...actual,
    readFileSync: vi.fn(),
  };
});

// Mock @flycheck/core
vi.mock("@flycheck/core", () => {
  const mockLogger = {
    runId: "test-run-id",
    reportError: vi.fn(),
    finish: vi.fn(),
  };
  return {
    scanWorkspace: vi.fn(),
    findFiles: vi.fn().mockResolvedValue([]),
    analyzeProject: vi.fn(),
    generateFeedback: vi.fn(),
    AnthropicProvider: vi.fn(),
    createRunLogger: vi.fn().mockReturnValue(mockLogger),
  };
});

import * as fs from "fs";
import { scanWorkspace, analyzeProject, generateFeedback } from "@flycheck/core";

describe("registerScanWorkspaceCommand", () => {
  let context: vscode.ExtensionContext;

  beforeEach(() => {
    vi.clearAllMocks();
    context = {
      subscriptions: [],
    } as unknown as vscode.ExtensionContext;
  });

  it("registra o comando flycheck.scanWorkspace e retorna um disposable", () => {
    const disposable = registerScanWorkspaceCommand(context);
    expect(disposable).toBeDefined();
    expect(commands.registerCommand).toHaveBeenCalledWith(
      "flycheck.scanWorkspace",
      expect.any(Function)
    );
  });

  it("exibe mensagem de erro quando nenhuma pasta de workspace está aberta", async () => {
    workspace.workspaceFolders = undefined;
    registerScanWorkspaceCommand(context);

    const registeredCall = vi
      .mocked(commands.registerCommand)
      .mock.calls.find(([name]) => name === "flycheck.scanWorkspace");
    expect(registeredCall).toBeDefined();

    const handler = registeredCall![1] as () => Promise<void>;
    await handler();

    expect(window.showErrorMessage).toHaveBeenCalledWith(
      "FlyCheck: nenhuma pasta de workspace aberta."
    );
    expect(scanWorkspace).not.toHaveBeenCalled();
  });

  it("executa o pipeline completo (triagem -> análise -> feedback) e imprime no canal de saída", async () => {
    workspace.workspaceFolders = [{ uri: { fsPath: "/workspace/app" } }];

    const fakeTriageFinding: Finding = {
      id: "triage-1",
      file: "/workspace/app/db.ts",
      startLine: 10,
      endLine: 12,
      severity: "critical",
      category: "sql-injection",
      origin: "triage",
      technicalDescription: "Concatenação direta em query SQL",
    };

    const fakeAnalysisFinding: Finding = {
      id: "analysis-1",
      file: "/workspace/app/auth.ts",
      startLine: 25,
      endLine: 30,
      severity: "important",
      category: "missing-validation",
      origin: "analysis",
      technicalDescription: "Entrada do usuário sem validação prévia",
    };

    const fakeFeedback: EducationalFeedback = {
      findingId: "triage-1",
      whatIsWrong: "Concatenação direta de input em SQL",
      whyItMatters: "Permite que atacantes manipulem o comando SQL",
      realWorldConsequence: "Vazamento de dados do banco de usuários",
      socraticQuestion: "Como parâmetros nomeados previnem essa injeção?",
      suggestedFix: "Use db.query('SELECT * FROM users WHERE id = $1', [id])",
    };

    vi.mocked(scanWorkspace).mockResolvedValue([fakeTriageFinding]);
    vi.mocked(analyzeProject).mockResolvedValue([fakeAnalysisFinding]);
    vi.mocked(generateFeedback).mockResolvedValue([fakeFeedback]);
    vi.mocked(fs.readFileSync).mockReturnValue("const code = 1;");

    registerScanWorkspaceCommand(context);

    const registeredCall = vi
      .mocked(commands.registerCommand)
      .mock.calls.find(([name]) => name === "flycheck.scanWorkspace");
    const handler = registeredCall![1] as () => Promise<void>;

    await handler();

    expect(mockOutputChannel.clear).toHaveBeenCalled();
    expect(mockOutputChannel.show).toHaveBeenCalled();
    expect(scanWorkspace).toHaveBeenCalledWith("/workspace/app");
    expect(analyzeProject).toHaveBeenCalledWith(
      "/workspace/app",
      [fakeTriageFinding],
      expect.anything(),
      expect.anything()
    );
    expect(generateFeedback).toHaveBeenCalled();

    expect(mockOutputChannel.appendLine).toHaveBeenCalledWith(
      expect.stringContaining("RESULTADO DA ANÁLISE FLYCHECK")
    );
    expect(mockOutputChannel.appendLine).toHaveBeenCalledWith(
      expect.stringContaining("O que está errado: Concatenação direta de input em SQL")
    );
    expect(mockOutputChannel.appendLine).toHaveBeenCalledWith(
      expect.stringContaining("Pense nisso: Como parâmetros nomeados previnem essa injeção?")
    );

    expect(window.showInformationMessage).toHaveBeenCalledWith(
      "FlyCheck: análise concluída, 2 achado(s) encontrado(s)."
    );
  });

  it("captura e exibe erro amigável se o pipeline do core falhar", async () => {
    workspace.workspaceFolders = [{ uri: { fsPath: "/workspace/app" } }];

    vi.mocked(scanWorkspace).mockRejectedValue(new Error("Falha na API da Anthropic"));

    registerScanWorkspaceCommand(context);

    const registeredCall = vi
      .mocked(commands.registerCommand)
      .mock.calls.find(([name]) => name === "flycheck.scanWorkspace");
    const handler = registeredCall![1] as () => Promise<void>;

    await handler();

    expect(mockOutputChannel.appendLine).toHaveBeenCalledWith(
      "Erro durante a análise: Falha na API da Anthropic"
    );
    expect(window.showErrorMessage).toHaveBeenCalledWith(
      "FlyCheck: erro durante a análise — Falha na API da Anthropic"
    );
  });

  it("trata arquivos ilegíveis avisando no canal de saída e pulando no feedback", async () => {
    workspace.workspaceFolders = [{ uri: { fsPath: "/workspace/app" } }];

    const fakeFinding: Finding = {
      id: "unreadable-1",
      file: "/workspace/app/inaccessible.ts",
      startLine: 1,
      endLine: 2,
      severity: "suggestion",
      category: "code-style",
      origin: "triage",
      technicalDescription: "Arquivo protegido",
    };

    vi.mocked(scanWorkspace).mockResolvedValue([fakeFinding]);
    vi.mocked(analyzeProject).mockResolvedValue([]);
    vi.mocked(generateFeedback).mockResolvedValue([]);

    vi.mocked(fs.readFileSync).mockImplementation(() => {
      throw new Error("EACCES: permission denied");
    });

    registerScanWorkspaceCommand(context);

    const registeredCall = vi
      .mocked(commands.registerCommand)
      .mock.calls.find(([name]) => name === "flycheck.scanWorkspace");
    const handler = registeredCall![1] as () => Promise<void>;

    await handler();

    expect(mockOutputChannel.appendLine).toHaveBeenCalledWith(
      expect.stringContaining("Não foi possível ler o arquivo")
    );
    expect(mockOutputChannel.appendLine).toHaveBeenCalledWith(
      expect.stringContaining("[SEM FEEDBACK] Arquivo não pôde ser lido.")
    );
  });
});
