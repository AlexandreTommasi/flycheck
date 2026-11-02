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
  postProcessFindings,
  isDefensiveCategory,
  TRIAGE_CRITICAL_CATEGORIES,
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
      severity: "important",
      category: "business-logic-flaw",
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
    expect(f.severity).toBe("important");
    expect(f.category).toBe("business-logic-flaw");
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
            severity: "important",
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
        severity: "important",
        category: "tls-disabled",
        technicalDescription: "Lower priority description",
      },
      {
        startLine: 3,
        endLine: 3,
        severity: "critical",
        category: "tls-disabled",
        technicalDescription: "Higher severity description",
      },
    ];

    const provider = new FakeProvider(raw);
    const result = await analyzeProject(tempDir, [], provider);

    expect(result).toHaveLength(1);
    expect(result[0]!.severity).toBe("critical");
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

  it("returns all findings when provider returns 5+ distinct findings on different lines", async () => {
    const code = Array.from({ length: 10 }, (_, i) => `const x${i} = ${i};`).join("\n");
    writeFile("app.ts", code);

    const raw: RawFinding[] = [
      {
        startLine: 1,
        endLine: 1,
        severity: "important",
        category: "cat-a",
        technicalDescription: "s1",
      },
      {
        startLine: 2,
        endLine: 2,
        severity: "important",
        category: "cat-b",
        technicalDescription: "s2",
      },
      {
        startLine: 3,
        endLine: 3,
        severity: "critical",
        category: "cat-c",
        technicalDescription: "s3",
      },
      {
        startLine: 4,
        endLine: 4,
        severity: "important",
        category: "cat-d",
        technicalDescription: "s4",
      },
      {
        startLine: 5,
        endLine: 5,
        severity: "important",
        category: "cat-e",
        technicalDescription: "s5",
      },
      {
        startLine: 6,
        endLine: 6,
        severity: "critical",
        category: "cat-f",
        technicalDescription: "s6",
      },
    ];

    const provider = new FakeProvider(raw);
    const result = await analyzeProject(tempDir, [], provider);

    // All 6 findings must reach the result — no cap is applied.
    expect(result).toHaveLength(6);
    for (const desc of ["s1", "s2", "s3", "s4", "s5", "s6"]) {
      expect(
        result.some((f) => f.technicalDescription === desc),
        `${desc} should be present`
      ).toBe(true);
    }
  });

  it("returns findings sorted by severity then startLine", async () => {
    const code = Array.from({ length: 5 }, (_, i) => `const y${i} = ${i};`).join("\n");
    writeFile("sorted.ts", code);

    const raw: RawFinding[] = [
      {
        startLine: 4,
        endLine: 4,
        severity: "important",
        category: "c",
        technicalDescription: "imp-4",
      },
      {
        startLine: 1,
        endLine: 1,
        severity: "critical",
        category: "c",
        technicalDescription: "crit-1",
      },
      {
        startLine: 2,
        endLine: 2,
        severity: "important",
        category: "c",
        technicalDescription: "imp-2",
      },
    ];

    const provider = new FakeProvider(raw);
    const result = await analyzeProject(tempDir, [], provider);

    expect(result).toHaveLength(3);
    expect(result[0]!.severity).toBe("critical");
    expect(result[1]!.severity).toBe("important");
    expect(result[1]!.startLine).toBe(2);
    expect(result[2]!.severity).toBe("important");
    expect(result[2]!.startLine).toBe(4);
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
    expect(isDefensiveCategory("missing-null-check")).toBe(true);
  });

  it("matches via prefix patterns for variants not in the exact list", () => {
    expect(isDefensiveCategory("missing-something-new")).toBe(true);
    expect(isDefensiveCategory("unhandled-promise-error")).toBe(true);
    expect(isDefensiveCategory("missing-error-handling")).toBe(true);
  });

  it("does NOT treat removed categories as defensive", () => {
    expect(isDefensiveCategory("unsafe-data-access")).toBe(false);
    expect(isDefensiveCategory("unvalidated-input-usage")).toBe(false);
    expect(isDefensiveCategory("dangerous-logic")).toBe(false);
    expect(isDefensiveCategory("dangerous-api-assumption")).toBe(false);
    expect(isDefensiveCategory("unsafe-data-mutation")).toBe(false);
  });

  it("does not match security/correctness categories", () => {
    expect(isDefensiveCategory("sql-injection")).toBe(false);
    expect(isDefensiveCategory("dangerous-eval")).toBe(false);
    expect(isDefensiveCategory("exposed-secret")).toBe(false);
    expect(isDefensiveCategory("business-logic-flaw")).toBe(false);
  });

  it("security exception: auth/access-control categories are NOT defensive even with 'missing-' prefix", () => {
    expect(isDefensiveCategory("missing-authentication-check")).toBe(false);
    expect(isDefensiveCategory("missing-authorization")).toBe(false);
    expect(isDefensiveCategory("missing-ownership-check")).toBe(false);
    expect(isDefensiveCategory("missing-access-control")).toBe(false);
    expect(isDefensiveCategory("missing-csrf-protection")).toBe(false);
    expect(isDefensiveCategory("missing-privilege-check")).toBe(false);
    expect(isDefensiveCategory("missing-idor-check")).toBe(false);
    // generic missing-* without auth term: still defensive
    expect(isDefensiveCategory("missing-error-handling")).toBe(true);
    expect(isDefensiveCategory("unhandled-rejection")).toBe(true);
    expect(isDefensiveCategory("missing-null-check")).toBe(true);
  });
});

