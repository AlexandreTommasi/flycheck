import * as path from "path";
import type { DiscardedFinding, Finding, SupportedLanguage } from "../types";
import { appendErrorEvent, appendRunSummary, resolveLogDir } from "./logWriter";
import { maskSecrets } from "./maskSecrets";
import { createRunId } from "./runId";
import { scrubPaths } from "./scrubPaths";
import type {
  AgentTokenSummary,
  ErrorReporter,
  PipelineErrorEvent,
  ReportedError,
  RunSummary,
} from "./types";
import type { TokenUsage } from "../providers/types";

export interface RunLoggerOptions {
  /** Folder NAME being analyzed — never the absolute path (see RunSummary). */
  targetPath: string;
  /** Absolute path of the folder being analyzed — used to relativize `file` in errors. */
  rootPath?: string;
  /** Overrides the default log directory. Mostly useful for tests. */
  logDir?: string;
}

/**
 * Returns `file` relative to `rootPath` with forward slashes, so `errors.jsonl`
 * never records an absolute path with the user's personal directory layout.
 * Falls back to `path.basename(file)` when the file is outside the root or
 * `rootPath` is not provided.
 */
function relativizeFile(file: string, rootPath: string | undefined): string {
  if (!rootPath) return path.basename(file).replace(/\\/g, "/");
  const rel = path.relative(rootPath, file).replace(/\\/g, "/");
  return rel.startsWith("..") ? path.basename(file).replace(/\\/g, "/") : rel;
}

/** Everything the orchestrator knows only once the run is over. */
export interface RunStats {
  totalFiles: number;
  triageFindings: number;
  analysisFindings: number;
  feedbacksGenerated: number;
  feedbacksExcluded: number;
  findings: Finding[];
  discardedByCategory?: Map<string, number>;
  discardedFindings?: DiscardedFinding[];
  language?: SupportedLanguage;
  analysisTokens?: TokenUsage;
  feedbackTokens?: TokenUsage;
}

function toAgentTokenSummary(u: TokenUsage): AgentTokenSummary {
  return {
    inputTokens: u.inputTokens,
    outputTokens: u.outputTokens,
    cacheCreationTokens: u.cacheCreationTokens ?? 0,
    cacheReadTokens: u.cacheReadTokens ?? 0,
    estimatedCostUsd: u.estimatedCostUsd,
  };
}

export interface RunLogger {
  /** Shared by the `runs.jsonl` line and every `errors.jsonl` line of this run. */
  readonly runId: string;
  /** Injected into the agents as their `onError` callback. */
  readonly reportError: ErrorReporter;
  /** Writes the `runs.jsonl` line. Call once, at the end of the run. */
  finish(stats: RunStats): RunSummary;
}

function countBySeverity(findings: Finding[]): RunSummary["findingsBySeverity"] {
  const counts = { critical: 0, important: 0 };
  for (const finding of findings) {
    counts[finding.severity] += 1;
  }
  return counts;
}

/**
 * Creates the logger for a single pipeline run.
 *
 * This is the only place in `core` that writes to disk. The agents stay pure:
 * they receive `reportError` and call it, with no knowledge of files or paths.
 *
 * Logging failures are swallowed on purpose — a broken log must never abort an
 * analysis the user is waiting on.
 */
export function createRunLogger(options: RunLoggerOptions): RunLogger {
  const runId = createRunId();
  const logDir = options.logDir ?? resolveLogDir();
  const startedAt = Date.now();

  const reportError: ErrorReporter = (reported: ReportedError) => {
    try {
      const event = {
        runId,
        timestamp: new Date().toISOString(),
        ...reported,
      } as PipelineErrorEvent;

      // Masking + path-scrubbing at the single write point. Order: mask secrets
      // first so credential patterns are never mis-identified as path prefixes,
      // then strip absolute path prefixes (rootPath → relative, cwd → <cwd>,
      // homedir → ~) so errors.jsonl never records the machine's layout.
      const scrub = (s: string) => scrubPaths(maskSecrets(s), options.rootPath);
      event.message = scrub(event.message);
      if ("stack" in event && typeof event.stack === "string") {
        event.stack = scrub(event.stack);
      }
      if ("rawResponse" in event && typeof event.rawResponse === "string") {
        event.rawResponse = scrub(event.rawResponse);
      }

      // Relativize file paths so errors.jsonl never records the personal
      // directory layout of whoever ran the analysis.
      if ("file" in event && typeof event.file === "string") {
        event.file = relativizeFile(event.file, options.rootPath);
      }

      appendErrorEvent(event, logDir);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[FlyCheck] Não foi possível gravar o log de erro: ${message}`);
    }
  };

  return {
    runId,
    reportError,
    finish(stats: RunStats): RunSummary {
      const discardedByCategory: Record<string, number> | undefined =
        stats.discardedByCategory && stats.discardedByCategory.size > 0
          ? Object.fromEntries(stats.discardedByCategory)
          : undefined;
      const discardedTotal = stats.discardedByCategory
        ? [...stats.discardedByCategory.values()].reduce((s, n) => s + n, 0)
        : undefined;

      const scrub = (s: string) => scrubPaths(maskSecrets(s), options.rootPath);
      const discardedFindings: DiscardedFinding[] | undefined =
        stats.discardedFindings && stats.discardedFindings.length > 0
          ? stats.discardedFindings.map((f) => ({
              file: relativizeFile(f.file, options.rootPath),
              startLine: f.startLine,
              endLine: f.endLine,
              category: f.category,
              severity: f.severity,
              technicalDescription: scrub(f.technicalDescription),
            }))
          : undefined;

      const summary: RunSummary = {
        runId,
        timestamp: new Date().toISOString(),
        targetPath: options.targetPath,
        totalFiles: stats.totalFiles,
        triageFindings: stats.triageFindings,
        analysisFindings: stats.analysisFindings,
        totalFindings: stats.triageFindings + stats.analysisFindings,
        feedbacksGenerated: stats.feedbacksGenerated,
        feedbacksExcluded: stats.feedbacksExcluded,
        findingsBySeverity: countBySeverity(stats.findings),
        ...(discardedByCategory && { discardedByCategory, discardedTotal }),
        ...(discardedFindings && { discardedFindings }),
        language: stats.language ?? "pt-BR",
        durationMs: Date.now() - startedAt,
        ...(stats.analysisTokens && { analysisTokens: toAgentTokenSummary(stats.analysisTokens) }),
        ...(stats.feedbackTokens && { feedbackTokens: toAgentTokenSummary(stats.feedbackTokens) }),
      };

      try {
        appendRunSummary(summary, logDir);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`[FlyCheck] Não foi possível gravar o resumo da execução: ${message}`);
      }

      return summary;
    },
  };
}
