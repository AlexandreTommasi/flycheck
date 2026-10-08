import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Finding } from "../types";
import type { ReportedError } from "../logging/types";
import type { AIProvider, RawFeedback, RawFinding } from "../providers/types";
import { getProvider } from "../providers";
import { analyzeProject, MAX_FINDINGS_PER_FILE, FEEDBACK_SEVERITIES } from "./index";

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
      severity: "suggestion",
      category: "missing-validation",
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
    expect(f.severity).toBe("suggestion");
    expect(f.category).toBe("missing-validation");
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
            severity: "suggestion",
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
        severity: "suggestion",
        category: "tls-disabled",
        technicalDescription: "Low severity description",
      },
      {
        startLine: 3,
        endLine: 3,
        severity: "important",
        category: "tls-disabled",
        technicalDescription: "Higher severity description",
      },
    ];

    const provider = new FakeProvider(raw);
    const result = await analyzeProject(tempDir, [], provider);

    expect(result).toHaveLength(1);
    expect(result[0]!.severity).toBe("important");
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

  it("caps findings per file at MAX_FINDINGS_PER_FILE, keeping highest severity", async () => {
    const code = Array.from({ length: 10 }, (_, i) => `const x${i} = ${i};`).join("\n");
    writeFile("app.ts", code);

    const raw: RawFinding[] = [
      {
        startLine: 1,
        endLine: 1,
        severity: "suggestion",
        category: "cat",
        technicalDescription: "s1",
      },
      {
        startLine: 2,
        endLine: 2,
        severity: "important",
        category: "cat",
        technicalDescription: "s2",
      },
      {
        startLine: 3,
        endLine: 3,
        severity: "critical",
        category: "cat",
        technicalDescription: "s3",
      },
      {
        startLine: 4,
        endLine: 4,
        severity: "important",
        category: "cat",
        technicalDescription: "s4",
      },
    ];

    const provider = new FakeProvider(raw);
    const result = await analyzeProject(tempDir, [], provider);

    expect(result.length).toBeLessThanOrEqual(MAX_FINDINGS_PER_FILE);
    expect(result.some((f) => f.technicalDescription === "s1")).toBe(false);
    expect(result.some((f) => f.technicalDescription === "s3")).toBe(true);
  });

  it("FEEDBACK_SEVERITIES does not include suggestion", () => {
    expect(FEEDBACK_SEVERITIES.has("critical")).toBe(true);
    expect(FEEDBACK_SEVERITIES.has("important")).toBe(true);
    expect(FEEDBACK_SEVERITIES.has("suggestion")).toBe(false);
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
      severity: "suggestion",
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
      severity: "suggestion",
      category: "c",
      origin: "triage",
      technicalDescription: "d",
    };
    await expect(provider.generateFeedback(stub, "", "pt-BR")).rejects.toThrow("TODO");
  });
});