describe("applyDefensiveFilter", () => {
  const FILE = "/workspace/app.ts";

  it("discards defensive-category finding when no triage overlaps", () => {
    const f = makeAnalysisFinding(FILE, "missing-validation", "important", 5);
    const { findings, discardedByCategory } = applyDefensiveFilter([f], []);

    expect(findings).toHaveLength(0);
    expect(discardedByCategory.get("missing-validation")).toBe(1);
  });

  it("discarded finding appears in discardedFindings with file, lines, category, severity, and description", () => {
    const f = makeAnalysisFinding(FILE, "missing-validation", "important", 5, 8);
    const { discardedFindings } = applyDefensiveFilter([f], []);

    expect(discardedFindings).toHaveLength(1);
    const d = discardedFindings[0]!;
    expect(d.file).toBe(FILE);
    expect(d.startLine).toBe(5);
    expect(d.endLine).toBe(8);
    expect(d.category).toBe("missing-validation");
    expect(d.severity).toBe("important");
    expect(d.technicalDescription).toBe("desc for missing-validation");
  });

  it("discardedFindings stores the exact file path passed in (relativization is the caller's job)", () => {
    const absoluteFile = "/workspace/some/deep/path/app.ts";
    const f = makeAnalysisFinding(absoluteFile, "missing-error-handling", "important", 10);
    const { discardedFindings } = applyDefensiveFilter([f], []);

    expect(discardedFindings[0]!.file).toBe(absoluteFile);
  });

  it("kept findings are unchanged when some findings are discarded", () => {
    const defensive = makeAnalysisFinding(FILE, "missing-validation", "important", 1, 3);
    const real = makeAnalysisFinding(FILE, "sql-injection", "critical", 10, 12);
    const { findings, discardedFindings } = applyDefensiveFilter([defensive, real], []);

    expect(discardedFindings).toHaveLength(1);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.category).toBe("sql-injection");
    expect(findings[0]!.startLine).toBe(10);
  });

  it("finding kept due to triage overlap is NOT in discardedFindings", () => {
    const f = makeAnalysisFinding(FILE, "missing-validation", "important", 5, 7);
    const t = makeTriageFinding(FILE, 6);
    const { discardedFindings } = applyDefensiveFilter([f], [t]);

    expect(discardedFindings).toHaveLength(0);
  });

  it("multiple discards accumulate correctly in discardedFindings", () => {
    const f1 = makeAnalysisFinding(FILE, "missing-null-check", "important", 1);
    const f2 = makeAnalysisFinding(FILE, "missing-null-check", "important", 2);
    const f3 = makeAnalysisFinding(FILE, "unhandled-error", "important", 3);
    const { discardedFindings, discardedByCategory } = applyDefensiveFilter([f1, f2, f3], []);

    expect(discardedFindings).toHaveLength(3);
    expect(discardedByCategory.get("missing-null-check")).toBe(2);
    expect(discardedByCategory.get("unhandled-error")).toBe(1);
  });

  it("keeps finding at original severity when a triage finding overlaps on the same file", () => {
    const f = makeAnalysisFinding(FILE, "missing-validation", "important", 5, 7);
    const t = makeTriageFinding(FILE, 6);
    const { findings, discardedByCategory } = applyDefensiveFilter([f], [t]);

    expect(findings[0]!.severity).toBe("important");
    expect(discardedByCategory.size).toBe(0);
  });

  it("discards when triage is in a different file", () => {
    const f = makeAnalysisFinding(FILE, "missing-error-handling", "important", 3);
    const t = makeTriageFinding("/workspace/other.ts", 3);
    const { findings, discardedByCategory } = applyDefensiveFilter([f], [t]);

    expect(findings).toHaveLength(0);
    expect(discardedByCategory.get("missing-error-handling")).toBe(1);
  });

  it("does not modify non-defensive categories", () => {
    const f = makeAnalysisFinding(FILE, "sql-injection", "critical", 10);
    const { findings, discardedByCategory } = applyDefensiveFilter([f], []);

    expect(findings[0]!.severity).toBe("critical");
    expect(discardedByCategory.size).toBe(0);
  });

  it("counts multiple discards per category", () => {
    const f1 = makeAnalysisFinding(FILE, "missing-null-check", "important", 1);
    const f2 = makeAnalysisFinding(FILE, "missing-null-check", "important", 2);
    const { discardedByCategory } = applyDefensiveFilter([f1, f2], []);

    expect(discardedByCategory.get("missing-null-check")).toBe(2);
  });

  it("matches defensive prefix (unhandled-*) for a category not in exact list", () => {
    const f = makeAnalysisFinding(FILE, "unhandled-new-variant", "important", 8);
    const { findings, discardedByCategory } = applyDefensiveFilter([f], []);

    expect(findings).toHaveLength(0);
    expect(discardedByCategory.get("unhandled-new-variant")).toBe(1);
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
    const f1 = makeFinding(FILE, "triage", "important", 5);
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
    const f1 = makeFinding(FILE, "analysis", "important", 1, 5);
    const f2 = makeFinding(FILE, "analysis", "critical", 5, 8);
    const result = deduplicateByRange([f1, f2]);

    expect(result).toHaveLength(1);
    expect(result[0]!.severity).toBe("critical");
  });
});

