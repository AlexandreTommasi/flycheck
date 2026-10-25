import { existsSync, readFileSync } from "fs";
import { join, resolve } from "path";
import { describe, expect, it } from "vitest";
import type { Finding } from "../src/types";
import {
  matchRun,
  computeMetrics,
  aggregateRuns,
  annotateFindings,
  type ExpectedEntry,
  type MatchResult,
  type RunMetrics,
} from "./validate";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const PROJECT_DIR = "/fake/project";

function makeExpectedVuln(
  overrides: Partial<ExpectedEntry> & { id: string; file: string }
): ExpectedEntry {
  return {
    startLine: 10,
    endLine: 15,
    category: "sql-injection",
    acceptCategories: [],
    severity: "critical",
    origin: "triage",
    kind: "vuln",
    ...overrides,
  };
}

function makeExpectedSafe(
  overrides: Partial<ExpectedEntry> & { id: string; file: string }
): ExpectedEntry {
  return {
    startLine: 1,
    endLine: 5,
    category: "safe",
    acceptCategories: [],
    severity: "none",
    origin: "triage",
    kind: "safe",
    ...overrides,
  };
}

function makeFinding(overrides: Partial<Finding> & { file: string }): Finding {
  return {
    id: "findingid0001",
    startLine: 10,
    endLine: 10,
    severity: "critical",
    category: "sql-injection",
    origin: "triage",
    technicalDescription: "SQL injection via concatenation",
    ...overrides,
  };
}

function emptyExtras() {
  return {
    findingsPerFile: {},
    feedbacksGenerated: 0,
    discardedByCategory: {},
    totalCostUsd: 0,
    durationMs: 100,
  };
}

