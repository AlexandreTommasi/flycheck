import { beforeEach, describe, expect, it } from "vitest";
import * as vscode from "vscode";
import type { Finding, EducationalFeedback } from "@flycheck/core";
import { findingsStore, resolveToUri } from "./findingsStore";

function makeFinding(
  file: string,
  id: string,
  severity: Finding["severity"] = "critical"
): Finding {
  return {
    id,
    file,
    startLine: 1,
    endLine: 3,
    severity,
    category: "exposed-secret",
    origin: "triage",
    technicalDescription: "test finding",
  };
}

function makeFeedback(findingId: string): EducationalFeedback {
  return {
    findingId,
    flySpeech: "Ei, achei algo!",
    socraticQuestion: "O que acontece se...?",
    suggestedFix: "Use variáveis de ambiente.",
  };
}

describe("resolveToUri", () => {
  it("resolves relative path against workspaceRoot", () => {
    const uri = resolveToUri("src/app.ts", "/project");
    expect(uri.toString()).toContain("src/app.ts");
  });

  it("uses absolute path as-is", () => {
    const uri = resolveToUri("/absolute/path/file.ts", "/project");
    expect(uri.toString()).toContain("absolute/path/file.ts");
  });

  it("normalizes Windows backslashes in the resulting URI string", () => {
    const uri = resolveToUri("src\\app.ts", "C:\\project");
    expect(uri.toString()).not.toContain("\\");
  });
});

describe("findingsStore", () => {
  beforeEach(() => findingsStore.clearAll());

  it("setResults populates store and fires onDidChange", () => {
    const fired: vscode.Uri[][] = [];
    findingsStore.onDidChange((uris) => fired.push(uris));

    findingsStore.setResults([makeFinding("src/app.ts", "abc")], [makeFeedback("abc")], "/project");

    expect(findingsStore.getAllFiles()).toHaveLength(1);
    expect(fired).toHaveLength(1);
    expect(fired[0]).toHaveLength(1);
  });

  it("getForFile returns findings and feedbacks for a URI", () => {
    findingsStore.setResults([makeFinding("src/app.ts", "abc")], [makeFeedback("abc")], "/project");
    const uri = resolveToUri("src/app.ts", "/project");
    const entry = findingsStore.getForFile(uri);
    expect(entry?.findings).toHaveLength(1);
    expect(entry?.feedbacks.get("abc")).toBeDefined();
  });

  it("getForFile returns undefined for a URI with no findings", () => {
    expect(findingsStore.getForFile(resolveToUri("src/unknown.ts", "/project"))).toBeUndefined();
  });

  it("setResults groups multiple findings from the same file", () => {
    findingsStore.setResults(
      [makeFinding("src/app.ts", "id1"), makeFinding("src/app.ts", "id2")],
      [],
      "/project"
    );
    const uri = resolveToUri("src/app.ts", "/project");
    expect(findingsStore.getForFile(uri)?.findings).toHaveLength(2);
    expect(findingsStore.getAllFiles()).toHaveLength(1);
  });

  it("clearFile removes one file and fires onDidChange", () => {
    findingsStore.setResults(
      [makeFinding("src/a.ts", "aaa"), makeFinding("src/b.ts", "bbb")],
      [],
      "/project"
    );
    const fired: vscode.Uri[][] = [];
    findingsStore.onDidChange((uris) => fired.push(uris));

    findingsStore.clearFile(resolveToUri("src/a.ts", "/project"));

    expect(findingsStore.getAllFiles()).toHaveLength(1);
    expect(fired).toHaveLength(1);
  });

  it("clearFile does not fire event for unknown URI", () => {
    const fired: vscode.Uri[][] = [];
    findingsStore.onDidChange((uris) => fired.push(uris));
    findingsStore.clearFile(resolveToUri("src/unknown.ts", "/project"));
    expect(fired).toHaveLength(0);
  });

  it("clearAll empties the store and fires onDidChange", () => {
    findingsStore.setResults([makeFinding("src/app.ts", "abc")], [], "/project");
    const fired: vscode.Uri[][] = [];
    findingsStore.onDidChange((uris) => fired.push(uris));

    findingsStore.clearAll();

    expect(findingsStore.getAllFiles()).toHaveLength(0);
    expect(fired).toHaveLength(1);
  });
});
