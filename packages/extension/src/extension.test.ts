import { describe, expect, it } from "vitest";
import * as vscode from "vscode";
import { activate, deactivate } from "./extension";
import { window } from "./__mocks__/vscode";

describe("extension lifecycle", () => {
  it("activate registra os componentes e comandos em context.subscriptions", () => {
    const context = {
      subscriptions: [],
    } as unknown as vscode.ExtensionContext;

    activate(context);

    // Deve registrar a TreeView da sidebar
    expect(window.registerTreeDataProvider).toHaveBeenCalledWith(
      "flycheck.findingsView",
      expect.anything()
    );

    // store listener, sidebar, diagnostics, decorator, scanWorkspace, clearFindings, debugLoadSample
    expect(context.subscriptions.length).toBe(7);

    // Todas as assinaturas devem possuir o método dispose
    for (const sub of context.subscriptions) {
      expect(sub).toHaveProperty("dispose");
      expect(typeof sub.dispose).toBe("function");
    }
  });

  it("deactivate executa sem erros", () => {
    expect(() => deactivate()).not.toThrow();
  });
});
