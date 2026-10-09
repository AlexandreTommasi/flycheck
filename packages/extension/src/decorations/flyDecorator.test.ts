import { beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import { FlyDecorator, toEditorRange } from "./flyDecorator";
import { findingsStore } from "../store/findingsStore";

const EXT_URI = vscode.Uri.file("/ext");

describe("toEditorRange", () => {
  it("converts 1-based to 0-based", () => {
    const r = toEditorRange(3, 5, 100);
    expect(r.start.line).toBe(2);
    expect(r.end.line).toBe(4);
  });

  it("clamps end to document last line (lineCount - 1)", () => {
    const r = toEditorRange(3, 20, 10);
    expect(r.end.line).toBe(9);
  });

  it("clamps start to 0 when startLine is 0", () => {
    expect(toEditorRange(0, 2, 10).start.line).toBe(0);
  });

  it("clamps start to 0 when startLine is negative", () => {
    expect(toEditorRange(-5, 2, 10).start.line).toBe(0);
  });

  it("clamps both to last line when startLine exceeds lineCount", () => {
    const r = toEditorRange(50, 55, 10);
    expect(r.start.line).toBe(9);
    expect(r.end.line).toBe(9);
  });

  it("end is always >= start after clamping", () => {
    const r = toEditorRange(5, 3, 10);
    expect(r.end.line).toBeGreaterThanOrEqual(r.start.line);
  });
});

describe("FlyDecorator", () => {
  beforeEach(() => {
    findingsStore.clearAll();
    vi.clearAllMocks();
  });

  it("creates four decoration types on construction (3 blocks + 1 gutter icon)", () => {
    const dec = new FlyDecorator(EXT_URI);
    expect(vscode.window.createTextEditorDecorationType).toHaveBeenCalledTimes(4);
    dec.dispose();
  });

  it("clearDecorations calls setDecorations four times on the editor", () => {
    const dec = new FlyDecorator(EXT_URI);
    const editor = { setDecorations: vi.fn() } as unknown as vscode.TextEditor;
    dec.clearDecorations(editor);
    expect(editor.setDecorations).toHaveBeenCalledTimes(4);
    dec.dispose();
  });

  it("dispose releases all subscriptions without throwing", () => {
    const dec = new FlyDecorator(EXT_URI);
    expect(() => dec.dispose()).not.toThrow();
  });
});