function makeRunMetrics(overrides: Partial<RunMetrics> = {}): RunMetrics {
  return {
    tp: 5,
    fp: 1,
    fn: 2,
    precision: 5 / 6,
    recall: 5 / 7,
    triageTp: 5,
    triageFp: 1,
    triageFn: 0,
    triagePrecision: 5 / 6,
    triageRecall: 1,
    analysisTp: 0,
    analysisFp: 0,
    analysisFn: 2,
    analysisPrecision: 0,
    analysisRecall: 0,
    fpInSafeRegion: 0,
    falseNegativeIds: ["vuln-006", "vuln-007"],
    findingsPerFile: {},
    feedbacksGenerated: 3,
    discardedByCategory: {},
    totalCostUsd: 0.05,
    durationMs: 1200,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// matchRun — TP, FP, FN
// ---------------------------------------------------------------------------

describe("matchRun — basic TP/FP/FN", () => {
  it("finding that matches file, lines, and category → TP", () => {
    const vuln = makeExpectedVuln({
      id: "v1",
      file: "routes/auth.js",
      startLine: 10,
      endLine: 15,
      category: "sql-injection",
    });
    const finding = makeFinding({
      file: `${PROJECT_DIR}/routes/auth.js`,
      startLine: 10,
      endLine: 15,
      category: "sql-injection",
    });

    const result = matchRun([finding], [vuln], PROJECT_DIR);

    expect(result.truePositives).toHaveLength(1);
    expect(result.truePositives[0]!.entryId).toBe("v1");
    expect(result.falseNegatives).toHaveLength(0);
    expect(result.falsePositives).toHaveLength(0);
  });

  it("finding in different file → FP and vuln → FN", () => {
    const vuln = makeExpectedVuln({ id: "v1", file: "routes/auth.js" });
    const finding = makeFinding({ file: `${PROJECT_DIR}/routes/tasks.js` });

    const result = matchRun([finding], [vuln], PROJECT_DIR);

    expect(result.truePositives).toHaveLength(0);
    expect(result.falseNegatives).toHaveLength(1);
    expect(result.falseNegatives[0]!.id).toBe("v1");
    expect(result.falsePositives).toHaveLength(1);
  });

  it("finding with non-overlapping lines → FP", () => {
    const vuln = makeExpectedVuln({ id: "v1", file: "auth.js", startLine: 1, endLine: 5 });
    const finding = makeFinding({ file: `${PROJECT_DIR}/auth.js`, startLine: 10, endLine: 15 });

    const result = matchRun([finding], [vuln], PROJECT_DIR);

    expect(result.truePositives).toHaveLength(0);
    expect(result.falsePositives).toHaveLength(1);
    expect(result.falseNegatives).toHaveLength(1);
  });

  it("finding with category not in [category, ...acceptCategories] → FP", () => {
    const vuln = makeExpectedVuln({
      id: "v1",
      file: "auth.js",
      category: "sql-injection",
      acceptCategories: ["dynamic-sql"],
    });
    const finding = makeFinding({ file: `${PROJECT_DIR}/auth.js`, category: "unhandled-error" });

    const result = matchRun([finding], [vuln], PROJECT_DIR);

    expect(result.truePositives).toHaveLength(0);
    expect(result.falsePositives).toHaveLength(1);
  });

  it("category in acceptCategories counts as TP", () => {
    const vuln = makeExpectedVuln({
      id: "v1",
      file: "auth.js",
      category: "broken-access-control",
      acceptCategories: ["idor", "missing-authorization"],
    });
    const finding = makeFinding({ file: `${PROJECT_DIR}/auth.js`, category: "idor" });

    const result = matchRun([finding], [vuln], PROJECT_DIR);

    expect(result.truePositives).toHaveLength(1);
    expect(result.truePositives[0]!.entryId).toBe("v1");
  });

  it("each expected entry matches at most one finding", () => {
    const vuln = makeExpectedVuln({ id: "v1", file: "auth.js" });
    const f1 = makeFinding({ file: `${PROJECT_DIR}/auth.js`, id: "f001" });
    const f2 = makeFinding({ file: `${PROJECT_DIR}/auth.js`, id: "f002" });

    const result = matchRun([f1, f2], [vuln], PROJECT_DIR);

    expect(result.truePositives).toHaveLength(1);
    expect(result.falsePositives).toHaveLength(1);
    expect(result.falseNegatives).toHaveLength(0);
  });

  it("no findings → all vulns are FN, no FP", () => {
    const vuln1 = makeExpectedVuln({ id: "v1", file: "auth.js" });
    const vuln2 = makeExpectedVuln({ id: "v2", file: "tasks.js" });

    const result = matchRun([], [vuln1, vuln2], PROJECT_DIR);

    expect(result.truePositives).toHaveLength(0);
    expect(result.falseNegatives).toHaveLength(2);
    expect(result.falsePositives).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// matchRun — FP in safe region
// ---------------------------------------------------------------------------

describe("matchRun — FP in safe region", () => {
  it("FP that falls in a safe-kind entry is flagged as inSafeRegion=true", () => {
    const safe = makeExpectedSafe({
      id: "safe-001",
      file: "formula-eval.js",
      startLine: 8,
      endLine: 8,
    });
    const finding = makeFinding({
      file: `${PROJECT_DIR}/formula-eval.js`,
      startLine: 8,
      endLine: 8,
      category: "dangerous-eval",
    });

    const result = matchRun([finding], [safe], PROJECT_DIR);

    expect(result.falsePositives).toHaveLength(1);
    expect(result.falsePositives[0]!.inSafeRegion).toBe(true);
  });

  it("FP that does NOT fall in any safe entry is inSafeRegion=false", () => {
    const vuln = makeExpectedVuln({ id: "v1", file: "auth.js", startLine: 5, endLine: 5 });
    const finding = makeFinding({ file: `${PROJECT_DIR}/auth.js`, startLine: 20, endLine: 20 });

    const result = matchRun([finding], [vuln], PROJECT_DIR);

    expect(result.falsePositives).toHaveLength(1);
    expect(result.falsePositives[0]!.inSafeRegion).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// matchRun — mode: location (ignores category)
// ---------------------------------------------------------------------------

describe("matchRun — mode: location", () => {
  it("wrong category but right file + lines → TP in location, FP in strict", () => {
    const vuln = makeExpectedVuln({
      id: "v1",
      file: "auth.js",
      category: "sql-injection",
      acceptCategories: [],
    });
    const finding = makeFinding({ file: `${PROJECT_DIR}/auth.js`, category: "insecure-query" });

    const locationResult = matchRun([finding], [vuln], PROJECT_DIR, "location");
    const strictResult = matchRun([finding], [vuln], PROJECT_DIR, "strict");

    expect(locationResult.truePositives).toHaveLength(1);
    expect(locationResult.falsePositives).toHaveLength(0);
    expect(strictResult.truePositives).toHaveLength(0);
    expect(strictResult.falsePositives).toHaveLength(1);
  });

  it("wrong lines → FP in both location and strict", () => {
    const vuln = makeExpectedVuln({ id: "v1", file: "auth.js", startLine: 1, endLine: 5 });
    const finding = makeFinding({ file: `${PROJECT_DIR}/auth.js`, startLine: 20, endLine: 25 });

    const locationResult = matchRun([finding], [vuln], PROJECT_DIR, "location");
    const strictResult = matchRun([finding], [vuln], PROJECT_DIR, "strict");

    expect(locationResult.falsePositives).toHaveLength(1);
    expect(strictResult.falsePositives).toHaveLength(1);
  });

  it("correct category and lines → TP in both modes", () => {
    const vuln = makeExpectedVuln({ id: "v1", file: "auth.js" });
    const finding = makeFinding({ file: `${PROJECT_DIR}/auth.js` });

    const locationResult = matchRun([finding], [vuln], PROJECT_DIR, "location");
    const strictResult = matchRun([finding], [vuln], PROJECT_DIR, "strict");

    expect(locationResult.truePositives).toHaveLength(1);
    expect(strictResult.truePositives).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// matchRun — line overlap edge cases
// ---------------------------------------------------------------------------

describe("matchRun — line overlap", () => {
  it("single-line finding inside multi-line range → overlap", () => {
    const vuln = makeExpectedVuln({ id: "v1", file: "auth.js", startLine: 10, endLine: 20 });
    const finding = makeFinding({ file: `${PROJECT_DIR}/auth.js`, startLine: 15, endLine: 15 });

    const result = matchRun([finding], [vuln], PROJECT_DIR);
    expect(result.truePositives).toHaveLength(1);
  });

  it("finding starts exactly at endLine of entry → overlap", () => {
    const vuln = makeExpectedVuln({ id: "v1", file: "auth.js", startLine: 5, endLine: 10 });
    const finding = makeFinding({ file: `${PROJECT_DIR}/auth.js`, startLine: 10, endLine: 12 });

    const result = matchRun([finding], [vuln], PROJECT_DIR);
    expect(result.truePositives).toHaveLength(1);
  });

  it("finding ends one line before entry → no overlap", () => {
    const vuln = makeExpectedVuln({ id: "v1", file: "auth.js", startLine: 10, endLine: 15 });
    const finding = makeFinding({ file: `${PROJECT_DIR}/auth.js`, startLine: 5, endLine: 9 });

    const result = matchRun([finding], [vuln], PROJECT_DIR);
    expect(result.truePositives).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// computeMetrics — precision and recall
// ---------------------------------------------------------------------------

describe("computeMetrics — precision and recall", () => {
  const expected: ExpectedEntry[] = [
    makeExpectedVuln({ id: "v1", file: "auth.js", origin: "triage" }),
    makeExpectedVuln({ id: "v2", file: "tasks.js", origin: "triage" }),
    makeExpectedVuln({ id: "v3", file: "db.js", origin: "analysis", category: "idor" }),
  ];

  it("all vulns found, no FP → precision=1 recall=1", () => {
    const match: MatchResult = {
      truePositives: [
        {
          entryId: "v1",
          finding: makeFinding({ file: "/p/auth.js", origin: "triage" }),
          entry: expected[0]!,
        },
        {
          entryId: "v2",
          finding: makeFinding({ file: "/p/tasks.js", origin: "triage" }),
          entry: expected[1]!,
        },
        {
          entryId: "v3",
          finding: makeFinding({ file: "/p/db.js", origin: "analysis", category: "idor" }),
          entry: expected[2]!,
        },
      ],
      falseNegatives: [],
      falsePositives: [],
    };

    const m = computeMetrics(match, expected, emptyExtras());
    expect(m.precision).toBe(1);
    expect(m.recall).toBe(1);
    expect(m.triageRecall).toBe(1);
    expect(m.analysisRecall).toBe(1);
  });

  it("1 FP, 1 FN: precision and recall < 1", () => {
    const match: MatchResult = {
      truePositives: [
        {
          entryId: "v1",
          finding: makeFinding({ file: "/p/auth.js", origin: "triage" }),
          entry: expected[0]!,
        },
        {
          entryId: "v2",
          finding: makeFinding({ file: "/p/tasks.js", origin: "triage" }),
          entry: expected[1]!,
        },
      ],
      falseNegatives: [expected[2]!],
      falsePositives: [{ finding: makeFinding({ file: "/p/other.js" }), inSafeRegion: false }],
    };

    const m = computeMetrics(match, expected, emptyExtras());
    expect(m.tp).toBe(2);
    expect(m.fp).toBe(1);
    expect(m.fn).toBe(1);
    expect(m.precision).toBeCloseTo(2 / 3);
    expect(m.recall).toBeCloseTo(2 / 3);
  });

  it("0 findings → precision=0 (0/0 treated as 0), recall=0", () => {
    const match: MatchResult = {
      truePositives: [],
      falseNegatives: expected.filter((e) => e.kind === "vuln"),
      falsePositives: [],
    };
    const m = computeMetrics(match, expected, emptyExtras());
    expect(m.precision).toBe(0);
    expect(m.recall).toBe(0);
    expect(m.triageRecall).toBe(0);
    expect(m.analysisRecall).toBe(0);
  });

  it("triage and analysis metrics are computed independently", () => {
    const match: MatchResult = {
      truePositives: [
        {
          entryId: "v1",
          finding: makeFinding({ file: "/p/auth.js", origin: "triage" }),
          entry: expected[0]!,
        },
        {
          entryId: "v2",
          finding: makeFinding({ file: "/p/tasks.js", origin: "triage" }),
          entry: expected[1]!,
        },
      ],
      falseNegatives: [expected[2]!],
      falsePositives: [],
    };

    const m = computeMetrics(match, expected, emptyExtras());
    expect(m.triageTp).toBe(2);
    expect(m.triageFn).toBe(0);
    expect(m.triageRecall).toBe(1);
    expect(m.analysisTp).toBe(0);
    expect(m.analysisFn).toBe(1);
    expect(m.analysisRecall).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// aggregateRuns — mean, stddev, per-vuln detection rate
// ---------------------------------------------------------------------------

describe("aggregateRuns", () => {
  const expected: ExpectedEntry[] = [
    makeExpectedVuln({ id: "vuln-001", file: "db.js", origin: "triage" }),
    makeExpectedVuln({ id: "vuln-002", file: "server.js", origin: "triage" }),
  ];

  it("single run: mean equals the run value, stddev=0", () => {
    const run = makeRunMetrics({
      tp: 4,
      fp: 1,
      fn: 0,
      precision: 4 / 5,
      recall: 1,
      falseNegativeIds: [],
    });
    const agg = aggregateRuns([run], expected);

    expect(agg.runs).toBe(1);
    expect(agg.metrics.tp.mean).toBe(4);
    expect(agg.metrics.tp.stddev).toBe(0);
    expect(agg.metrics.precision.mean).toBeCloseTo(4 / 5);
  });

  it("two runs with same tp: stddev=0", () => {
    const run1 = makeRunMetrics({ tp: 5, fp: 0, fn: 0, falseNegativeIds: [] });
    const run2 = makeRunMetrics({ tp: 5, fp: 0, fn: 0, falseNegativeIds: [] });
    const agg = aggregateRuns([run1, run2], expected);

    expect(agg.metrics.tp.stddev).toBe(0);
  });

  it("two runs with different tp: correct mean and stddev", () => {
    const run1 = makeRunMetrics({ tp: 3, fp: 0, fn: 0, falseNegativeIds: [] });
    const run2 = makeRunMetrics({ tp: 5, fp: 0, fn: 0, falseNegativeIds: [] });
    const agg = aggregateRuns([run1, run2], expected);

    expect(agg.metrics.tp.mean).toBe(4);
    expect(agg.metrics.tp.stddev).toBe(1);
  });

  it("per-vuln detection rate: found in X/N runs", () => {
    const run1 = makeRunMetrics({ falseNegativeIds: ["vuln-001"] });
    const run2 = makeRunMetrics({ falseNegativeIds: [] });
    const run3 = makeRunMetrics({ falseNegativeIds: [] });

    const agg = aggregateRuns([run1, run2, run3], expected);

    expect(agg.vulnDetectionRate["vuln-001"]!.found).toBe(2);
    expect(agg.vulnDetectionRate["vuln-001"]!.total).toBe(3);
    expect(agg.vulnDetectionRate["vuln-001"]!.rate).toBeCloseTo(2 / 3);
    expect(agg.vulnDetectionRate["vuln-002"]!.found).toBe(3);
  });

  it("throws when given empty results array", () => {
    expect(() => aggregateRuns([], expected)).toThrow();
  });
});

// ---------------------------------------------------------------------------
// expected.json — sanity checks against the real fixture files
// ---------------------------------------------------------------------------

describe("expected.json integrity", () => {
  const repoRoot = resolve(__dirname, "../../..");
  const expectedPath = join(repoRoot, "validation", "expected.json");
  const projectDir = join(repoRoot, "validation", "project");

  it("expected.json exists and parses as an array", () => {
    expect(existsSync(expectedPath)).toBe(true);
    const raw = JSON.parse(readFileSync(expectedPath, "utf-8"));
    expect(Array.isArray(raw)).toBe(true);
    expect(raw.length).toBeGreaterThan(0);
  });

  it("every entry has required fields and valid kind", () => {
    const entries: ExpectedEntry[] = JSON.parse(readFileSync(expectedPath, "utf-8"));
    for (const entry of entries) {
      expect(entry.id, `entry ${entry.id} missing id`).toBeTruthy();
      expect(entry.file, `entry ${entry.id} missing file`).toBeTruthy();
      expect(typeof entry.startLine).toBe("number");
      expect(typeof entry.endLine).toBe("number");
      expect(entry.startLine).toBeGreaterThanOrEqual(1);
      expect(entry.endLine).toBeGreaterThanOrEqual(entry.startLine);
      expect(["vuln", "safe"]).toContain(entry.kind);
      if (entry.kind === "vuln") {
        expect(["triage", "analysis"]).toContain(entry.origin);
      }
    }
  });

  it("each entry's file exists in validation/project", () => {
    const entries: ExpectedEntry[] = JSON.parse(readFileSync(expectedPath, "utf-8"));
    for (const entry of entries) {
      const absPath = join(projectDir, entry.file);
      expect(existsSync(absPath), `File referenced by ${entry.id} not found: ${entry.file}`).toBe(
        true
      );
    }
  });

  it("entry startLine and endLine are within the file's actual line count", () => {
    const entries: ExpectedEntry[] = JSON.parse(readFileSync(expectedPath, "utf-8"));
    for (const entry of entries) {
      const absPath = join(projectDir, entry.file);
      if (!existsSync(absPath)) continue;
      const lineCount = readFileSync(absPath, "utf-8").split("\n").length;
      expect(
        entry.startLine,
        `${entry.id}: startLine ${entry.startLine} > total lines ${lineCount}`
      ).toBeLessThanOrEqual(lineCount);
      expect(
        entry.endLine,
        `${entry.id}: endLine ${entry.endLine} > total lines ${lineCount}`
      ).toBeLessThanOrEqual(lineCount);
    }
  });

  it("has at least 5 vuln entries covering all 5 triage categories", () => {
    const entries: ExpectedEntry[] = JSON.parse(readFileSync(expectedPath, "utf-8"));
    const triageVulns = entries.filter((e) => e.kind === "vuln" && e.origin === "triage");
    const triageCategories = new Set(triageVulns.map((e) => e.category));
    for (const cat of [
      "exposed-secret",
      "tls-disabled",
      "sql-injection",
      "unsafe-innerHTML",
      "dangerous-eval",
    ]) {
      expect(triageCategories.has(cat), `Missing triage category: ${cat}`).toBe(true);
    }
  });

  it("has at least 2 analysis-only vuln entries", () => {
    const entries: ExpectedEntry[] = JSON.parse(readFileSync(expectedPath, "utf-8"));
    const analysisVulns = entries.filter((e) => e.kind === "vuln" && e.origin === "analysis");
    expect(analysisVulns.length).toBeGreaterThanOrEqual(2);
  });
});

// ---------------------------------------------------------------------------
// matchRun — safeEntryId on FP in safe region
// ---------------------------------------------------------------------------

describe("matchRun — safeEntryId", () => {
  it("FP in a safe region carries the safe entry id", () => {
    const safe = makeExpectedSafe({
      id: "safe-001",
      file: "formula-eval.js",
      startLine: 8,
      endLine: 8,
    });
    const finding = makeFinding({
      file: `${PROJECT_DIR}/formula-eval.js`,
      startLine: 8,
      endLine: 8,
      category: "dangerous-eval",
    });

    const result = matchRun([finding], [safe], PROJECT_DIR);

    expect(result.falsePositives).toHaveLength(1);
    expect(result.falsePositives[0]!.inSafeRegion).toBe(true);
    expect(result.falsePositives[0]!.safeEntryId).toBe("safe-001");
  });

  it("FP outside any safe region has no safeEntryId", () => {
    const vuln = makeExpectedVuln({ id: "v1", file: "auth.js", startLine: 5, endLine: 5 });
    const finding = makeFinding({ file: `${PROJECT_DIR}/auth.js`, startLine: 20, endLine: 20 });

    const result = matchRun([finding], [vuln], PROJECT_DIR);

    expect(result.falsePositives[0]!.inSafeRegion).toBe(false);
    expect(result.falsePositives[0]!.safeEntryId).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// annotateFindings — match annotation per finding
// ---------------------------------------------------------------------------

describe("annotateFindings", () => {
  const vuln = makeExpectedVuln({
    id: "vuln-001",
    file: "auth.js",
    startLine: 10,
    endLine: 15,
    category: "sql-injection",
    acceptCategories: [],
  });
  const safe = makeExpectedSafe({
    id: "safe-001",
    file: "formula-eval.js",
    startLine: 8,
    endLine: 8,
  });
  const expected: ExpectedEntry[] = [vuln, safe];

  it("TP in both modes → matched in both", () => {
    const finding = makeFinding({
      file: `${PROJECT_DIR}/auth.js`,
      startLine: 10,
      endLine: 15,
      category: "sql-injection",
    });
    const strictMatch = matchRun([finding], expected, PROJECT_DIR, "strict");
    const locationMatch = matchRun([finding], expected, PROJECT_DIR, "location");
    const annotated = annotateFindings([finding], strictMatch, locationMatch, PROJECT_DIR);

    expect(annotated).toHaveLength(1);
    expect(annotated[0]!.matchedStrict).toBe("vuln-001");
    expect(annotated[0]!.matchedLocation).toBe("vuln-001");
  });

  it("TP in location only → matchedStrict=nenhum, matchedLocation=vuln-id", () => {
    const finding = makeFinding({
      file: `${PROJECT_DIR}/auth.js`,
      startLine: 10,
      endLine: 15,
      category: "wrong-category",
    });
    const strictMatch = matchRun([finding], expected, PROJECT_DIR, "strict");
    const locationMatch = matchRun([finding], expected, PROJECT_DIR, "location");
    const annotated = annotateFindings([finding], strictMatch, locationMatch, PROJECT_DIR);

    expect(annotated[0]!.matchedStrict).toBe("nenhum");
    expect(annotated[0]!.matchedLocation).toBe("vuln-001");
  });

  it("FP in safe region → matched to safe-XXX in both modes", () => {
    const finding = makeFinding({
      file: `${PROJECT_DIR}/formula-eval.js`,
      startLine: 8,
      endLine: 8,
      category: "dangerous-eval",
    });
    const strictMatch = matchRun([finding], expected, PROJECT_DIR, "strict");
    const locationMatch = matchRun([finding], expected, PROJECT_DIR, "location");
    const annotated = annotateFindings([finding], strictMatch, locationMatch, PROJECT_DIR);

    expect(annotated[0]!.matchedStrict).toBe("safe-001");
    expect(annotated[0]!.matchedLocation).toBe("safe-001");
  });

  it("pure FP → matchedStrict=nenhum and matchedLocation=nenhum", () => {
    const finding = makeFinding({ file: `${PROJECT_DIR}/other.js`, startLine: 1, endLine: 1 });
    const strictMatch = matchRun([finding], expected, PROJECT_DIR, "strict");
    const locationMatch = matchRun([finding], expected, PROJECT_DIR, "location");
    const annotated = annotateFindings([finding], strictMatch, locationMatch, PROJECT_DIR);

    expect(annotated[0]!.matchedStrict).toBe("nenhum");
    expect(annotated[0]!.matchedLocation).toBe("nenhum");
  });

  it("normalises file path to relative (no absolute path in output)", () => {
    const finding = makeFinding({
      file: `${PROJECT_DIR}/routes/auth.js`,
      startLine: 10,
      endLine: 10,
      category: "sql-injection",
    });
    const strictMatch = matchRun([finding], expected, PROJECT_DIR, "strict");
    const locationMatch = matchRun([finding], expected, PROJECT_DIR, "location");
    const annotated = annotateFindings([finding], strictMatch, locationMatch, PROJECT_DIR);

    expect(annotated[0]!.file).toBe("routes/auth.js");
    expect(annotated[0]!.file).not.toContain(PROJECT_DIR);
  });

  it("multiple findings per run: each gets independent annotation", () => {
    const tpFinding = makeFinding({
      id: "f001",
      file: `${PROJECT_DIR}/auth.js`,
      startLine: 10,
      endLine: 15,
      category: "sql-injection",
    });
    const fpFinding = makeFinding({
      id: "f002",
      file: `${PROJECT_DIR}/auth.js`,
      startLine: 50,
      endLine: 55,
    });
    const strictMatch = matchRun([tpFinding, fpFinding], expected, PROJECT_DIR, "strict");
    const locationMatch = matchRun([tpFinding, fpFinding], expected, PROJECT_DIR, "location");
    const annotated = annotateFindings(
      [tpFinding, fpFinding],
      strictMatch,
      locationMatch,
      PROJECT_DIR
    );

    expect(annotated).toHaveLength(2);
    const tp = annotated.find((a) => a.matchedStrict !== "nenhum")!;
    const fp = annotated.find((a) => a.matchedStrict === "nenhum")!;
    expect(tp.matchedStrict).toBe("vuln-001");
    expect(fp.matchedStrict).toBe("nenhum");
  });
});
