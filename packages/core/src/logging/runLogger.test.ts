import { mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Finding } from "../types";
import { ERRORS_FILE, RUNS_FILE } from "./logWriter";
import { SECRET_PLACEHOLDER } from "./maskSecrets";
import { createRunLogger } from "./runLogger";
import type { PipelineErrorEvent, RunSummary } from "./types";

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "abc123abc123",
    file: "/project/app.ts",
    startLine: 10,
    endLine: 12,
    severity: "important",
    category: "missing-validation",
    origin: "analysis",
    technicalDescription: "Input is not validated before use",
    ...overrides,
  };
}

function readJsonl<T>(dir: string, file: string): T[] {
  return readFileSync(path.join(dir, file), "utf-8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T);
}

describe("createRunLogger", () => {
  let logDir: string;

  beforeEach(() => {
    logDir = mkdtempSync(path.join(tmpdir(), "flycheck-runlogger-"));
  });

  afterEach(() => {
    rmSync(logDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("uses the same runId in the run summary and in every error event", () => {
    const logger = createRunLogger({ targetPath: "test-scenarios", logDir });

    logger.reportError({
      errorType: "truncation",
      findingId: "f1",
      category: "sql-injection",
      file: "a.js",
      stopReason: "max_tokens",
      message: "truncado",
      rawResponse: "parcial",
    });
    logger.reportError({
      errorType: "api-exception",
      provider: "anthropic",
      message: "timeout",
    });

    logger.finish({
      totalFiles: 3,
      triageFindings: 1,
      analysisFindings: 2,
      feedbacksGenerated: 2,
      feedbacksExcluded: 1,
      findings: [makeFinding(), makeFinding({ severity: "critical" })],
    });

    const [run] = readJsonl<RunSummary>(logDir, RUNS_FILE);
    const errors = readJsonl<PipelineErrorEvent>(logDir, ERRORS_FILE);

    expect(errors).toHaveLength(2);
    expect(new Set(errors.map((e) => e.runId))).toEqual(new Set([run!.runId]));
    expect(run!.runId).toBe(logger.runId);
  });

  it("computes the summary counts from the findings it is given", () => {
    const logger = createRunLogger({ targetPath: "meu-projeto", logDir });

    const summary = logger.finish({
      totalFiles: 14,
      triageFindings: 2,
      analysisFindings: 3,
      feedbacksGenerated: 4,
      feedbacksExcluded: 1,
      findings: [
        makeFinding({ severity: "critical" }),
        makeFinding({ severity: "critical" }),
        makeFinding({ severity: "important" }),
        makeFinding({ severity: "suggestion" }),
        makeFinding({ severity: "suggestion" }),
      ],
    });

    expect(summary.totalFindings).toBe(5);
    expect(summary.findingsBySeverity).toEqual({ critical: 2, important: 1, suggestion: 2 });
    expect(summary.targetPath).toBe("meu-projeto");
    expect(summary.language).toBe("pt-BR");
    expect(summary.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("never writes raw LLM output to the run summary", () => {
    const logger = createRunLogger({ targetPath: "test-scenarios", logDir });

    logger.finish({
      totalFiles: 1,
      triageFindings: 1,
      analysisFindings: 0,
      feedbacksGenerated: 0,
      feedbacksExcluded: 1,
      findings: [makeFinding()],
    });

    const line = readFileSync(path.join(logDir, RUNS_FILE), "utf-8");
    expect(line).not.toContain("rawResponse");
    expect(line).not.toContain("technicalDescription");
  });

  it("masks secrets in rawResponse before writing an exposed-secret error", () => {
    const logger = createRunLogger({ targetPath: "test-scenarios", logDir });
    const key = "sk-ant-api03-AbCdEf1234567890GhIjKlMnOpQrSt";

    logger.reportError({
      errorType: "validation",
      findingId: "99b2499ecca3",
      category: "exposed-secret",
      file: "secret-anthropic.positive.js",
      invalidFields: ["whatIsWrong"],
      message: "Campo whatIsWrong malformado",
      rawResponse: `...sua chave é ${key}, que precisa ser movida para uma variável de ambiente...`,
    });

    const [error] = readJsonl<PipelineErrorEvent>(logDir, ERRORS_FILE);
    const raw = (error as { rawResponse: string }).rawResponse;

    expect(raw).not.toContain(key);
    expect(raw).toContain(SECRET_PLACEHOLDER);
    expect(raw).toContain("variável de ambiente");
  });

  it("masks secrets for any category, not only exposed-secret", () => {
    const logger = createRunLogger({ targetPath: "test-scenarios", logDir });
    const key = `AIzaSy${"B".repeat(33)}`;

    logger.reportError({
      errorType: "truncation",
      findingId: "f2",
      category: "missing-validation",
      file: "api.js",
      stopReason: "max_tokens",
      message: "truncado",
      rawResponse: `o arquivo também expõe ${key} na linha 3`,
    });

    const [error] = readJsonl<PipelineErrorEvent>(logDir, ERRORS_FILE);
    expect((error as { rawResponse: string }).rawResponse).not.toContain(key);
  });

  it("masks a secret key in the message field of an api-exception", () => {
    const logger = createRunLogger({ targetPath: "test-scenarios", logDir });
    const key = "sk-ant-api03-AbCdEf1234567890GhIjKlMnOpQrSt";

    logger.reportError({
      errorType: "api-exception",
      provider: "anthropic",
      message: `Incorrect API key provided: ${key}. You can find your API key at...`,
    });

    const [error] = readJsonl<PipelineErrorEvent>(logDir, ERRORS_FILE);
    expect(error!.message).not.toContain(key);
    expect(error!.message).toContain(SECRET_PLACEHOLDER);
  });

  it("masks a secret key in the stack field of an api-exception", () => {
    const logger = createRunLogger({ targetPath: "test-scenarios", logDir });
    const key = "sk-ant-api03-ZzZzZzZzZzZzZzZzZzZzZz";

    logger.reportError({
      errorType: "api-exception",
      provider: "anthropic",
      message: "auth failed",
      stack: `Error: auth failed\n    at AnthropicProvider (anthropic.ts:42)\n    key=${key}`,
    });

    const [error] = readJsonl<PipelineErrorEvent>(logDir, ERRORS_FILE);
    const written = error! as { stack?: string };
    expect(written.stack).toBeDefined();
    expect(written.stack).not.toContain(key);
    expect(written.stack).toContain(SECRET_PLACEHOLDER);
  });

  it("relativizes file path inside rootPath to a forward-slash relative path", () => {
    const rootPath = logDir;
    const absFile = path.join(rootPath, "subdir", "app.ts");
    const logger = createRunLogger({ targetPath: "subdir", rootPath, logDir });

    logger.reportError({
      errorType: "api-exception",
      provider: "anthropic",
      message: "timeout",
      file: absFile,
    } as Parameters<typeof logger.reportError>[0]);

    const [error] = readJsonl<PipelineErrorEvent>(logDir, ERRORS_FILE);
    const written = error as { file?: string };
    expect(written.file).toBe("subdir/app.ts");
    expect(written.file).not.toMatch(/^[A-Za-z]:/);
    expect(written.file).not.toMatch(/^\//);
  });

  it("uses basename when file is outside the rootPath", () => {
    const rootPath = path.join(logDir, "inner");
    const outsideFile = path.join(logDir, "outside", "other.ts");
    const logger = createRunLogger({ targetPath: "inner", rootPath, logDir });

    logger.reportError({
      errorType: "api-exception",
      provider: "anthropic",
      message: "err",
      file: outsideFile,
    } as Parameters<typeof logger.reportError>[0]);

    const [error] = readJsonl<PipelineErrorEvent>(logDir, ERRORS_FILE);
    const written = error as { file?: string };
    expect(written.file).toBe("other.ts");
    expect(written.file).not.toMatch(/^[A-Za-z]:/);
    expect(written.file).not.toMatch(/^\//);
  });

  it("scrubs rootPath from the message field written to disk", () => {
    // Two distinct temp dirs: logDir holds the log files, rootPath is the
    // "project root" whose absolute prefix must not appear on disk.
    const rootPath = mkdtempSync(path.join(tmpdir(), "flycheck-root-"));
    const absFile = path.join(rootPath, "src", "app.ts");

    const logger = createRunLogger({ targetPath: "src", rootPath, logDir });
    logger.reportError({
      errorType: "api-exception",
      provider: "anthropic",
      message: `Feedback inválido — achado abc123 em ${absFile}:5`,
    });

    const [error] = readJsonl<PipelineErrorEvent>(logDir, ERRORS_FILE);
    expect(error!.message).not.toContain(rootPath);
    // path.join uses the OS separator — backslash on Windows, forward slash on Unix.
    expect(error!.message).toContain(path.join("src", "app.ts"));

    rmSync(rootPath, { recursive: true, force: true });
  });

  it("does not throw when the log cannot be written", () => {
    // A directory path that cannot be created (a file stands where the folder
    // would go) — logging must degrade to a warning, never abort an analysis.
    const logger = createRunLogger({ targetPath: "x", logDir });
    logger.finish({
      totalFiles: 0,
      triageFindings: 0,
      analysisFindings: 0,
      feedbacksGenerated: 0,
      feedbacksExcluded: 0,
      findings: [],
    });

    const blocked = createRunLogger({
      targetPath: "x",
      logDir: path.join(logDir, RUNS_FILE, "nested"),
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(() =>
      blocked.reportError({ errorType: "api-exception", provider: "anthropic", message: "boom" })
    ).not.toThrow();
    expect(() =>
      blocked.finish({
        totalFiles: 0,
        triageFindings: 0,
        analysisFindings: 0,
        feedbacksGenerated: 0,
        feedbacksExcluded: 0,
        findings: [],
      })
    ).not.toThrow();
    expect(warn).toHaveBeenCalled();
  });
});
