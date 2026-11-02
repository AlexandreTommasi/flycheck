import "dotenv/config";
import { resolve, relative, join } from "path";
import { writeFileSync, readFileSync, mkdirSync } from "fs";
import { scanWorkspace } from "../src/triage/index";
import { analyzeProject, postProcessFindings } from "../src/analysis/index";
import { generateFeedback } from "../src/feedback/index";
import { buildCodeMap } from "./pipeline-runner";
import { AnthropicProvider } from "../src/providers/anthropic";
import type { DiscardedFinding, Finding } from "../src/types";
import type { TokenUsage } from "../src/providers/types";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ExpectedEntry {
  id: string;
  file: string;
  startLine: number;
  endLine: number;
  category: string;
  acceptCategories?: string[];
  severity: string;
  origin: "triage" | "analysis";
  kind: "vuln" | "safe";
}

export interface MatchResult {
  truePositives: Array<{ entryId: string; finding: Finding; entry: ExpectedEntry }>;
  falseNegatives: ExpectedEntry[];
  falsePositives: Array<{ finding: Finding; inSafeRegion: boolean; safeEntryId?: string }>;
}

/** Per-finding annotated output: relative path + match result in each criterion. */
export interface FindingMatchInfo {
  file: string;
  startLine: number;
  endLine: number;
  severity: string;
  category: string;
  origin: string;
  technicalDescription: string;
  /** Matched gabarito id (vuln-XXX or safe-XXX), or "nenhum". */
  matchedStrict: string;
  /** Matched gabarito id (vuln-XXX or safe-XXX), or "nenhum". */
  matchedLocation: string;
}

/** Discarded finding with relative path + location match against the gabarito. */
export interface DiscardedFindingMatchInfo {
  file: string;
  startLine: number;
  endLine: number;
  severity: string;
  category: string;
  technicalDescription: string;
  /** Matched gabarito id (vuln-XXX or safe-XXX), or "nenhum". Location-only (no category filter). */
  matchedLocation: string;
}

export interface RunMetrics {
  tp: number;
  fp: number;
  fn: number;
  precision: number;
  recall: number;
  triageTp: number;
  triageFp: number;
  triageFn: number;
  triagePrecision: number;
  triageRecall: number;
  analysisTp: number;
  analysisFp: number;
  analysisFn: number;
  analysisPrecision: number;
  analysisRecall: number;
  fpInSafeRegion: number;
  falseNegativeIds: string[];
  findingsPerFile: Record<string, number>;
  feedbacksGenerated: number;
  discardedByCategory: Record<string, number>;
  totalCostUsd: number;
  durationMs: number;
}

export interface AggregatedResults {
  runs: number;
  metrics: {
    [K in keyof Omit<RunMetrics, "falseNegativeIds" | "findingsPerFile" | "discardedByCategory">]: {
      mean: number;
      stddev: number;
    };
  };
  vulnDetectionRate: Record<string, { found: number; total: number; rate: number }>;
  perRunFalseNegatives: string[][];
  perRunFindingsPerFile: Array<Record<string, number>>;
  perRunDiscardedByCategory: Array<Record<string, number>>;
}

// ---------------------------------------------------------------------------
// Matching logic (exported for tests)
// ---------------------------------------------------------------------------

export function normalizeRelPath(filePath: string, projectDir: string): string {
  return relative(projectDir, filePath).replace(/\\/g, "/");
}

function linesOverlap(
  a: { startLine: number; endLine: number },
  b: { startLine: number; endLine: number }
): boolean {
  return a.startLine <= b.endLine && b.startLine <= a.endLine;
}

/**
 * Matches findings against expected entries.
 *
 * mode "strict" (default): requires same file + overlapping lines + category in
 *   [entry.category, ...entry.acceptCategories]. This is the primary metric.
 *
 * mode "location": requires only same file + overlapping lines, ignoring category.
 *   Useful for diagnosing whether the model found the right location but used a
 *   category name the gabarito doesn't accept.
 */
