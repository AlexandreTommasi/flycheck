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

  it("sem editor ativo, mostra erro e não altera o store", () => {
    (window as { activeTextEditor: unknown }).activeTextEditor = undefined;
    registerDebugLoadSampleCommand();
    const handler = vi
      .mocked(commands.registerCommand)
      .mock.calls.find(([name]) => name === "flycheck.debug.loadSample")![1] as () => void;
    handler();
    expect(window.showErrorMessage).toHaveBeenCalledWith(
      "[dev] FlyCheck: abra um arquivo no editor antes de carregar os achados de exemplo."
    );
    expect(findingsStore.getAllFiles()).toHaveLength(0);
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
    expect(findingsStore.getAllFiles()).toHaveLength(1);
    expect(window.showInformationMessage).toHaveBeenCalledWith(
      expect.stringContaining("[dev] FlyCheck: mosca ativada em main.ts")
    );
  });
});
