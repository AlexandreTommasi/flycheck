import { beforeEach, describe, expect, it } from "vitest";
import * as vscode from "vscode";
import type { Finding } from "@flycheck/core";
import { findingsStore, resolveToUri } from "../store/findingsStore";
import { FlyFileDecorationProvider } from "./flyFileDecoration";

function makeFinding(file: string, id: string, severity: Finding["severity"]): Finding {
  return {
    id,
    file,
    startLine: 1,
    endLine: 2,
    severity,
    category: "exposed-secret",
    origin: "triage",
    technicalDescription: "test",
  };
}

const ROOT = "/project";

describe("FlyFileDecorationProvider", () => {
  beforeEach(() => findingsStore.clearAll());

  it("returns undefined for a file with no findings", () => {
    const provider = new FlyFileDecorationProvider();
    const uri = vscode.Uri.file("/project/src/clean.ts");
    expect(provider.provideFileDecoration(uri)).toBeUndefined();
    provider.dispose();
  });

  it("returns badge '1' for one finding", () => {
    findingsStore.setResults([makeFinding("src/app.ts", "id1", "critical")], [], ROOT);
    const provider = new FlyFileDecorationProvider();
    const uri = resolveToUri("src/app.ts", ROOT);
    expect(provider.provideFileDecoration(uri)?.badge).toBe("1");
    provider.dispose();
  });

  it("caps badge at '9+' for more than 9 findings", () => {
    const findings = Array.from({ length: 10 }, (_, i) =>
      makeFinding("src/app.ts", `id${i}`, "suggestion")
    );
    findingsStore.setResults(findings, [], ROOT);
    const provider = new FlyFileDecorationProvider();
    const uri = resolveToUri("src/app.ts", ROOT);
    expect(provider.provideFileDecoration(uri)?.badge).toBe("9+");
    provider.dispose();
  });

  it("uses critical color when any finding is critical", () => {
    findingsStore.setResults(
      [makeFinding("src/app.ts", "a", "suggestion"), makeFinding("src/app.ts", "b", "critical")],
      [],
      ROOT
    );
    const provider = new FlyFileDecorationProvider();
    const uri = resolveToUri("src/app.ts", ROOT);
    const color = provider.provideFileDecoration(uri)?.color as vscode.ThemeColor;
    expect(color.id).toContain("critical");
    provider.dispose();
  });

  it("uses important color for important+suggestion mix (no critical)", () => {
    findingsStore.setResults(
      [makeFinding("src/app.ts", "a", "suggestion"), makeFinding("src/app.ts", "b", "important")],
      [],
      ROOT
    );
    const provider = new FlyFileDecorationProvider();
    const uri = resolveToUri("src/app.ts", ROOT);
    const color = provider.provideFileDecoration(uri)?.color as vscode.ThemeColor;
    expect(color.id).toContain("important");
    provider.dispose();
  });

  it("tooltip contains the finding count", () => {
    findingsStore.setResults([makeFinding("src/app.ts", "id1", "critical")], [], ROOT);
    const provider = new FlyFileDecorationProvider();
    const uri = resolveToUri("src/app.ts", ROOT);
    expect(provider.provideFileDecoration(uri)?.tooltip).toContain("1");
    provider.dispose();
  });

  it("fires onDidChangeFileDecorations when the store changes", () => {
    const provider = new FlyFileDecorationProvider();
    const fired: Array<vscode.Uri | vscode.Uri[]> = [];
    provider.onDidChangeFileDecorations((e) => fired.push(e));

    findingsStore.setResults([makeFinding("src/app.ts", "id1", "critical")], [], ROOT);

    expect(fired).toHaveLength(1);
    provider.dispose();
  });
});
