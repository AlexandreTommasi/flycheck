import { readFileSync } from "fs";
import { findFiles } from "../triage/files";
import { Finding, generateFindingId } from "../types";
import type { ErrorReporter } from "../logging/types";
import type { AIProvider, TokenUsage } from "../providers/types";
import { expandToBlock, deduplicateFindings } from "../shared/expandToBlock";

// Safety net applied after the LLM response — configurable constants.
// MAX_FINDINGS_PER_FILE caps critical/important findings from analysis per file.
// FEEDBACK_SEVERITIES controls which severities are forwarded to the Feedback agent.
export const MAX_FINDINGS_PER_FILE = 3;
export const FEEDBACK_SEVERITIES = new Set<Finding["severity"]>(["critical", "important"]);

const SEVERITY_ORDER: Record<Finding["severity"], number> = {
  critical: 0,
  important: 1,
  suggestion: 2,
};

// Deterministic noise filter: analysis findings in these categories (or matching
// the prefix patterns) are downgraded to "suggestion" and excluded from Feedback,
// unless a Triage finding in the same file has overlapping line ranges.
// Rationale: beginners shouldn't be overwhelmed with defensive-robustness advice —
// only problems with security or correctness impact matter at this stage.
export const DEFENSIVE_CATEGORIES = new Set([
  "missing-validation",
  "missing-input-validation",
  "missing-error-handling",
  "unhandled-error",
  "unhandled-error-edge-case",
  "unhandled-edge-case",
  "unhandled-async-error",
  "unhandled-rejection",
  "missing-null-check",
  "missing-response-validation",
  "incomplete-logic",
  "uninitialized-resource",
  "missing-configuration",
  "incorrect-string-concatenation",
  "unsafe-string-accumulation",
  "unvalidated-input-usage",
  "dangerous-logic",
  "dangerous-api-assumption",
  "unsafe-data-access",
]);

// Prefix patterns cover LLM variants not in the exact list above.
const DEFENSIVE_PREFIXES = [
  "missing-",
  "unhandled-",
  "unsafe-data-",
  "unconfigured-",
  "resource-leak",
  "incomplete-",
  "data-corruption-",
];

export function isDefensiveCategory(category: string): boolean {
  return (
    DEFENSIVE_CATEGORIES.has(category) ||
    DEFENSIVE_PREFIXES.some((prefix) => category.startsWith(prefix))
  );
}

function rangesOverlap(a: Finding, b: Finding): boolean {
  return a.startLine <= b.endLine && b.startLine <= a.endLine;
}

// The 5 categories the Triage agent detects deterministically.
// Analysis findings marked "critical" in any OTHER category are capped at "important"
// because the LLM tends to over-escalate severity for categories it invented.
export const TRIAGE_CRITICAL_CATEGORIES = new Set([
  "dangerous-eval",
  "sql-injection",
  "exposed-secret",
  "tls-disabled",
  "unsafe-innerHTML",
]);

export interface DefensiveFilterResult {
  findings: Finding[];
  /** Counts how many analysis findings were downgraded to suggestion, keyed by category. */
  downgradedByCategory: Map<string, number>;
  /** Counts how many analysis critical findings were capped to important, keyed by category. */
  cappedCriticalByCategory: Map<string, number>;
}

/**
 * Applies two normalisation passes to analysis findings:
 *
 * 1. Defensive-category findings without a triage overlap are downgraded to "suggestion".
 * 2. "critical" findings whose category is NOT in TRIAGE_CRITICAL_CATEGORIES are capped
 *    at "important" (the LLM cannot reliably establish exploitability for novel categories).
 *
 * Triage findings are never modified — pass them in only for the overlap check.
 */
export function applyDefensiveFilter(
  analysisFindings: Finding[],
  triageFindings: Finding[]
): DefensiveFilterResult {
  const downgradedByCategory = new Map<string, number>();
  const cappedCriticalByCategory = new Map<string, number>();
  const findings: Finding[] = [];

  for (const finding of analysisFindings) {
    // Pass 1: defensive category without triage overlap → suggestion
    if (isDefensiveCategory(finding.category)) {
      const hasTriageOverlap = triageFindings.some(
        (t) => t.file === finding.file && rangesOverlap(t, finding)
      );
      if (!hasTriageOverlap) {
        findings.push({ ...finding, severity: "suggestion" });
        downgradedByCategory.set(
          finding.category,
          (downgradedByCategory.get(finding.category) ?? 0) + 1
        );
        continue;
      }
    }

    // Pass 2: critical outside triage categories → important
    if (finding.severity === "critical" && !TRIAGE_CRITICAL_CATEGORIES.has(finding.category)) {
      findings.push({ ...finding, severity: "important" });
      cappedCriticalByCategory.set(
        finding.category,
        (cappedCriticalByCategory.get(finding.category) ?? 0) + 1
      );
      continue;
    }

    findings.push(finding);
  }

  return { findings, downgradedByCategory, cappedCriticalByCategory };
}