export function matchRun(
  findings: Finding[],
  expected: ExpectedEntry[],
  projectDir: string,
  mode: "location" | "strict" = "strict"
): MatchResult {
  const vulnEntries = expected.filter((e) => e.kind === "vuln");
  const safeEntries = expected.filter((e) => e.kind === "safe");
  const matchedIndices = new Set<number>();

  const truePositives: MatchResult["truePositives"] = [];
  const falsePositives: MatchResult["falsePositives"] = [];

  for (const finding of findings) {
    const relFile = normalizeRelPath(finding.file, projectDir);
    let matchedIdx = -1;

    for (let i = 0; i < vulnEntries.length; i++) {
      if (matchedIndices.has(i)) continue;
      const entry = vulnEntries[i]!;
      if (entry.file !== relFile) continue;
      if (!linesOverlap(finding, entry)) continue;
      if (mode === "strict") {
        const allCats = [entry.category, ...(entry.acceptCategories ?? [])];
        if (!allCats.includes(finding.category)) continue;
      }
      matchedIdx = i;
      break;
    }

    if (matchedIdx >= 0) {
      matchedIndices.add(matchedIdx);
      truePositives.push({
        entryId: vulnEntries[matchedIdx]!.id,
        finding,
        entry: vulnEntries[matchedIdx]!,
      });
    } else {
      const safeEntry = safeEntries.find(
        (entry) => entry.file === relFile && linesOverlap(finding, entry)
      );
      falsePositives.push({
        finding,
        inSafeRegion: safeEntry !== undefined,
        safeEntryId: safeEntry?.id,
      });
    }
  }

  const falseNegatives = vulnEntries.filter((_, i) => !matchedIndices.has(i));

  return { truePositives, falseNegatives, falsePositives };
}

/**
 * Annotates each finding with its match outcome in both strict and location
 * criteria, and normalises the file path to be relative to projectDir.
 *
 * `matchedStrict` / `matchedLocation` is the gabarito id (vuln-XXX or safe-XXX)
 * when the finding was matched, or "nenhum" when it was an unmatched FP.
 */
export function annotateFindings(
  findings: Finding[],
  strictMatch: MatchResult,
  locationMatch: MatchResult,
  projectDir: string
): FindingMatchInfo[] {
  const buildIdMap = (match: MatchResult): Map<string, string> => {
    const m = new Map<string, string>();
    for (const tp of match.truePositives) {
      m.set(tp.finding.id, tp.entryId);
    }
    for (const fp of match.falsePositives) {
      m.set(fp.finding.id, fp.safeEntryId ?? "nenhum");
    }
    return m;
  };

  const strictMap = buildIdMap(strictMatch);
  const locationMap = buildIdMap(locationMatch);

  return findings.map((f) => ({
    file: normalizeRelPath(f.file, projectDir),
    startLine: f.startLine,
    endLine: f.endLine,
    severity: f.severity,
    category: f.category,
    origin: f.origin,
    technicalDescription: f.technicalDescription,
    matchedStrict: strictMap.get(f.id) ?? "nenhum",
    matchedLocation: locationMap.get(f.id) ?? "nenhum",
  }));
}

/**
 * Annotates discarded findings with a location match against the gabarito and
 * relativises the file path. Category matching is not applied — discarded
 * findings are defensive by definition and would not match vuln categories.
 */
export function annotateDiscardedFindings(
  discarded: DiscardedFinding[],
  expected: ExpectedEntry[],
  projectDir: string
): DiscardedFindingMatchInfo[] {
  const vulnEntries = expected.filter((e) => e.kind === "vuln");
  const safeEntries = expected.filter((e) => e.kind === "safe");

  return discarded.map((f) => {
    const relFile = normalizeRelPath(f.file, projectDir);

    const vulnMatch = vulnEntries.find((e) => e.file === relFile && linesOverlap(f, e));
    if (vulnMatch) {
      return { ...f, file: relFile, matchedLocation: vulnMatch.id };
    }
    const safeMatch = safeEntries.find((e) => e.file === relFile && linesOverlap(f, e));
    return { ...f, file: relFile, matchedLocation: safeMatch?.id ?? "nenhum" };
  });
}

// ---------------------------------------------------------------------------
// Metrics computation (exported for tests)
// ---------------------------------------------------------------------------

function safeDivide(num: number, den: number): number {
  return den === 0 ? 0 : num / den;
}

