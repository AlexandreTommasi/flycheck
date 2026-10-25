import { beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import {
  mockOutputChannel,
  window,
  workspace,
  commands,
  createSecretStorageMock,
} from "../__mocks__/vscode";
import { registerScanWorkspaceCommand } from "./scanWorkspace";
import type { EducationalFeedback, Finding } from "@flycheck/core";
import { findingsStore } from "../store/findingsStore";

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
    // Pass-through: combines triage + analysis findings so tests can assert on the merged list.
    postProcessFindings: vi.fn((triage: Finding[], analysis: Finding[]) => ({
      findings: [...triage, ...analysis],
      discardedByCategory: new Map(),
      cappedCriticalByCategory: new Map(),
    })),
    generateFeedback: vi.fn(),
    AnthropicProvider: vi.fn(),
    MissingApiKeyError: class MissingApiKeyError extends Error {},
    PROVIDER_ENV_VARS: { anthropic: "ANTHROPIC_API_KEY" },
    createRunLogger: vi.fn().mockReturnValue(mockLogger),
  };
});

import * as fs from "fs";
import { scanWorkspace, analyzeProject, generateFeedback } from "@flycheck/core";

describe("registerScanWorkspaceCommand", () => {
  let context: vscode.ExtensionContext;

  beforeEach(() => {
    vi.clearAllMocks();
    findingsStore.clearAll();
    // A key is pre-configured so the scan proceeds; the "no key" path has its
    // own test below.
    context = {
      subscriptions: [],
      secrets: createSecretStorageMock({
        "flycheck.apiKey.anthropic": "sk-ant-test-key-0123456789",
      }),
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
      "Abra uma pasta no VSCode para o FlyCheck analisar."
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
      flySpeech:
        "Pousei aqui porque o input vai direto no SQL. Isso deixa atacantes reescreverem seu banco.",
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
    expect(mockOutputChannel.show).not.toHaveBeenCalled();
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
      expect.stringContaining("Mosca diz: Pousei aqui porque o input vai direto no SQL")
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
      "FlyCheck: erro durante a análise — Falha na API da Anthropic",
      "Ver detalhes"
    );
  });

  describe("chave de API", () => {
    /** Context with an empty SecretStorage — nothing configured yet. */
    function contextWithoutKey(): vscode.ExtensionContext {
      return {
        subscriptions: [],
        secrets: createSecretStorageMock(),
      } as unknown as vscode.ExtensionContext;
    }

    function getHandler(ctx: vscode.ExtensionContext): () => Promise<void> {
      registerScanWorkspaceCommand(ctx);
      return vi
        .mocked(commands.registerCommand)
        .mock.calls.find(([name]) => name === "flycheck.scanWorkspace")![1] as () => Promise<void>;
    }

    it("oferece configurar a chave e não chama a API quando nenhuma está salva", async () => {
      workspace.workspaceFolders = [{ uri: { fsPath: "/workspace/app" } }];
      vi.mocked(window.showWarningMessage).mockResolvedValue(undefined as never);

      await getHandler(contextWithoutKey())();

      expect(window.showWarningMessage).toHaveBeenCalledWith(
        "FlyCheck precisa de uma chave de API para analisar seu código.",
        expect.objectContaining({ modal: true }),
        "Configurar agora"
      );
      expect(scanWorkspace).not.toHaveBeenCalled();
    });

    it("segue a análise quando o usuário configura a chave no aviso", async () => {
      workspace.workspaceFolders = [{ uri: { fsPath: "/workspace/app" } }];
      vi.mocked(window.showWarningMessage).mockResolvedValue("Configurar agora" as never);
      vi.mocked(window.showInputBox).mockResolvedValue("sk-ant-api03-0123456789abcdef");
      vi.mocked(scanWorkspace).mockResolvedValue([]);
      vi.mocked(analyzeProject).mockResolvedValue([]);
      vi.mocked(generateFeedback).mockResolvedValue([]);

      await getHandler(contextWithoutKey())();

      expect(scanWorkspace).toHaveBeenCalledTimes(1);
    });

    it("libera a flag isScanning quando o usuário recusa configurar", async () => {
      workspace.workspaceFolders = [{ uri: { fsPath: "/workspace/app" } }];
      vi.mocked(window.showWarningMessage).mockResolvedValue(undefined as never);

      const handler = getHandler(contextWithoutKey());
      await handler();

      // Uma segunda chamada deve voltar a perguntar, não reclamar de análise em andamento.
      vi.mocked(window.showWarningMessage).mockClear();
      await handler();

      expect(window.showWarningMessage).not.toHaveBeenCalledWith(
        "FlyCheck: a análise já está em andamento."
      );
    });

    it("oferece reconfigurar quando a API recusa a chave (401)", async () => {
      workspace.workspaceFolders = [{ uri: { fsPath: "/workspace/app" } }];
      const rejected = Object.assign(new Error("invalid x-api-key"), { status: 401 });
      vi.mocked(scanWorkspace).mockRejectedValue(rejected);
      vi.mocked(window.showErrorMessage).mockResolvedValue(undefined as never);

      await getHandler(context)();

      expect(window.showErrorMessage).toHaveBeenCalledWith(
        "FlyCheck: a API recusou sua chave. Ela pode estar incorreta, revogada ou sem crédito.",
        "Reconfigurar chave"
      );
    });

    it("abre o prompt de chave ao escolher reconfigurar", async () => {
      workspace.workspaceFolders = [{ uri: { fsPath: "/workspace/app" } }];
      vi.mocked(scanWorkspace).mockRejectedValue(
        Object.assign(new Error("unauthorized"), { status: 401 })
      );
      vi.mocked(window.showErrorMessage).mockResolvedValue("Reconfigurar chave" as never);
      vi.mocked(window.showInputBox).mockResolvedValue("sk-ant-api03-novachave0123456");

      await getHandler(context)();

      expect(window.showInputBox).toHaveBeenCalled();
    });

    it("mantém a mensagem genérica para erros que não são de autenticação", async () => {
      workspace.workspaceFolders = [{ uri: { fsPath: "/workspace/app" } }];
      vi.mocked(scanWorkspace).mockRejectedValue(new Error("ECONNRESET"));

      await getHandler(context)();

      expect(window.showErrorMessage).toHaveBeenCalledWith(
        "FlyCheck: erro durante a análise — ECONNRESET",
        "Ver detalhes"
      );
    });
  });

  it("ignora segunda chamada enquanto análise já está em andamento", async () => {
    workspace.workspaceFolders = [{ uri: { fsPath: "/workspace/app" } }];

    let resolveFirst: (v: Finding[]) => void;
    vi.mocked(scanWorkspace).mockImplementation(
      () =>
        new Promise<Finding[]>((resolve) => {
          resolveFirst = resolve;
        })
    );
    vi.mocked(analyzeProject).mockResolvedValue([]);
    vi.mocked(generateFeedback).mockResolvedValue([]);
    vi.mocked(fs.readFileSync).mockReturnValue("");

    registerScanWorkspaceCommand(context);
    const handler = vi
      .mocked(commands.registerCommand)
      .mock.calls.find(([name]) => name === "flycheck.scanWorkspace")![1] as () => Promise<void>;

    const firstPromise = handler(); // inicia, isScanning = true
    await handler(); // segunda chamada — deve mostrar aviso imediatamente

    expect(window.showWarningMessage).toHaveBeenCalledWith(
      "FlyCheck: a análise já está em andamento."
    );
    // A primeira chamada resolve a chave no SecretStorage antes de chegar na
    // Triagem, então espera o pipeline realmente começar antes de contar.
    await vi.waitFor(() => expect(scanWorkspace).toHaveBeenCalledTimes(1));

    resolveFirst!([]);
    await firstPromise;
  });

  it("libera flag isScanning após erro no pipeline", async () => {
    workspace.workspaceFolders = [{ uri: { fsPath: "/workspace/app" } }];
    vi.mocked(scanWorkspace).mockRejectedValueOnce(new Error("Falha no teste"));

    registerScanWorkspaceCommand(context);
    const handler = vi
      .mocked(commands.registerCommand)
      .mock.calls.find(([name]) => name === "flycheck.scanWorkspace")![1] as () => Promise<void>;

    await handler(); // falha, finally libera isScanning

    vi.mocked(scanWorkspace).mockResolvedValue([]);
    vi.mocked(analyzeProject).mockResolvedValue([]);
    vi.mocked(generateFeedback).mockResolvedValue([]);
    vi.mocked(fs.readFileSync).mockReturnValue("");
    await handler(); // deve executar normalmente

    expect(scanWorkspace).toHaveBeenCalledTimes(2);
    expect(window.showWarningMessage).not.toHaveBeenCalled();
  });

  it("trata arquivos ilegíveis avisando no canal de saída e pulando no feedback", async () => {
    workspace.workspaceFolders = [{ uri: { fsPath: "/workspace/app" } }];

    const fakeFinding: Finding = {
      id: "unreadable-1",
      file: "/workspace/app/inaccessible.ts",
      startLine: 1,
      endLine: 2,
      severity: "important",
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
