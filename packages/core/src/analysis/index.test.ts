import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Finding } from "../types";
import type { ReportedError } from "../logging/types";
import type { AIProvider, RawFeedback, RawFinding } from "../providers/types";
import { getProvider } from "../providers";
import { analyzeProject } from "./index";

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