export function computeMetrics(
  match: MatchResult,
  expected: ExpectedEntry[],
  extra: {
    findingsPerFile: Record<string, number>;
    feedbacksGenerated: number;
    discardedByCategory: Record<string, number>;
    totalCostUsd: number;
    durationMs: number;
  }
): RunMetrics {
  const { truePositives: tps, falseNegatives: fns, falsePositives: fps } = match;

  const tp = tps.length;
  const fn = fns.length;
  const fp = fps.length;

  const triageVulns = expected.filter((e) => e.kind === "vuln" && e.origin === "triage");
  const analysisVulns = expected.filter((e) => e.kind === "vuln" && e.origin === "analysis");

  const triageTps = tps.filter((t) => t.finding.origin === "triage");
  const analysisTps = tps.filter((t) => t.finding.origin === "analysis");
  const triageFps = fps.filter((f) => f.finding.origin === "triage");
  const analysisFps = fps.filter((f) => f.finding.origin === "analysis");
  const triageFns = fns.filter((e) => e.origin === "triage");
  const analysisFns = fns.filter((e) => e.origin === "analysis");

  return {
    tp,
    fp,
    fn,
    precision: safeDivide(tp, tp + fp),
    recall: safeDivide(tp, tp + fn),
    triageTp: triageTps.length,
    triageFp: triageFps.length,
    triageFn: triageFns.length,
    triagePrecision: safeDivide(triageTps.length, triageTps.length + triageFps.length),
    triageRecall: safeDivide(triageTps.length, triageVulns.length),
    analysisTp: analysisTps.length,
    analysisFp: analysisFps.length,
    analysisFn: analysisFns.length,
    analysisPrecision: safeDivide(analysisTps.length, analysisTps.length + analysisFps.length),
    analysisRecall: safeDivide(analysisTps.length, analysisVulns.length),
    fpInSafeRegion: fps.filter((f) => f.inSafeRegion).length,
    falseNegativeIds: fns.map((e) => e.id),
    findingsPerFile: extra.findingsPerFile,
    feedbacksGenerated: extra.feedbacksGenerated,
    discardedByCategory: extra.discardedByCategory,
    totalCostUsd: extra.totalCostUsd,
    durationMs: extra.durationMs,
  };
}

// ---------------------------------------------------------------------------
// Aggregation across N runs (exported for tests)
// ---------------------------------------------------------------------------

type NumericRunKey = keyof Omit<
  RunMetrics,
  "falseNegativeIds" | "findingsPerFile" | "discardedByCategory"
>;

const NUMERIC_KEYS: NumericRunKey[] = [
  "tp",
  "fp",
  "fn",
  "precision",
  "recall",
  "triageTp",
  "triageFp",
  "triageFn",
  "triagePrecision",
  "triageRecall",
  "analysisTp",
  "analysisFp",
  "analysisFn",
  "analysisPrecision",
  "analysisRecall",
  "fpInSafeRegion",
  "feedbacksGenerated",
  "totalCostUsd",
  "durationMs",
];

export function aggregateRuns(results: RunMetrics[], expected: ExpectedEntry[]): AggregatedResults {
  if (results.length === 0) throw new Error("No results to aggregate");
  const n = results.length;

  const metrics = {} as AggregatedResults["metrics"];

  for (const key of NUMERIC_KEYS) {
    const values = results.map((r) => r[key] as number);
    const mean = values.reduce((s, v) => s + v, 0) / n;
    const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / n;
    (metrics as Record<string, { mean: number; stddev: number }>)[key] = {
      mean,
      stddev: Math.sqrt(variance),
    };
  }

  const vulnEntries = expected.filter((e) => e.kind === "vuln");
  const vulnDetectionRate: AggregatedResults["vulnDetectionRate"] = {};
  for (const entry of vulnEntries) {
    const found = results.filter((r) => !r.falseNegativeIds.includes(entry.id)).length;
    vulnDetectionRate[entry.id] = { found, total: n, rate: found / n };
  }

  return {
    runs: n,
    metrics,
    vulnDetectionRate,
    perRunFalseNegatives: results.map((r) => r.falseNegativeIds),
    perRunFindingsPerFile: results.map((r) => r.findingsPerFile),
    perRunDiscardedByCategory: results.map((r) => r.discardedByCategory),
  };
}

