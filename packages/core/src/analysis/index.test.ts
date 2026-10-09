import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Finding } from "../types";
import type { ReportedError } from "../logging/types";
import type { AIProvider, RawFeedback, RawFinding } from "../providers/types";
import { getProvider } from "../providers";
import {
  analyzeProject,
  applyDefensiveFilter,
  deduplicateByRange,
  isDefensiveCategory,
  TRIAGE_CRITICAL_CATEGORIES,
  MAX_FINDINGS_PER_FILE,
  FEEDBACK_SEVERITIES,
} from "./index";

class FakeProvider implements AIProvider {
  constructor(private readonly returns: RawFinding[]) {}

  async analyzeCode(
    _code: string,
    _triageFindings: Finding[],
    _fileName: string
  ): Promise<RawFinding[]> {
    return this.returns;
  }

  async generateFeedback(_finding: Finding, _code: string): Promise<RawFeedback> {
    throw new Error("FakeProvider.generateFeedback not implemented in analysis tests");
  }
}

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "flycheck-analysis-"));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

// fast-glob always returns forward slashes (/) on Windows; normalize for consistency.
function normalizePath(p: string): string {
  return p.replace(/\\/g, "/");
}

function writeFile(name: string, content: string): string {
  const filePath = join(tempDir, name);
  writeFileSync(filePath, content, "utf-8");
  return filePath;
}

// ---------------------------------------------------------------------------
// analyzeProject
// ---------------------------------------------------------------------------