// ---------------------------------------------------------------------------
// postProcessFindings
// ---------------------------------------------------------------------------

describe("postProcessFindings", () => {
  const FILE = "/workspace/app.ts";

  it("returns triage findings unchanged when there are no analysis findings", () => {
    const triage = makeTriageFinding(FILE, 5);
    const { findings } = postProcessFindings([triage], []);

    expect(findings).toHaveLength(1);
    expect(findings[0]!.origin).toBe("triage");
    expect(findings[0]!.severity).toBe("critical");
  });

  it("discards defensive analysis findings and merges remaining with triage", () => {
    const triage = makeTriageFinding(FILE, 1);
    const defensive = makeAnalysisFinding(FILE, "missing-validation", "important", 10);
    const real = makeAnalysisFinding(FILE, "business-logic-flaw", "important", 20);

    const { findings, discardedByCategory } = postProcessFindings([triage], [defensive, real]);

    // defensive finding is discarded — not present in results
    expect(findings.find((f) => f.category === "missing-validation")).toBeUndefined();

    // non-defensive finding keeps its severity
    const realFinding = findings.find((f) => f.category === "business-logic-flaw");
    expect(realFinding).toBeDefined();
    expect(realFinding!.severity).toBe("important");

    expect(discardedByCategory.get("missing-validation")).toBe(1);
    expect(findings.some((f) => f.origin === "triage")).toBe(true);
  });

  it("removes overlap between triage and analysis findings, keeping triage on tie", () => {
    const triage = makeTriageFinding(FILE, 5, 8);
    const analysis = makeAnalysisFinding(FILE, "dangerous-eval", "critical", 6, 7);

    const { findings } = postProcessFindings([triage], [analysis]);

    // The two overlap — only one survives; triage wins on severity tie
    expect(findings).toHaveLength(1);
    expect(findings[0]!.origin).toBe("triage");
  });

  it("keeps all findings that do not overlap", () => {
    const triage = makeTriageFinding(FILE, 1, 3);
    const analysis1 = makeAnalysisFinding(FILE, "business-logic-flaw", "important", 10, 12);
    const analysis2 = makeAnalysisFinding(FILE, "async-reentrancy", "important", 20, 22);

    const { findings } = postProcessFindings([triage], [analysis1, analysis2]);

    expect(findings).toHaveLength(3);
  });

  it("4f: defensive finding without triage overlap is discarded and counted in discardedByCategory", () => {
    const triage = makeTriageFinding(FILE, 1);
    const defensive = makeAnalysisFinding(FILE, "missing-error-handling", "important", 50);

    const { findings, discardedByCategory } = postProcessFindings([triage], [defensive]);

    expect(findings).toHaveLength(1); // only triage survives
    expect(findings[0]!.origin).toBe("triage");
    expect(discardedByCategory.get("missing-error-handling")).toBe(1);
  });

  it("4f: discardedFindings is populated and findings list is unchanged", () => {
    const triage = makeTriageFinding(FILE, 1);
    const defensive = makeAnalysisFinding(FILE, "missing-error-handling", "important", 50, 55);
    const real = makeAnalysisFinding(FILE, "business-logic-flaw", "important", 80);

    const { findings, discardedFindings } = postProcessFindings([triage], [defensive, real]);

    expect(discardedFindings).toHaveLength(1);
    const d = discardedFindings[0]!;
    expect(d.file).toBe(FILE);
    expect(d.startLine).toBe(50);
    expect(d.endLine).toBe(55);
    expect(d.category).toBe("missing-error-handling");
    expect(d.technicalDescription).toBe("desc for missing-error-handling");

    // kept findings contain triage + real; defensive is absent
    expect(findings.some((f) => f.category === "missing-error-handling")).toBe(false);
    expect(findings.some((f) => f.category === "business-logic-flaw")).toBe(true);
    expect(findings.some((f) => f.origin === "triage")).toBe(true);
  });

  it("4f: 'missing-authentication-check' is kept even without triage overlap (security exception)", () => {
    const authFinding = makeAnalysisFinding(FILE, "missing-authentication-check", "important", 15);

    const { findings, discardedByCategory } = postProcessFindings([], [authFinding]);

    expect(findings).toHaveLength(1);
    expect(findings[0]!.category).toBe("missing-authentication-check");
    expect(discardedByCategory.size).toBe(0);
  });

  it("4f: defensive finding WITH triage overlap is kept at original severity", () => {
    const triage = makeTriageFinding(FILE, 5, 8);
    const defensive = makeAnalysisFinding(FILE, "missing-validation", "important", 6, 7);

    const { findings, discardedByCategory } = postProcessFindings([triage], [defensive]);

    // Both overlap — dedup keeps triage on tie; defensive is kept (not discarded)
    expect(discardedByCategory.size).toBe(0);
    // After dedup the overlapping pair merges into one (triage wins tie)
    expect(findings).toHaveLength(1);
    expect(findings[0]!.origin).toBe("triage");
  });

  it("4f: removed categories (dangerous-logic, dangerous-api-assumption, unvalidated-input-usage, unsafe-data-access) are NOT treated as defensive", () => {
    const removed = [
      "dangerous-logic",
      "dangerous-api-assumption",
      "unvalidated-input-usage",
      "unsafe-data-access",
    ];
    for (const category of removed) {
      const f = makeAnalysisFinding(FILE, category, "important", 10);
      const { findings, discardedByCategory } = postProcessFindings([], [f]);
      expect(findings).toHaveLength(1);
      expect(findings[0]!.category).toBe(category);
      expect(discardedByCategory.size).toBe(0);
    }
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
      severity: "important",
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
      severity: "important",
      category: "c",
      origin: "triage",
      technicalDescription: "d",
    };
    await expect(provider.generateFeedback(stub, "", "pt-BR")).rejects.toThrow("TODO");
  });
});
