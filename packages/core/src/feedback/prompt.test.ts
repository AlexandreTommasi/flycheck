import { describe, expect, it } from "vitest";
import type { Finding } from "../types";
import {
  FEEDBACK_SYSTEM_PROMPT,
  buildFeedbackPrompt,
  buildFeedbackUserContent,
  extractCodeContext,
} from "./prompt";

function makeLines(n: number): string {
  return Array.from({ length: n }, (_, i) => `const line${i + 1} = ${i + 1};`).join("\n");
}

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "abc123abc123",
    file: "/project/app.ts",
    startLine: 50,
    endLine: 52,
    severity: "important",
    category: "missing-validation",
    origin: "analysis",
    technicalDescription: "Input not validated",
    ...overrides,
  };
}

// ── extractCodeContext ──────────────────────────────────────────────────────

describe("extractCodeContext", () => {
  it("returns all lines with numbers for a short file (≤ 40 lines)", () => {
    const code = makeLines(10);
    const result = extractCodeContext(code, 3, 5);

    expect(result).toContain("1 | ");
    expect(result).toContain("10 | ");
    // all 10 lines present
    expect(result.split("\n")).toHaveLength(10);
  });

  it("prefixes every line with its 1-based line number", () => {
    const code = "alpha\nbeta\ngamma";
    const result = extractCodeContext(code, 1, 3);

    expect(result).toMatch(/^1 \| alpha/m);
    expect(result).toMatch(/^2 \| beta/m);
    expect(result).toMatch(/^3 \| gamma/m);
  });

  it("returns only the block + context lines for a long file (> 40 lines)", () => {
    const code = makeLines(100);
    const result = extractCodeContext(code, 50, 52);

    // Block lines must be present
    expect(result).toContain("50 | ");
    expect(result).toContain("51 | ");
    expect(result).toContain("52 | ");

    // Context boundary lines must be present (5 before and after)
    expect(result).toContain("45 | ");
    expect(result).toContain("57 | ");

    // Distant lines must NOT be present (use regex to match start-of-line only)
    expect(result).not.toMatch(/^1 \| /m);
    expect(result).not.toMatch(/^100 \| /m);
  });

  it("does not include lines before line 1 when finding is near the top", () => {
    const code = makeLines(100);
    const result = extractCodeContext(code, 2, 3);

    expect(result).toContain("1 | ");
    expect(result).not.toContain("0 | ");
  });

  it("does not include lines past the last line when finding is near the bottom", () => {
    const code = makeLines(100);
    const result = extractCodeContext(code, 98, 99);

    expect(result).toContain("100 | ");
    // Should not have 101 or beyond
    const lineNumbers = [...result.matchAll(/^(\d+) \|/gm)].map((m) => Number(m[1]));
    expect(Math.max(...lineNumbers)).toBe(100);
  });
});

// ── buildFeedbackUserContent (dynamic part sent to the model) ───────────────

describe("buildFeedbackUserContent — code block in user message", () => {
  it("includes the block lines for a finding in a long file", () => {
    const code = makeLines(100);
    const finding = makeFinding({ startLine: 50, endLine: 52 });
    const content = buildFeedbackUserContent(finding, code);

    expect(content).toContain("50 | ");
    expect(content).toContain("52 | ");
  });

  it("does not include lines distant from the finding in a long file", () => {
    const code = makeLines(100);
    const finding = makeFinding({ startLine: 50, endLine: 52 });
    const content = buildFeedbackUserContent(finding, code);

    expect(content).not.toMatch(/^1 \| /m);
    expect(content).not.toMatch(/^100 \| /m);
  });

  it("includes all lines for a short file (≤ 40 lines)", () => {
    const code = makeLines(20);
    const finding = makeFinding({ startLine: 10, endLine: 12 });
    const content = buildFeedbackUserContent(finding, code);

    expect(content).toContain("1 | ");
    expect(content).toContain("20 | ");
  });
});

// ── buildFeedbackPrompt (combined, used in tests and fallback) ───────────────

describe("buildFeedbackPrompt — combined prompt", () => {
  it("combines system prompt and user content", () => {
    const code = makeLines(100);
    const finding = makeFinding({ startLine: 50, endLine: 52 });
    const prompt = buildFeedbackPrompt(finding, code);

    // Dynamic content present
    expect(prompt).toContain("50 | ");
    // Static instruction present
    expect(prompt).toContain("provide_feedback");
  });
});

// ── FEEDBACK_SYSTEM_PROMPT — static constraints ─────────────────────────────

describe("FEEDBACK_SYSTEM_PROMPT — static constraints", () => {
  it("instructs the model not to cite line numbers", () => {
    expect(FEEDBACK_SYSTEM_PROMPT).toContain("Não cite números de linha");
  });
});
