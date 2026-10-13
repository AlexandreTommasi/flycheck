import { beforeEach, describe, expect, it, vi } from "vitest";
import { commands } from "../__mocks__/vscode";
import { registerClearFindingsCommand } from "./clearFindings";
import { findingsStore } from "../store/findingsStore";
import type { Finding } from "@flycheck/core";

describe("registerClearFindingsCommand", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findingsStore.clearAll();
  });

  it("registra o comando flycheck.clearFindings", () => {
    registerClearFindingsCommand();
    expect(commands.registerCommand).toHaveBeenCalledWith(
      "flycheck.clearFindings",
      expect.any(Function)
    );
  });

  it("chama findingsStore.clearAll ao ser executado", () => {
    const fakeFinding: Finding = {
      id: "x1",
      file: "app/x.ts",
      startLine: 1,
      endLine: 2,
      severity: "critical",
      category: "test",
      origin: "triage",
      technicalDescription: "test",
    };
    findingsStore.setResults([fakeFinding], [], "/project");
    expect(findingsStore.getAllFiles()).toHaveLength(1);

    registerClearFindingsCommand();
    const handler = vi
      .mocked(commands.registerCommand)
      .mock.calls.find(([name]) => name === "flycheck.clearFindings")![1] as () => void;
    handler();

    expect(findingsStore.getAllFiles()).toHaveLength(0);
  });
});
