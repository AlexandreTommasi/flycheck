import { describe, expect, it } from "vitest";
import { expandToBlock, deduplicateFindings } from "./expandToBlock";
import type { Finding } from "../types";

// ---------------------------------------------------------------------------
// expandToBlock
// ---------------------------------------------------------------------------

describe("expandToBlock", () => {
  it("expands inner object property to enclosing VariableDeclaration", () => {
    const code = ["const opts = {", "  hostname: 'x',", "  rejectUnauthorized: false,", "};"].join(
      "\n"
    );
    // secretlint / AST reports the property on line 3; we want the whole const
    expect(expandToBlock(code, 3, 3)).toEqual({ startLine: 1, endLine: 4 });
  });

  it("expands secret on second line of multi-line const to full declaration", () => {
    const code = ["const KEY =", '  "sk-ant-secret";'].join("\n");
    // secretlint reports line 2 (the string value); we want lines 1-2
    expect(expandToBlock(code, 2, 2)).toEqual({ startLine: 1, endLine: 2 });
  });

  it("function header line expands to the whole FunctionDeclaration", () => {
    const code = ["function foo(x) {", "  return x;", "}"].join("\n");
    // problem at the signature (line 1); should expand to the whole function
    expect(expandToBlock(code, 1, 1)).toEqual({ startLine: 1, endLine: 3 });
  });

  it("returns original when enclosing block exceeds maxLines", () => {
    const lines = [
      "function big() {",
      ...Array.from({ length: 30 }, (_, i) => `  const x${i} = ${i};`),
      "}",
    ];
    const code = lines.join("\n");
    // line 2 is inside big() which spans 32 lines; maxLines: 10 → fall back
    expect(expandToBlock(code, 2, 2, { maxLines: 10 })).toEqual({ startLine: 2, endLine: 2 });
  });

  it("returns original when file has syntax errors", () => {
    const code = "{{ invalid syntax %%%";
    expect(expandToBlock(code, 1, 1)).toEqual({ startLine: 1, endLine: 1 });
  });

  it("clamps startLine beyond totalLines to the last line", () => {
    const code = "const x = 1;\nconst y = 2;"; // 2 lines
    expect(expandToBlock(code, 99, 150)).toEqual({ startLine: 2, endLine: 2 });
  });

  it("parses TypeScript type annotations without falling back (.ts)", () => {
    const code = "const x: string = eval(y);";
    // VariableDeclaration at L1; TypeScript parser needed for ': string'
    const result = expandToBlock(code, 1, 1, { fileName: "file.ts" });
    expect(result).toEqual({ startLine: 1, endLine: 1 });
  });

  it("parses JSX and expands to enclosing statement (.jsx)", () => {
    const code = [
      "function App() {",
      "  return (",
      "    <div",
      "      dangerouslySetInnerHTML={{ __html: html }}",
      "    />",
      "  );",
      "}",
    ].join("\n");
    // line 4 (JSX attribute) should expand to at least the ReturnStatement
    const result = expandToBlock(code, 4, 4, { fileName: "app.jsx" });
    expect(result.startLine).toBeLessThan(4);
    expect(result.endLine).toBeGreaterThan(4);
  });
});

// ---------------------------------------------------------------------------
// deduplicateFindings
// ---------------------------------------------------------------------------

function makeFinding(
  overrides: Partial<Finding> & { id: string; severity: Finding["severity"] }
): Finding {
  return {
    file: "f.ts",
    startLine: 1,
    endLine: 1,
    category: "test",
    origin: "triage",
    technicalDescription: "desc",
    ...overrides,
  };
}

describe("deduplicateFindings", () => {
  it("returns all findings when all ids are unique", () => {
    const findings = [
      makeFinding({ id: "aaa", severity: "critical" }),
      makeFinding({ id: "bbb", severity: "important" }),
    ];
    expect(deduplicateFindings(findings)).toHaveLength(2);
  });

  it("keeps higher-severity finding when ids collide", () => {
    const findings = [
      makeFinding({ id: "dup", severity: "important", technicalDescription: "low" }),
      makeFinding({ id: "dup", severity: "critical", technicalDescription: "high" }),
    ];
    const result = deduplicateFindings(findings);
    expect(result).toHaveLength(1);
    expect(result[0]!.severity).toBe("critical");
    expect(result[0]!.technicalDescription).toBe("high");
  });

  it("keeps existing when new duplicate has lower severity", () => {
    const findings = [
      makeFinding({ id: "dup", severity: "critical", technicalDescription: "critical one" }),
      makeFinding({ id: "dup", severity: "important", technicalDescription: "less severe one" }),
    ];
    const result = deduplicateFindings(findings);
    expect(result).toHaveLength(1);
    expect(result[0]!.severity).toBe("critical");
    expect(result[0]!.technicalDescription).toBe("critical one");
  });

  it("returns empty list for empty input", () => {
    expect(deduplicateFindings([])).toHaveLength(0);
  });
});
