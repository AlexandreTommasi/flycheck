import { mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  appendErrorEvent,
  appendRunSummary,
  ERRORS_FILE,
  resolveLogDir,
  RUNS_FILE,
} from "./logWriter";
import type { PipelineErrorEvent, RunSummary } from "./types";

function makeSummary(overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    runId: "1758400500000-a1b2c3",
    timestamp: "2026-09-20T22:15:00.000Z",
    targetPath: "test-scenarios",
    totalFiles: 14,
    triageFindings: 11,
    analysisFindings: 45,
    totalFindings: 56,
    feedbacksGenerated: 53,
    feedbacksExcluded: 3,
    findingsBySeverity: { critical: 22, important: 30, suggestion: 4 },
    language: "pt-BR",
    durationMs: 184320,
    ...overrides,
  };
}

function makeErrorEvent(overrides: Partial<PipelineErrorEvent> = {}): PipelineErrorEvent {
  return {
    runId: "1758400500000-a1b2c3",
    timestamp: "2026-09-20T22:15:03.000Z",
    errorType: "truncation",
    findingId: "7b222b7022f5",
    category: "sql-injection",
    file: "sql-injection.positive.js",
    stopReason: "max_tokens",
    message: "Feedback truncated by max_tokens",
    rawResponse: "conteúdo parcial",
    ...overrides,
  } as PipelineErrorEvent;
}

describe("logWriter", () => {
  let logDir: string;

  beforeEach(() => {
    logDir = mkdtempSync(path.join(tmpdir(), "flycheck-logs-"));
  });

  afterEach(() => {
    rmSync(logDir, { recursive: true, force: true });
    delete process.env.FLYCHECK_LOG_DIR;
  });

  it("writes one valid JSON line per run summary", () => {
    appendRunSummary(makeSummary(), logDir);

    const lines = readFileSync(path.join(logDir, RUNS_FILE), "utf-8").split("\n").filter(Boolean);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toEqual(makeSummary());
  });

  it("appends instead of overwriting", () => {
    appendRunSummary(makeSummary({ runId: "run-1" }), logDir);
    appendRunSummary(makeSummary({ runId: "run-2" }), logDir);
    appendRunSummary(makeSummary({ runId: "run-3" }), logDir);

    const lines = readFileSync(path.join(logDir, RUNS_FILE), "utf-8").split("\n").filter(Boolean);
    expect(lines).toHaveLength(3);
    expect(lines.map((l) => JSON.parse(l).runId)).toEqual(["run-1", "run-2", "run-3"]);
  });

  it("creates the log directory when it does not exist yet", () => {
    const nested = path.join(logDir, "does", "not", "exist");

    appendErrorEvent(makeErrorEvent(), nested);

    const lines = readFileSync(path.join(nested, ERRORS_FILE), "utf-8").split("\n").filter(Boolean);
    expect(lines).toHaveLength(1);
  });

  it("keeps runs and errors in separate files", () => {
    appendRunSummary(makeSummary(), logDir);
    appendErrorEvent(makeErrorEvent(), logDir);

    const run = JSON.parse(
      readFileSync(path.join(logDir, RUNS_FILE), "utf-8").split("\n")[0]!
    ) as RunSummary;
    const error = JSON.parse(
      readFileSync(path.join(logDir, ERRORS_FILE), "utf-8").split("\n")[0]!
    ) as PipelineErrorEvent;

    // The run summary must never carry raw LLM output — that is the privacy
    // contract that lets runs.jsonl be read (and shared) freely.
    expect(run).not.toHaveProperty("rawResponse");
    expect(error).toHaveProperty("rawResponse");
    expect(error.runId).toBe(run.runId);
  });

  it("keeps multi-line raw output on a single JSONL line", () => {
    appendErrorEvent(makeErrorEvent({ rawResponse: "linha 1\nlinha 2\nlinha 3" }), logDir);

    const lines = readFileSync(path.join(logDir, ERRORS_FILE), "utf-8").split("\n").filter(Boolean);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!).rawResponse).toBe("linha 1\nlinha 2\nlinha 3");
  });
});

describe("resolveLogDir", () => {
  afterEach(() => {
    delete process.env.FLYCHECK_LOG_DIR;
  });

  it("defaults to the logs folder inside packages/core", () => {
    delete process.env.FLYCHECK_LOG_DIR;

    const resolved = resolveLogDir();
    expect(path.basename(resolved)).toBe("logs");
    expect(path.basename(path.dirname(resolved))).toBe("core");
  });

  it("honours FLYCHECK_LOG_DIR", () => {
    process.env.FLYCHECK_LOG_DIR = path.join(tmpdir(), "custom-flycheck-logs");

    expect(resolveLogDir()).toBe(path.join(tmpdir(), "custom-flycheck-logs"));
  });
});
