import type { Finding, SupportedLanguage } from "../types";
import { appendErrorEvent, appendRunSummary, resolveLogDir } from "./logWriter";
import { maskSecrets } from "./maskSecrets";
import { createRunId } from "./runId";
import type { ErrorReporter, PipelineErrorEvent, ReportedError, RunSummary } from "./types";

export interface RunLoggerOptions {
  /** Folder NAME being analyzed — never the absolute path (see RunSummary). */
  targetPath: string;
  /** Overrides the default log directory. Mostly useful for tests. */
  logDir?: string;
}

/** Everything the orchestrator knows only once the run is over. */
export interface RunStats {
  totalFiles: number;
  triageFindings: number;
  analysisFindings: number;
  feedbacksGenerated: number;
  feedbacksExcluded: number;
  findings: Finding[];
  language?: SupportedLanguage;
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
  const counts = { critical: 0, important: 0, suggestion: 0 };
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

      // Masking happens here, at the single write point, so no caller can
      // forget it — and it runs for every category, not only exposed-secret.
      if ("rawResponse" in event && typeof event.rawResponse === "string") {
        event.rawResponse = maskSecrets(event.rawResponse);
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
        language: stats.language ?? "pt-BR",
        durationMs: Date.now() - startedAt,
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