// ---------------------------------------------------------------------------
// Single-run pipeline execution
// ---------------------------------------------------------------------------

interface RunOpts {
  noFeedback: boolean;
}

interface RunBundle {
  strict: RunMetrics;
  location: RunMetrics;
  rawFindings: Finding[];
  annotatedFindings: FindingMatchInfo[];
  discardedAnnotated: DiscardedFindingMatchInfo[];
}

async function runOnce(
  projectDir: string,
  expected: ExpectedEntry[],
  opts: RunOpts
): Promise<RunBundle> {
  const start = Date.now();
  const provider = new AnthropicProvider();

  const triageFindings = await scanWorkspace(projectDir);

  let analysisTokens: TokenUsage | undefined;
  const rawAnalysisFindings = await analyzeProject(
    projectDir,
    triageFindings,
    provider,
    undefined,
    (u) => {
      analysisTokens = u;
    }
  );

  const {
    findings: allFindings,
    discardedByCategory,
    discardedFindings,
  } = postProcessFindings(triageFindings, rawAnalysisFindings);

  let feedbacksGenerated = 0;
  let feedbackTokens: TokenUsage | undefined;

  if (!opts.noFeedback) {
    const codeMap = buildCodeMap(allFindings);
    const feedbacks = await generateFeedback(
      allFindings,
      codeMap,
      provider,
      "pt-BR",
      undefined,
      (u) => {
        feedbackTokens = u;
      },
      projectDir
    );
    feedbacksGenerated = feedbacks.length;
  }

  const strictMatch = matchRun(allFindings, expected, projectDir, "strict");
  const locationMatch = matchRun(allFindings, expected, projectDir, "location");

  const findingsPerFile: Record<string, number> = {};
  for (const f of allFindings) {
    const relFile = normalizeRelPath(f.file, projectDir);
    findingsPerFile[relFile] = (findingsPerFile[relFile] ?? 0) + 1;
  }

  const discardedByCategoryRec: Record<string, number> = {};
  for (const [cat, count] of discardedByCategory.entries()) {
    discardedByCategoryRec[cat] = count;
  }

  const totalCostUsd =
    (analysisTokens?.estimatedCostUsd ?? 0) + (feedbackTokens?.estimatedCostUsd ?? 0);

  const extra = {
    findingsPerFile,
    feedbacksGenerated,
    discardedByCategory: discardedByCategoryRec,
    totalCostUsd,
    durationMs: Date.now() - start,
  };

  return {
    strict: computeMetrics(strictMatch, expected, extra),
    location: computeMetrics(locationMatch, expected, extra),
    rawFindings: allFindings,
    annotatedFindings: annotateFindings(allFindings, strictMatch, locationMatch, projectDir),
    discardedAnnotated: annotateDiscardedFindings(discardedFindings, expected, projectDir),
  };
}

// ---------------------------------------------------------------------------
// Console output helpers
// ---------------------------------------------------------------------------

function pct(value: number): string {
  return (value * 100).toFixed(1) + "%";
}

function col(s: string, width: number): string {
  return s.padEnd(width);
}

