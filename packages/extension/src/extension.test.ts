import { describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import { activate, deactivate } from "./extension";
import { window, commands, createSecretStorageMock } from "./__mocks__/vscode";

describe("extension lifecycle", () => {
  it("activate registra os componentes e comandos em context.subscriptions", () => {
    const context = {
      subscriptions: [],
      extensionUri: vscode.Uri.file("/ext"),
      secrets: createSecretStorageMock(),
    } as unknown as vscode.ExtensionContext;

    activate(context);

    // Deve registrar a TreeView da sidebar
    expect(window.registerTreeDataProvider).toHaveBeenCalledWith(
      "flycheck.findingsView",
      expect.anything()
    );

    // store listener, sidebar tree view, findingsTreeProvider, diagnostics, decorator,
    // fileDecoProv, codeLensProvider reg, codeLensProvider, onDidChangeTextDocument,
    // scanWorkspace, clearFindings, debugLoadSample, showFeedback,
    // configureApiKey, clearApiKey, secrets.onDidChange
    expect(context.subscriptions.length).toBe(16);

    // Todas as assinaturas devem possuir o método dispose
    for (const sub of context.subscriptions) {
      expect(sub).toHaveProperty("dispose");
      expect(typeof sub.dispose).toBe("function");
    }
  });

  it("deactivate executa sem erros", () => {
    expect(() => deactivate()).not.toThrow();
  });

  it("flycheck.devMode é true quando extensionMode é Development", () => {
    vi.clearAllMocks();
    const context = {
      subscriptions: [],
      extensionUri: vscode.Uri.file("/ext"),
      extensionMode: vscode.ExtensionMode.Development,
      secrets: createSecretStorageMock(),
    } as unknown as vscode.ExtensionContext;

    activate(context);

    expect(commands.executeCommand).toHaveBeenCalledWith("setContext", "flycheck.devMode", true);
  });

  it("flycheck.devMode é false quando extensionMode não é Development", () => {
    vi.clearAllMocks();
    const context = {
      subscriptions: [],
      extensionUri: vscode.Uri.file("/ext"),
      extensionMode: vscode.ExtensionMode.Production,
      secrets: createSecretStorageMock(),
    } as unknown as vscode.ExtensionContext;

    activate(context);

    expect(commands.executeCommand).toHaveBeenCalledWith("setContext", "flycheck.devMode", false);
  });
});
