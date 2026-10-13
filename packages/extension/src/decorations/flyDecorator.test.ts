import { beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import { FlyDecorator, buildBalloonText, toEditorRange } from "./flyDecorator";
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

describe("buildBalloonText", () => {
  it("chave Anthropic — strips prefix, truncates at word boundary", () => {
    const text = buildBalloonText(
      { category: "exposed-secret", severity: "critical" },
      {
        flySpeech:
          "Pousei aqui porque encontrei uma chave de API da Anthropic exposta diretamente no código-fonte.",
      }
    );
    expect(text).toBe("🪰 Encontrei uma chave de API da Anthropic exposta diretamente no…");
  });

  it("eval com analogia — corta no primeiro ' — ', descarta a parte após", () => {
    const text = buildBalloonText(
      { category: "dangerous-eval", severity: "critical" },
      {
        flySpeech:
          "Pousei aqui porque esse eval executa qualquer texto como código — como dar a um estranho a chave da sua casa",
      }
    );
    expect(text).toBe("🪰 Esse eval executa qualquer texto como código");
  });

  it("texto longo sem pontuação — trunca na última palavra antes do limite", () => {
    const text = buildBalloonText(
      { category: "tls-disabled", severity: "important" },
      {
        flySpeech:
          "O código abre uma porta de rede sem autenticação para qualquer cliente que se conectar",
      }
    );
    expect(text).toBe("🪰 O código abre uma porta de rede sem autenticação para qualquer…");
  });

  it("só o prefixo — fallback para categoria e severidade em português", () => {
    const text = buildBalloonText(
      { category: "exposed-secret", severity: "critical" },
      { flySpeech: "Pousei aqui porque " }
    );
    expect(text).toContain("exposed-secret");
    expect(text).toContain("crítico");
    expect(text.startsWith("🪰")).toBe(true);
  });

  it("flySpeech vazia — fallback para categoria e severidade em português", () => {
    const text = buildBalloonText(
      { category: "sql-injection", severity: "important" },
      { flySpeech: "" }
    );
    expect(text).toContain("sql-injection");
    expect(text).toContain("importante");
    expect(text.startsWith("🪰")).toBe(true);
  });
});

describe("FlyDecorator", () => {
  beforeEach(() => {
    findingsStore.clearAll();
    vi.clearAllMocks();
  });

  it("creates seven decoration types on construction (3 blocks + 1 gutter icon + 3 bubbles)", () => {
    const dec = new FlyDecorator(EXT_URI);
    expect(vscode.window.createTextEditorDecorationType).toHaveBeenCalledTimes(7);
    dec.dispose();
  });

  it("clearDecorations calls setDecorations seven times on the editor", () => {
    const dec = new FlyDecorator(EXT_URI);
    const editor = { setDecorations: vi.fn() } as unknown as vscode.TextEditor;
    dec.clearDecorations(editor);
    expect(editor.setDecorations).toHaveBeenCalledTimes(7);
    dec.dispose();
  });

  it("dispose releases all subscriptions without throwing", () => {
    const dec = new FlyDecorator(EXT_URI);
    expect(() => dec.dispose()).not.toThrow();
  });
});