function printDualRunSummary(strict: RunMetrics, location: RunMetrics, runNumber: number): void {
  const W = 28;
  const C = 12;
  console.log(`\n  Run ${runNumber} results:`);
  console.log(`  ${"─".repeat(52)}`);
  console.log(`  ${col("", W)}${col("LOCATION", C)}STRICT`);
  console.log(
    `  ${col("Overall  TP/FP/FN:", W)}` +
      `${col(`${location.tp}/${location.fp}/${location.fn}`, C)}` +
      `${strict.tp}/${strict.fp}/${strict.fn}`
  );
  console.log(
    `  ${col("         Precision:", W)}${col(pct(location.precision), C)}${pct(strict.precision)}`
  );
  console.log(
    `  ${col("         Recall:", W)}${col(pct(location.recall), C)}${pct(strict.recall)}`
  );
  console.log(
    `  ${col("Triage   TP/FP/FN:", W)}` +
      `${col(`${location.triageTp}/${location.triageFp}/${location.triageFn}`, C)}` +
      `${strict.triageTp}/${strict.triageFp}/${strict.triageFn}`
  );
  console.log(
    `  ${col("         P/R:", W)}` +
      `${col(`${pct(location.triagePrecision)}/${pct(location.triageRecall)}`, C)}` +
      `${pct(strict.triagePrecision)}/${pct(strict.triageRecall)}`
  );
  console.log(
    `  ${col("Analysis TP/FP/FN:", W)}` +
      `${col(`${location.analysisTp}/${location.analysisFp}/${location.analysisFn}`, C)}` +
      `${strict.analysisTp}/${strict.analysisFp}/${strict.analysisFn}`
  );
  console.log(
    `  ${col("         P/R:", W)}` +
      `${col(`${pct(location.analysisPrecision)}/${pct(location.analysisRecall)}`, C)}` +
      `${pct(strict.analysisPrecision)}/${pct(strict.analysisRecall)}`
  );
  console.log(
    `  ${col("FPs in safe region:", W)}` +
      `${col(`${location.fpInSafeRegion}/${location.fp}`, C)}` +
      `${strict.fpInSafeRegion}/${strict.fp}`
  );
  if (location.falseNegativeIds.length > 0) {
    console.log(`  FNs (location): ${location.falseNegativeIds.join(", ")}`);
  }
  if (strict.falseNegativeIds.length > 0) {
    console.log(`  FNs (strict):   ${strict.falseNegativeIds.join(", ")}`);
  }
  console.log(`  Cost: US$ ${strict.totalCostUsd.toFixed(4)}  |  Duration: ${strict.durationMs}ms`);
  if (strict.feedbacksGenerated > 0) {
    console.log(`  Feedbacks generated: ${strict.feedbacksGenerated}`);
  }
}