describe("analyzeProject", () => {
  it("maps fake provider return to full Finding with origin 'analysis' and id", async () => {
    const filePath = writeFile("file.ts", "function f(x: unknown) { return x; }");

    const raw: RawFinding = {
      startLine: 1,
      endLine: 1,
      severity: "suggestion",
      category: "missing-validation",
      technicalDescription: "Parameter x is not validated before use",
    };

    const provider = new FakeProvider([raw]);
    const result = await analyzeProject(tempDir, [], provider);

    expect(result).toHaveLength(1);

    const f = result[0]!;
    expect(f.origin).toBe("analysis");
    expect(f.id).toHaveLength(12);
    expect(normalizePath(f.file)).toBe(normalizePath(filePath));
    expect(f.startLine).toBe(1);
    expect(f.endLine).toBe(1);
    expect(f.severity).toBe("suggestion");
    expect(f.category).toBe("missing-validation");
    expect(f.technicalDescription).toBe("Parameter x is not validated before use");
  });

  it("empty list from provider adds no findings", async () => {
    writeFile("clean.ts", "const x = 1;");
    const provider = new FakeProvider([]);
    const result = await analyzeProject(tempDir, [], provider);
    expect(result).toHaveLength(0);
  });

  it("processes multiple files and calls provider once per file", async () => {
    writeFile("a.ts", "function a() {}");
    writeFile("b.ts", "function b() {}");

    let calls = 0;
    const countingProvider: AIProvider = {
      async analyzeCode(): Promise<RawFinding[]> {
        calls++;
        return [
          {
            startLine: 1,
            endLine: 1,
            severity: "suggestion",
            category: "example",
            technicalDescription: "Example finding",
          },
        ];
      },
      async generateFeedback(): Promise<RawFeedback> {
        throw new Error("not used");
      },
    };

    const result = await analyzeProject(tempDir, [], countingProvider);
    expect(calls).toBe(2);
    expect(result).toHaveLength(2);
    expect(result.every((f) => f.origin === "analysis")).toBe(true);
    expect(result.every((f) => f.id.length === 12)).toBe(true);
  });

  it("passes only the triage findings for the correct file to the provider", async () => {
    const filePathA = normalizePath(writeFile("a.ts", "eval(x);"));
    writeFile("b.ts", "const y = 1;");

    const triageFindingA: Finding = {
      id: "abc123abc123",
      file: filePathA,
      startLine: 1,
      endLine: 1,
      severity: "critical",
      category: "dangerous-eval",
      origin: "triage",
      technicalDescription: "Use of eval with dynamic argument",
    };

    const receivedByFile: Record<string, Finding[]> = {};
    const spyProvider: AIProvider = {
      async analyzeCode(
        _code: string,
        triageFindings: Finding[],
        fileName: string
      ): Promise<RawFinding[]> {
        receivedByFile[fileName] = triageFindings;
        return [];
      },
      async generateFeedback(): Promise<RawFeedback> {
        throw new Error("not used");
      },
    };

    await analyzeProject(tempDir, [triageFindingA], spyProvider);

    expect(receivedByFile[filePathA]).toHaveLength(1);
    expect(receivedByFile[filePathA]![0]!.category).toBe("dangerous-eval");
  });

  it("reports a provider failure as an api-exception and still rethrows it", async () => {
    writeFile("app.ts", "const x = 1;");
    const events: ReportedError[] = [];

    class TimeoutProvider implements AIProvider {
      async analyzeCode(): Promise<RawFinding[]> {
        throw new Error("Request timed out after 30000ms");
      }
      async generateFeedback(): Promise<RawFeedback> {
        throw new Error("not used");
      }
    }

    await expect(
      analyzeProject(tempDir, [], new TimeoutProvider(), (event) => events.push(event))
    ).rejects.toThrow("Request timed out");

    expect(events).toHaveLength(1);
    const event = events[0] as { errorType: string; provider: string; stack?: string };
    expect(event.errorType).toBe("api-exception");
    expect(event.provider).toBe("timeout");
    expect(event.stack!.split("\n")).toHaveLength(3);
  });

  it("does not require an error reporter", async () => {
    writeFile("app.ts", "const x = 1;");

    const provider = new FakeProvider([]);
    await expect(analyzeProject(tempDir, [], provider)).resolves.toEqual([]);
  });

  it("discards finding with startLine out of bounds and reports via onError", async () => {
    writeFile("app.ts", "const x = 1;\n");
    const events: ReportedError[] = [];

    const raw: RawFinding = {
      startLine: 99,
      endLine: 99,
      severity: "critical",
      category: "something",
      technicalDescription: "Problem on nonexistent line",
    };

    const provider = new FakeProvider([raw]);
    const result = await analyzeProject(tempDir, [], provider, (e) => events.push(e));

    expect(result).toHaveLength(0);
    expect(events).toHaveLength(1);
    expect(events[0]!.errorType).toBe("api-exception");
    expect((events[0] as { message: string }).message).toMatch(/out of bounds/);
  });

  it("expands single-line finding inside multi-line statement", async () => {
    const code = "const opts = {\n  rejectUnauthorized: false,\n};\n";
    writeFile("app.js", code);

    const raw: RawFinding = {
      startLine: 2,
      endLine: 2,
      severity: "important",
      category: "tls-disabled",
      technicalDescription: "TLS validation disabled",
    };

    const provider = new FakeProvider([raw]);
    const result = await analyzeProject(tempDir, [], provider);

    expect(result).toHaveLength(1);
    const f = result[0]!;
    expect(f.startLine).toBe(1);
    expect(f.endLine).toBe(3);
  });

  it("deduplicates findings that expand to the same block, keeping higher severity", async () => {
    const code = "const opts = {\n  hostname: 'x',\n  rejectUnauthorized: false,\n};\n";
    writeFile("app.js", code);

    const raw: RawFinding[] = [
      {
        startLine: 2,
        endLine: 2,
        severity: "suggestion",
        category: "tls-disabled",
        technicalDescription: "Low severity description",
      },
      {
        startLine: 3,
        endLine: 3,
        severity: "important",
        category: "tls-disabled",
        technicalDescription: "Higher severity description",
      },
    ];

    const provider = new FakeProvider(raw);
    const result = await analyzeProject(tempDir, [], provider);

    expect(result).toHaveLength(1);
    expect(result[0]!.severity).toBe("important");
    expect(result[0]!.technicalDescription).toBe("Higher severity description");
  });

  it("generates unique ids for findings on different lines", async () => {
    writeFile("app.ts", "eval(x);\neval(y);");

    const raw: RawFinding[] = [
      {
        startLine: 1,
        endLine: 1,
        severity: "critical",
        category: "dangerous-eval",
        technicalDescription: "eval on line 1",
      },
      {
        startLine: 2,
        endLine: 2,
        severity: "critical",
        category: "dangerous-eval",
        technicalDescription: "eval on line 2",
      },
    ];

    const provider = new FakeProvider(raw);
    const result = await analyzeProject(tempDir, [], provider);

    expect(result).toHaveLength(2);
    const ids = result.map((f) => f.id);
    expect(new Set(ids).size).toBe(2);
  });

  it("caps critical/important at MAX_FINDINGS_PER_FILE per file; suggestions are uncapped", async () => {
    const code = Array.from({ length: 10 }, (_, i) => `const x${i} = ${i};`).join("\n");
    writeFile("app.ts", code);

    const raw: RawFinding[] = [
      {
        startLine: 1,
        endLine: 1,
        severity: "suggestion",
        category: "cat",
        technicalDescription: "s1",
      },
      {
        startLine: 2,
        endLine: 2,
        severity: "important",
        category: "cat",
        technicalDescription: "s2",
      },
      {
        startLine: 3,
        endLine: 3,
        severity: "critical",
        category: "cat",
        technicalDescription: "s3",
      },
      {
        startLine: 4,
        endLine: 4,
        severity: "important",
        category: "cat",
        technicalDescription: "s4",
      },
    ];

    const provider = new FakeProvider(raw);
    const result = await analyzeProject(tempDir, [], provider);

    // critical/important capped at MAX_FINDINGS_PER_FILE; suggestion stays
    const critImp = result.filter((f) => f.severity !== "suggestion");
    expect(critImp.length).toBeLessThanOrEqual(MAX_FINDINGS_PER_FILE);
    // s3 (critical) must survive the cap
    expect(result.some((f) => f.technicalDescription === "s3")).toBe(true);
    // s1 (suggestion) is now kept (not counted against the cap)
    expect(result.some((f) => f.technicalDescription === "s1")).toBe(true);
  });

  it("FEEDBACK_SEVERITIES does not include suggestion", () => {
    expect(FEEDBACK_SEVERITIES.has("critical")).toBe(true);
    expect(FEEDBACK_SEVERITIES.has("important")).toBe(true);
    expect(FEEDBACK_SEVERITIES.has("suggestion")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// applyDefensiveFilter / isDefensiveCategory
// ---------------------------------------------------------------------------

function makeAnalysisFinding(
  file: string,
  category: string,
  severity: Finding["severity"],
  startLine: number,
  endLine: number = startLine
): Finding {
  return {
    id: `${category}-${startLine}`,
    file,
    startLine,
    endLine,
    severity,
    category,
    origin: "analysis",
    technicalDescription: `desc for ${category}`,
  };
}

function makeTriageFinding(file: string, startLine: number, endLine: number = startLine): Finding {
  return {
    id: `triage-${startLine}`,
    file,
    startLine,
    endLine,
    severity: "critical",
    category: "sql-injection",
    origin: "triage",
    technicalDescription: "triage finding",
  };
}

describe("isDefensiveCategory", () => {
  it("matches exact entries in DEFENSIVE_CATEGORIES", () => {
    expect(isDefensiveCategory("missing-validation")).toBe(true);
    expect(isDefensiveCategory("unhandled-error")).toBe(true);
    expect(isDefensiveCategory("unsafe-data-access")).toBe(true);
  });

  it("matches via prefix patterns for variants not in the exact list", () => {
    expect(isDefensiveCategory("missing-something-new")).toBe(true);
    expect(isDefensiveCategory("unhandled-promise-error")).toBe(true);
    expect(isDefensiveCategory("unsafe-data-mutation")).toBe(true);
  });

  it("does not match security/correctness categories", () => {
    expect(isDefensiveCategory("sql-injection")).toBe(false);
    expect(isDefensiveCategory("dangerous-eval")).toBe(false);
    expect(isDefensiveCategory("exposed-secret")).toBe(false);
    expect(isDefensiveCategory("business-logic-flaw")).toBe(false);
  });
});

describe("applyDefensiveFilter", () => {
  const FILE = "/workspace/app.ts";

  it("downgrades defensive-category finding to suggestion when no triage overlaps", () => {
    const f = makeAnalysisFinding(FILE, "missing-validation", "important", 5);
    const { findings, downgradedByCategory } = applyDefensiveFilter([f], []);

    expect(findings).toHaveLength(1);
    expect(findings[0]!.severity).toBe("suggestion");
    expect(downgradedByCategory.get("missing-validation")).toBe(1);
  });

  it("keeps severity when a triage finding overlaps on the same file", () => {
    const f = makeAnalysisFinding(FILE, "missing-validation", "important", 5, 7);
    const t = makeTriageFinding(FILE, 6);
    const { findings, downgradedByCategory } = applyDefensiveFilter([f], [t]);

    expect(findings[0]!.severity).toBe("important");
    expect(downgradedByCategory.size).toBe(0);
  });

  it("does not downgrade when triage is in a different file", () => {
    const f = makeAnalysisFinding(FILE, "missing-error-handling", "important", 3);
    const t = makeTriageFinding("/workspace/other.ts", 3);
    const { findings } = applyDefensiveFilter([f], [t]);

    expect(findings[0]!.severity).toBe("suggestion");
  });

  it("does not modify non-defensive categories", () => {
    const f = makeAnalysisFinding(FILE, "sql-injection", "critical", 10);
    const { findings, downgradedByCategory } = applyDefensiveFilter([f], []);

    expect(findings[0]!.severity).toBe("critical");
    expect(downgradedByCategory.size).toBe(0);
  });

  it("counts multiple downgrades per category", () => {
    const f1 = makeAnalysisFinding(FILE, "missing-null-check", "important", 1);
    const f2 = makeAnalysisFinding(FILE, "missing-null-check", "important", 2);
    const { downgradedByCategory } = applyDefensiveFilter([f1, f2], []);

    expect(downgradedByCategory.get("missing-null-check")).toBe(2);
  });

  it("matches defensive prefix (unhandled-*) for a category not in exact list", () => {
    const f = makeAnalysisFinding(FILE, "unhandled-new-variant", "important", 8);
    const { findings } = applyDefensiveFilter([f], []);

    expect(findings[0]!.severity).toBe("suggestion");
  });

  it("matches new prefixes: unconfigured-*, resource-leak*, incomplete-*, data-corruption-*", () => {
    const cases = [
      "unconfigured-timeout",
      "resource-leak",
      "resource-leak-in-loop",
      "incomplete-validation",
      "data-corruption-on-error",
    ];
    for (const category of cases) {
      expect(isDefensiveCategory(category), `expected ${category} to be defensive`).toBe(true);
    }
  });

  it("caps critical finding outside TRIAGE_CRITICAL_CATEGORIES to important", () => {
    const f = makeAnalysisFinding(FILE, "business-logic-flaw", "critical", 10);
    const { findings, cappedCriticalByCategory } = applyDefensiveFilter([f], []);

    expect(findings[0]!.severity).toBe("important");
    expect(cappedCriticalByCategory.get("business-logic-flaw")).toBe(1);
  });

  it("does not cap critical in a triage category (dangerous-eval stays critical)", () => {
    const f = makeAnalysisFinding(FILE, "dangerous-eval", "critical", 5);
    const { findings, cappedCriticalByCategory } = applyDefensiveFilter([f], []);

    expect(findings[0]!.severity).toBe("critical");
    expect(cappedCriticalByCategory.size).toBe(0);
  });

  it("TRIAGE_CRITICAL_CATEGORIES covers the 5 triage patterns", () => {
    for (const cat of [
      "dangerous-eval",
      "sql-injection",
      "exposed-secret",
      "tls-disabled",
      "unsafe-innerHTML",
    ]) {
      expect(
        TRIAGE_CRITICAL_CATEGORIES.has(cat),
        `${cat} should be in TRIAGE_CRITICAL_CATEGORIES`
      ).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// deduplicateByRange
// ---------------------------------------------------------------------------

function makeFinding(
  file: string,
  origin: Finding["origin"],
  severity: Finding["severity"],
  startLine: number,
  endLine: number = startLine
): Finding {
  return {
    id: `${origin}-${startLine}`,
    file,
    startLine,
    endLine,
    severity,
    category: "example",
    origin,
    technicalDescription: "desc",
  };
}

describe("deduplicateByRange", () => {
  const FILE = "/workspace/app.ts";

  it("merges three overlapping findings on the same line into one, keeping highest severity", () => {
    const f1 = makeFinding(FILE, "triage", "suggestion", 5);
    const f2 = makeFinding(FILE, "analysis", "important", 5);
    const f3 = makeFinding(FILE, "analysis", "critical", 5);
    const result = deduplicateByRange([f1, f2, f3]);

    expect(result).toHaveLength(1);
    expect(result[0]!.severity).toBe("critical");
  });

  it("does not merge disjoint ranges", () => {
    const f1 = makeFinding(FILE, "triage", "critical", 1, 3);
    const f2 = makeFinding(FILE, "analysis", "important", 5, 7);
    const result = deduplicateByRange([f1, f2]);

    expect(result).toHaveLength(2);
  });

  it("prefers triage over analysis on severity tie", () => {
    const triage = makeFinding(FILE, "triage", "important", 5);
    const analysis = makeFinding(FILE, "analysis", "important", 5);
    const result = deduplicateByRange([analysis, triage]);

    expect(result).toHaveLength(1);
    expect(result[0]!.origin).toBe("triage");
  });

  it("keeps findings in different files separate", () => {
    const a = makeFinding("/workspace/a.ts", "triage", "critical", 1);
    const b = makeFinding("/workspace/b.ts", "triage", "critical", 1);
    const result = deduplicateByRange([a, b]);

    expect(result).toHaveLength(2);
  });

  it("adjacent ranges that share an endpoint are merged (startLine <= endLine)", () => {
    // f1 ends at 5, f2 starts at 5 — they overlap at line 5
    const f1 = makeFinding(FILE, "analysis", "suggestion", 1, 5);
    const f2 = makeFinding(FILE, "analysis", "important", 5, 8);
    const result = deduplicateByRange([f1, f2]);

    expect(result).toHaveLength(1);
    expect(result[0]!.severity).toBe("important");
  });
});

// ---------------------------------------------------------------------------
// getProvider
// ---------------------------------------------------------------------------

describe("getProvider", () => {
  it("getProvider('anthropic') returns an AIProvider instance", () => {
    const provider = getProvider("anthropic");
    expect(provider).toBeDefined();
    expect(typeof provider.analyzeCode).toBe("function");
  });

  it("getProvider('openai') returns instance but throws TODO when analyzeCode is called", async () => {
    const provider = getProvider("openai");
    expect(provider).toBeDefined();
    await expect(provider.analyzeCode("", [], "test.ts")).rejects.toThrow("TODO");
  });

  it("getProvider('google') returns instance but throws TODO when analyzeCode is called", async () => {
    const provider = getProvider("google");
    expect(provider).toBeDefined();
    await expect(provider.analyzeCode("", [], "test.ts")).rejects.toThrow("TODO");
  });

  it("getProvider('openai') throws TODO when generateFeedback is called", async () => {
    const provider = getProvider("openai");
    const stub: Finding = {
      id: "x",
      file: "f.ts",
      startLine: 1,
      endLine: 1,
      severity: "suggestion",
      category: "c",
      origin: "triage",
      technicalDescription: "d",
    };
    await expect(provider.generateFeedback(stub, "", "pt-BR")).rejects.toThrow("TODO");
  });

  it("getProvider('google') throws TODO when generateFeedback is called", async () => {
    const provider = getProvider("google");
    const stub: Finding = {
      id: "x",
      file: "f.ts",
      startLine: 1,
      endLine: 1,
      severity: "suggestion",
      category: "c",
      origin: "triage",
      technicalDescription: "d",
    };
    await expect(provider.generateFeedback(stub, "", "pt-BR")).rejects.toThrow("TODO");
  });
});
