import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Finding, EducationalFeedback } from "@flycheck/core";
import * as vscode from "vscode";
import { FlyCodeLensProvider } from "./flyCodeLens";
import { findingsStore } from "../store/findingsStore";

const makeFinding = (overrides: Partial<Finding> = {}): Finding => ({
  id: "f-lens-1",
  file: "/project/app.ts",
  startLine: 10,
  endLine: 15,
  severity: "critical",
  category: "dangerous-eval",
  origin: "triage",
  technicalDescription: "Uso perigoso de eval()",
  ...overrides,
});

describe("FlyCodeLensProvider", () => {
  beforeEach(() => {
    findingsStore.clearAll();
  });

  it("retorna lista vazia quando o arquivo não possui achados", () => {
    const provider = new FlyCodeLensProvider();
    const doc = {
      uri: vscode.Uri.file("/project/clean.ts"),
      lineCount: 50,
    } as unknown as vscode.TextDocument;

    const lenses = provider.provideCodeLenses(doc);
    expect(lenses).toEqual([]);
    provider.dispose();
  });

  it("gera CodeLens na primeira linha do bloco com comando flycheck.showFeedback", () => {
    const finding = makeFinding({ startLine: 10, endLine: 15 });
    const feedback: EducationalFeedback = {
      findingId: finding.id,
      flySpeech: "Pousei aqui por causa do eval",
      socraticQuestion: "Por que eval é perigoso?",
      suggestedFix: "Use JSON.parse",
    };

    const docUri = vscode.Uri.file(finding.file);
    findingsStore.setResults([finding], [feedback], "/project");

    const provider = new FlyCodeLensProvider();
    const doc = {
      uri: docUri,
      lineCount: 100,
    } as unknown as vscode.TextDocument;

    const lenses = provider.provideCodeLenses(doc);
    expect(lenses).toHaveLength(1);

    const lens = lenses[0]!;
    // Linha 10 (1-indexed) vira linha 9 (0-indexed) no CodeLens Range
    expect(lens.range.start.line).toBe(9);
    expect(lens.command).toEqual({
      title: "🪰 FlyCheck: ver explicação da mosca",
      command: "flycheck.showFeedback",
      arguments: [finding, feedback, docUri],
    });

    provider.dispose();
  });

  it("dispara onDidChangeCodeLenses quando o findingsStore é atualizado", () => {
    const provider = new FlyCodeLensProvider();
    const listener = vi.fn();
    provider.onDidChangeCodeLenses(listener);

    findingsStore.setResults([makeFinding()], [], "/project");
    expect(listener).toHaveBeenCalledTimes(1);

    findingsStore.clearAll();
    expect(listener).toHaveBeenCalledTimes(2);

    provider.dispose();
  });
});
