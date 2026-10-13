import type { SupportedLanguage } from "../types";

/** Token and cost totals for one agent across all its LLM calls in a single run. */
export interface AgentTokenSummary {
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  estimatedCostUsd: number;
}

/**
 * One line of `runs.jsonl` — a statistical summary of a single pipeline run.
 *
 * Privacy contract: this record NEVER carries source code or LLM output.
 * Only counts, categories and the target folder NAME (not its absolute path,
 * which would leak the personal directory layout of whoever ran the pipeline).
 */
export interface RunSummary {
  runId: string;
  timestamp: string;
  targetPath: string;
  totalFiles: number;
  triageFindings: number;
  analysisFindings: number;
  totalFindings: number;
  feedbacksGenerated: number;
  feedbacksExcluded: number;
  findingsBySeverity: Record<"critical" | "important", number>;
  discardedByCategory?: Record<string, number>;
  discardedTotal?: number;
  language: SupportedLanguage;
  durationMs: number;
  analysisTokens?: AgentTokenSummary;
  feedbackTokens?: AgentTokenSummary;
}

/** Fields shared by every line of `errors.jsonl`. */
interface BaseErrorEvent {
  runId: string;
  timestamp: string;
  message: string;
}

/** Feedback discarded because the model hit `max_tokens` mid tool call. */
export interface TruncationErrorEvent extends BaseErrorEvent {
  errorType: "truncation";
  findingId: string;
  category: string;
  file: string;
  stopReason: string;
  rawResponse: string;
}

/** Feedback discarded because one or more fields failed validation. */
export interface ValidationErrorEvent extends BaseErrorEvent {
  errorType: "validation";
  findingId: string;
  category: string;
  file: string;
  invalidFields: string[];
  rawResponse: string;
}

/**
 * The provider call itself failed (network, auth, rate limit). Usually there is
 * no `rawResponse` because nothing came back — `message` and `stack` are all
 * the information available.
 */
export interface ApiExceptionErrorEvent extends BaseErrorEvent {
  errorType: "api-exception";
  provider: string;
  stack?: string;
  findingId?: string;
  category?: string;
  file?: string;
}

export type PipelineErrorEvent =
  TruncationErrorEvent | ValidationErrorEvent | ApiExceptionErrorEvent;

/**
 * An error event without the fields the logger fills in itself (`runId` and
 * `timestamp`). This is what the agents hand to the reporter.
 */
export type ReportedError =
  | Omit<TruncationErrorEvent, "runId" | "timestamp">
  | Omit<ValidationErrorEvent, "runId" | "timestamp">
  | Omit<ApiExceptionErrorEvent, "runId" | "timestamp">;

/**
 * Callback the orchestrator injects into the agents so they can report an
 * anomaly without writing to disk themselves — agents stay side-effect free
 * and remain testable without touching the filesystem.
 */
export type ErrorReporter = (event: ReportedError) => void;
