import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Finding } from "@flycheck/core";
import { findingsStore } from "./findingsStore";

const makeFinding = (id: string): Finding => ({
  id,
  file: "/app/test.ts",
  startLine: 1,
  endLine: 2,
  severity: "important",
  category: "test-category",
  origin: "triage",
  technicalDescription: "test finding",
});

describe("findingsStore", () => {
  beforeEach(() => {
    findingsStore.clearAll();
  });

  it("começa vazio", () => {
    expect(findingsStore.getResults()).toEqual([]);
  });

  it("setResults armazena achados e dispara onDidChange", () => {
    const listener = vi.fn();
    findingsStore.onDidChange(listener);
    const findings = [makeFinding("a1"), makeFinding("a2")];
    findingsStore.setResults(findings);
    expect(findingsStore.getResults()).toEqual(findings);
    expect(listener).toHaveBeenCalledWith(findings);
  });

  it("clearAll esvazia achados e dispara onDidChange com lista vazia", () => {
    findingsStore.setResults([makeFinding("a1")]);
    const listener = vi.fn();
    findingsStore.onDidChange(listener);
    findingsStore.clearAll();
    expect(findingsStore.getResults()).toEqual([]);
    expect(listener).toHaveBeenCalledWith([]);
  });

  it("setResults substitui achados anteriores", () => {
    findingsStore.setResults([makeFinding("a1")]);
    findingsStore.setResults([makeFinding("b1"), makeFinding("b2")]);
    expect(findingsStore.getResults()).toHaveLength(2);
    expect(findingsStore.getResults()[0]!.id).toBe("b1");
  });
});
