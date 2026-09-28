import { appendFileSync, mkdirSync } from "fs";
import * as path from "path";
import type { PipelineErrorEvent, RunSummary } from "./types";

export const RUNS_FILE = "runs.jsonl";
export const ERRORS_FILE = "errors.jsonl";

/**
 * Where the JSONL files live.
 *
 * Defaults to `packages/core/logs`, resolved from this module's own location so
 * it does not depend on the current working directory — the pipeline is started
 * from the terminal (cwd = packages/core) and from the extension host (cwd =
 * anywhere). `__dirname` is `src/logging` under tsx and `dist/logging` after a
 * build; both resolve two levels up to the package root.
 *
 * `FLYCHECK_LOG_DIR` overrides it, which is what the tests use.
 */
export function resolveLogDir(): string {
  return process.env.FLYCHECK_LOG_DIR ?? path.resolve(__dirname, "..", "..", "logs");
}

function appendLine(logDir: string, fileName: string, record: object): void {
  mkdirSync(logDir, { recursive: true });
  appendFileSync(path.join(logDir, fileName), `${JSON.stringify(record)}\n`, "utf-8");
}

/** Appends one line to `runs.jsonl`. Never carries source code or LLM output. */
export function appendRunSummary(summary: RunSummary, logDir: string = resolveLogDir()): void {
  appendLine(logDir, RUNS_FILE, summary);
}

/**
 * Appends one line to `errors.jsonl`. May carry raw LLM output — the caller is
 * responsible for masking it first (see `runLogger.ts`).
 */
export function appendErrorEvent(
  event: PipelineErrorEvent,
  logDir: string = resolveLogDir()
): void {
  appendLine(logDir, ERRORS_FILE, event);
}
