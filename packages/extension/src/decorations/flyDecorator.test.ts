import { describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import { FlyDecorator } from "./flyDecorator";
import { mockDecorationType } from "../__mocks__/vscode";

describe("FlyDecorator", () => {
  it("instancia e cria o tipo de decoração", () => {
    const decorator = new FlyDecorator();
    expect(decorator).toBeDefined();
  });

  it("clearDecorations limpa as decorações do editor", () => {
    const decorator = new FlyDecorator();
    const fakeEditor = {
      setDecorations: vi.fn(),
    } as unknown as vscode.TextEditor;

    decorator.clearDecorations(fakeEditor);
    expect(fakeEditor.setDecorations).toHaveBeenCalledWith(mockDecorationType, []);
  });

  it("dispose descarta a decoração criada", () => {
    const decorator = new FlyDecorator();
    decorator.dispose();
    expect(mockDecorationType.dispose).toHaveBeenCalled();
  });
});