function printDualAggregatedSummary(
  strictAgg: AggregatedResults,
  locationAgg: AggregatedResults
): void {
  const sm = strictAgg.metrics;
  const lm = locationAgg.metrics;
  console.log(`\n${"═".repeat(60)}`);
  console.log(`Aggregated results over ${strictAgg.runs} runs:`);
  console.log(`  ${"─".repeat(52)}`);
  console.log(`  ${col("", 28)}${col("LOCATION", 14)}STRICT`);
  console.log(
    `  ${col("Precision:", 28)}` +
      `${col(`${pct(lm.precision.mean)} ± ${pct(lm.precision.stddev)}`, 14)}` +
      `${pct(sm.precision.mean)} ± ${pct(sm.precision.stddev)}`
  );
  console.log(
    `  ${col("Recall:", 28)}` +
      `${col(`${pct(lm.recall.mean)} ± ${pct(lm.recall.stddev)}`, 14)}` +
      `${pct(sm.recall.mean)} ± ${pct(sm.recall.stddev)}`
  );
  console.log(
    `  ${col("Analysis P:", 28)}` +
      `${col(`${pct(lm.analysisPrecision.mean)} ± ${pct(lm.analysisPrecision.stddev)}`, 14)}` +
      `${pct(sm.analysisPrecision.mean)} ± ${pct(sm.analysisPrecision.stddev)}`
  );
  console.log(
    `  ${col("Analysis R:", 28)}` +
      `${col(`${pct(lm.analysisRecall.mean)} ± ${pct(lm.analysisRecall.stddev)}`, 14)}` +
      `${pct(sm.analysisRecall.mean)} ± ${pct(sm.analysisRecall.stddev)}`
  );
  console.log(
    `  ${col("Cost/run:", 28)}` +
      `US$ ${sm.totalCostUsd.mean.toFixed(4)} ± ${sm.totalCostUsd.stddev.toFixed(4)}`
  );
  console.log(`\n  Vulnerability detection rate (strict / location):`);
  for (const id of Object.keys(strictAgg.vulnDetectionRate)) {
    const s = strictAgg.vulnDetectionRate[id]!;
    const l = locationAgg.vulnDetectionRate[id]!;
    console.log(
      `    ${id}: strict ${s.found}/${s.total} (${pct(s.rate)})` +
        `  location ${l.found}/${l.total} (${pct(l.rate)})`
    );
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error(
      "Error: ANTHROPIC_API_KEY is not set. Export it before running npm run validate."
    );
    process.exit(1);
  }

  const args = process.argv.slice(2).filter((a) => a !== "--");
  let runs = 1;
  let noFeedback = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--runs" && args[i + 1]) {
      runs = parseInt(args[i + 1]!, 10);
      i++;
    } else if (args[i] === "--no-feedback") {
      noFeedback = true;
    }
  }

  const repoRoot = resolve(__dirname, "../../..");
  const projectDir = join(repoRoot, "validation", "project");
  const expectedPath = join(repoRoot, "validation", "expected.json");

  const expected: ExpectedEntry[] = JSON.parse(readFileSync(expectedPath, "utf-8"));
  const vulnCount = expected.filter((e) => e.kind === "vuln").length;

  console.log(`\nFlyCheck Validation`);
  console.log(`  Project : validation/project`);
  console.log(`  Runs    : ${runs}`);
  console.log(`  Feedback: ${noFeedback ? "skipped (--no-feedback)" : "enabled"}`);
  console.log(`  Expected vulnerabilities: ${vulnCount}`);

  const strictResults: RunMetrics[] = [];
  const locationResults: RunMetrics[] = [];
  const rawFindingsRuns: Finding[][] = [];
  const perRunData: Array<{
    run: number;
    strict: RunMetrics;
    location: RunMetrics;
    findings: FindingMatchInfo[];
  }> = [];

  for (let i = 0; i < runs; i++) {
    console.log(`\n${"─".repeat(50)}`);
    const bundle = await runOnce(projectDir, expected, { noFeedback });
    strictResults.push(bundle.strict);
    locationResults.push(bundle.location);
    rawFindingsRuns.push(bundle.rawFindings);
    perRunData.push({
      run: i + 1,
      strict: bundle.strict,
      location: bundle.location,
      findings: bundle.annotatedFindings,
      discardedFindings: bundle.discardedAnnotated,
    });
    printDualRunSummary(bundle.strict, bundle.location, i + 1);
  }

  const resultsDir = join(repoRoot, "validation", "results");
  mkdirSync(resultsDir, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outputPath = join(resultsDir, `${timestamp}.json`);

  const vulnEntries = expected.filter((e) => e.kind === "vuln");

  let output: unknown;
  if (runs > 1) {
    const strictAgg = aggregateRuns(strictResults, expected);
    const locationAgg = aggregateRuns(locationResults, expected);
    printDualAggregatedSummary(strictAgg, locationAgg);
    output = {
      runs,
      strict: { aggregated: strictAgg },
      location: { aggregated: locationAgg },
      perRun: perRunData,
    };
  } else {
    const strictRate: AggregatedResults["vulnDetectionRate"] = {};
    const locationRate: AggregatedResults["vulnDetectionRate"] = {};
    for (const entry of vulnEntries) {
      const foundStrict = strictResults[0]!.falseNegativeIds.includes(entry.id) ? 0 : 1;
      strictRate[entry.id] = { found: foundStrict, total: 1, rate: foundStrict };
      const foundLoc = locationResults[0]!.falseNegativeIds.includes(entry.id) ? 0 : 1;
      locationRate[entry.id] = { found: foundLoc, total: 1, rate: foundLoc };
    }
    // Normalize file paths in rawFindings for readability
    const rawFindings = rawFindingsRuns[0]!.map((f) => ({
      ...f,
      file: normalizeRelPath(f.file, projectDir),
    }));
    output = {
      runs: 1,
      strict: { metrics: strictResults[0], vulnDetectionRate: strictRate },
      location: { metrics: locationResults[0], vulnDetectionRate: locationRate },
      rawFindings,
    };
  }

  writeFileSync(outputPath, JSON.stringify(output, null, 2), "utf-8");
  const relOut = `validation/results/${timestamp}.json`;
  console.log(`\nResults saved to ${relOut}`);
}

if (process.argv[1]?.endsWith("validate.ts") || process.argv[1]?.endsWith("validate.js")) {
  main().catch((err: unknown) => {
    console.error("Validate script failed:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
