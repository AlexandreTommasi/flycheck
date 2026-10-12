import { beforeEach, describe, expect, it, vi } from "vitest";
import { commands, window } from "../__mocks__/vscode";
import { registerDebugLoadSampleCommand } from "./debugLoadSample";
import { findingsStore } from "../store/findingsStore";

describe("registerDebugLoadSampleCommand", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findingsStore.clearAll();
    (window as { activeTextEditor: unknown }).activeTextEditor = undefined;
  });

  it("registra o comando flycheck.debug.loadSample", () => {
    registerDebugLoadSampleCommand();
    expect(commands.registerCommand).toHaveBeenCalledWith(
      "flycheck.debug.loadSample",
      expect.any(Function)
    );
  });

  it("sem editor ativo, mostra aviso e não altera o store", () => {
    (window as { activeTextEditor: unknown }).activeTextEditor = undefined;
    registerDebugLoadSampleCommand();
    const handler = vi
      .mocked(commands.registerCommand)
      .mock.calls.find(([name]) => name === "flycheck.debug.loadSample")![1] as () => void;
    handler();
    expect(window.showWarningMessage).toHaveBeenCalledWith(
      "FlyCheck [dev]: abra um arquivo JS/TS primeiro."
    );
    expect(findingsStore.getResults()).toEqual([]);
  });

  it("com editor ativo, carrega achados de exemplo no arquivo aberto", () => {
    (window as { activeTextEditor: unknown }).activeTextEditor = {
      document: { uri: { fsPath: "/project/main.ts" } },
    };
    registerDebugLoadSampleCommand();
    const handler = vi
      .mocked(commands.registerCommand)
      .mock.calls.find(([name]) => name === "flycheck.debug.loadSample")![1] as () => void;
    handler();
    const results = findingsStore.getResults();
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((f) => f.file === "/project/main.ts")).toBe(true);
    expect(window.showInformationMessage).toHaveBeenCalledWith(
      "FlyCheck [dev]: achados de exemplo carregados."
    );
  });
});