/**
 * Deduplicates findings that come from ANY origin (triage + analysis combined)
 * whose line ranges overlap within the same file.
 *
 * When two findings overlap, the one with higher severity wins.
 * Tiebreaker: triage > analysis; within the same origin, the first in the
 * sorted order is kept.
 *
 * Call this on the combined list BEFORE forwarding to the Feedback agent,
 * so that the feedback count matches what is actually executed.
 */
export function deduplicateByRange(findings: Finding[]): Finding[] {
  const byFile = new Map<string, Finding[]>();
  for (const f of findings) {
    const group = byFile.get(f.file) ?? [];
    byFile.set(f.file, group);
    group.push(f);
  }

  const result: Finding[] = [];
  for (const group of byFile.values()) {
    const sorted = [...group].sort((a, b) => a.startLine - b.startLine);
    const merged: Finding[] = [];
    for (const f of sorted) {
      const last = merged[merged.length - 1];
      if (last && f.startLine <= last.endLine) {
        merged[merged.length - 1] = pickBest(last, f);
      } else {
        merged.push(f);
      }
    }
    result.push(...merged);
  }
  return result;
}

function pickBest(a: Finding, b: Finding): Finding {
  const sa = SEVERITY_ORDER[a.severity];
  const sb = SEVERITY_ORDER[b.severity];
  if (sa < sb) return a;
  if (sb < sa) return b;
  if (a.origin === "triage" && b.origin !== "triage") return a;
  if (b.origin === "triage" && a.origin !== "triage") return b;
  return a;
}

function addUsage(acc: TokenUsage, delta: TokenUsage): TokenUsage {
  return {
    inputTokens: acc.inputTokens + delta.inputTokens,
    outputTokens: acc.outputTokens + delta.outputTokens,
    cacheCreationTokens:
      (acc.cacheCreationTokens ?? 0) + (delta.cacheCreationTokens ?? 0) || undefined,
    cacheReadTokens: (acc.cacheReadTokens ?? 0) + (delta.cacheReadTokens ?? 0) || undefined,
    estimatedCostUsd: acc.estimatedCostUsd + delta.estimatedCostUsd,
  };
}

const ZERO_USAGE: TokenUsage = { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 };

/** First lines of a stack trace — enough to locate the failure, no payload. */
function shortStack(error: unknown, lines = 3): string | undefined {
  if (!(error instanceof Error) || !error.stack) return undefined;
  return error.stack.split("\n").slice(0, lines).join("\n");
}

/** Best-effort provider label for the log ("AnthropicProvider" → "anthropic"). */
function providerName(provider: AIProvider): string {
  return provider.constructor.name.replace(/Provider$/, "").toLowerCase() || "unknown";
}

export async function analyzeProject(
  rootPath: string,
  triageFindings: Finding[],
  provider: AIProvider,
  onError?: ErrorReporter,
  onTotalUsage?: (usage: TokenUsage) => void
): Promise<Finding[]> {
  const files = await findFiles(rootPath);
  const result: Finding[] = [];
  let accUsage = ZERO_USAGE;

  for (const file of files) {
    let code: string;
    try {
      code = readFileSync(file, "utf-8");
    } catch {
      console.warn(`[flycheck] Could not read file: ${file}`);
      continue;
    }

    const fileTriageFindings = triageFindings.filter((f) => f.file === file);

    let rawFindings;
    try {
      rawFindings = await provider.analyzeCode(code, fileTriageFindings, file, (u) => {
        accUsage = addUsage(accUsage, u);
      });
    } catch (err) {
      // A provider failure here still aborts the run, as before — but it no
      // longer vanishes: the log keeps enough to investigate afterwards.
      onError?.({
        errorType: "api-exception",
        provider: providerName(provider),
        file,
        message: err instanceof Error ? err.message : String(err),
        stack: shortStack(err),
      });
      throw err;
    }

    const totalLines = code.split("\n").length;
    const fileFindings: Finding[] = [];

    for (const raw of rawFindings) {
      if (raw.startLine < 1 || raw.startLine > totalLines) {
        onError?.({
          errorType: "api-exception",
          provider: providerName(provider),
          file,
          message: `Finding discarded: startLine ${raw.startLine} is out of bounds (file has ${totalLines} lines)`,
        });
        continue;
      }

      const { startLine, endLine } = expandToBlock(code, raw.startLine, raw.endLine, {
        fileName: file,
      });

      fileFindings.push({
        id: generateFindingId(file, startLine, raw.category),
        file,
        startLine,
        endLine,
        severity: raw.severity,
        category: raw.category,
        origin: "analysis",
        technicalDescription: raw.technicalDescription,
      });
    }

    const deduplicated = deduplicateFindings(fileFindings);
    // Safety net: cap critical/important at MAX_FINDINGS_PER_FILE per file (suggestions uncapped).
    const critImp = deduplicated
      .filter((f) => f.severity !== "suggestion")
      .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
      .slice(0, MAX_FINDINGS_PER_FILE);
    const suggestions = deduplicated.filter((f) => f.severity === "suggestion");
    result.push(...critImp, ...suggestions);
  }

  onTotalUsage?.(accUsage);
  return result;
}
