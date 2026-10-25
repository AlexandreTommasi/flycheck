import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Finding } from "../types";
import type { ReportedError } from "../logging/types";
import { MalformedResponseError, TruncatedResponseError } from "../providers/errors";
import type { AIProvider, RawFeedback, RawFinding } from "../providers/types";
import { findInvalidFields, generateFeedback, isSafeFix } from "./index";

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

function makeRawFeedback(overrides: Partial<RawFeedback> = {}): RawFeedback {
  return {
    flySpeech:
      "Pousei aqui porque o valor não é validado antes de ser usado. Isso pode causar resultados errados silenciosamente.",
    socraticQuestion: "Se alguém digitasse o próprio nome no campo de preço, o que aconteceria?",
    suggestedFix: "if (typeof amount !== 'number' || amount < 0) throw new Error('Valor inválido')",
    ...overrides,
  };
}

class FakeProvider implements AIProvider {
  public calls: Array<{ finding: Finding; code: string }> = [];
  private readonly feedbacks: Map<string, RawFeedback>;

  constructor(feedbacks: Map<string, RawFeedback> = new Map()) {
    this.feedbacks = feedbacks;
  }

  async analyzeCode(
    _code: string,
    _triageFindings: Finding[],
    _fileName: string
  ): Promise<RawFinding[]> {
    return [];
  }

  async generateFeedback(finding: Finding, code: string): Promise<RawFeedback> {
    this.calls.push({ finding, code });
    const feedback = this.feedbacks.get(finding.id);
    if (!feedback) {
      return makeRawFeedback();
    }
    return feedback;
  }
}

describe("generateFeedback", () => {
  it("returns empty array when findings list is empty", async () => {
    const provider = new FakeProvider();
    const result = await generateFeedback([], new Map(), provider);
    expect(result).toEqual([]);
    expect(provider.calls).toHaveLength(0);
  });

  it("maps a single finding to EducationalFeedback with correct findingId", async () => {
    const finding = makeFinding({ id: "findingid0001" });
    const raw = makeRawFeedback({ flySpeech: "Fala personalizada da mosca." });
    const provider = new FakeProvider(new Map([["findingid0001", raw]]));

    const result = await generateFeedback(
      [finding],
      new Map([[finding.file, "const x = userInput;"]]),
      provider
    );

    expect(result).toHaveLength(1);
    const fb = result[0]!;
    expect(fb.findingId).toBe("findingid0001");
    expect(fb.flySpeech).toBe("Fala personalizada da mosca.");
    expect(fb.socraticQuestion).toBe(raw.socraticQuestion);
    expect(fb.suggestedFix).toBe(raw.suggestedFix);
  });

  it("maps multiple findings to multiple EducationalFeedbacks, each with correct findingId", async () => {
    const findingA = makeFinding({ id: "aaaa00000001", file: "/project/a.ts", startLine: 1 });
    const findingB = makeFinding({ id: "bbbb00000002", file: "/project/b.ts", startLine: 5 });
    const findingC = makeFinding({ id: "cccc00000003", file: "/project/a.ts", startLine: 20 });

    const provider = new FakeProvider(
      new Map([
        ["aaaa00000001", makeRawFeedback({ flySpeech: "Problema A" })],
        ["bbbb00000002", makeRawFeedback({ flySpeech: "Problema B" })],
        ["cccc00000003", makeRawFeedback({ flySpeech: "Problema C" })],
      ])
    );

    const code = new Map([
      ["/project/a.ts", "function a() {}"],
      ["/project/b.ts", "function b() {}"],
    ]);

    const result = await generateFeedback([findingA, findingB, findingC], code, provider);

    expect(result).toHaveLength(3);
    expect(result.map((f) => f.findingId)).toEqual([
      "aaaa00000001",
      "bbbb00000002",
      "cccc00000003",
    ]);
    expect(result.map((f) => f.flySpeech)).toEqual(["Problema A", "Problema B", "Problema C"]);
  });

  it("calls provider once per finding (parallel execution)", async () => {
    const resolutionOrder: string[] = [];

    const findings = [
      makeFinding({ id: "id1", startLine: 1 }),
      makeFinding({ id: "id2", startLine: 2 }),
      makeFinding({ id: "id3", startLine: 3 }),
    ];

    const delays: Record<string, number> = { id1: 30, id2: 10, id3: 0 };

    const parallelProvider: AIProvider = {
      async analyzeCode(): Promise<RawFinding[]> {
        return [];
      },
      async generateFeedback(finding: Finding): Promise<RawFeedback> {
        await new Promise((resolve) => setTimeout(resolve, delays[finding.id] ?? 0));
        resolutionOrder.push(finding.id);
        return makeRawFeedback({ flySpeech: `Feedback for ${finding.id}` });
      },
    };

    const code = new Map([["/project/app.ts", "const x = 1;"]]);
    const result = await generateFeedback(findings, code, parallelProvider);

    expect(result).toHaveLength(3);
    expect(resolutionOrder).toEqual(["id3", "id2", "id1"]);
    expect(result.map((f) => f.findingId)).toEqual(["id1", "id2", "id3"]);
    expect(result[0]!.flySpeech).toBe("Feedback for id1");
    expect(result[1]!.flySpeech).toBe("Feedback for id2");
    expect(result[2]!.flySpeech).toBe("Feedback for id3");
  });

  it("passes the correct file code for each finding", async () => {
    const findingA = makeFinding({ id: "fa", file: "/project/a.ts", startLine: 1 });
    const findingB = makeFinding({ id: "fb", file: "/project/b.ts", startLine: 1 });

    const codeA = "const a = 1;";
    const codeB = "const b = 2;";

    const receivedCode: Record<string, string> = {};
    const spyProvider: AIProvider = {
      async analyzeCode(): Promise<RawFinding[]> {
        return [];
      },
      async generateFeedback(finding: Finding, code: string): Promise<RawFeedback> {
        receivedCode[finding.id] = code;
        return makeRawFeedback();
      },
    };

    await generateFeedback(
      [findingA, findingB],
      new Map([
        ["/project/a.ts", codeA],
        ["/project/b.ts", codeB],
      ]),
      spyProvider
    );

    expect(receivedCode["fa"]).toBe(codeA);
    expect(receivedCode["fb"]).toBe(codeB);
  });

  it("uses empty string as code when file is not in the code map", async () => {
    const finding = makeFinding({ id: "fx", file: "/project/missing.ts" });
    const spyProvider = new FakeProvider();

    await generateFeedback([finding], new Map(), spyProvider);

    expect(spyProvider.calls).toHaveLength(1);
    expect(spyProvider.calls[0]!.code).toBe("");
  });

  it("skips a finding whose provider call throws, returning valid feedbacks for the rest", async () => {
    const goodFinding = makeFinding({ id: "good001", startLine: 1 });
    const badFinding = makeFinding({ id: "bad002", startLine: 2 });
    const code = new Map([["/project/app.ts", "const x = 1;"]]);

    const partialProvider: AIProvider = {
      async analyzeCode(): Promise<RawFinding[]> {
        return [];
      },
      async generateFeedback(finding: Finding): Promise<RawFeedback> {
        if (finding.id === "bad002") {
          throw new Error("LLM call failed");
        }
        return makeRawFeedback({ flySpeech: "Feedback válido da mosca." });
      },
    };

    const result = await generateFeedback([goodFinding, badFinding], code, partialProvider);

    expect(result).toHaveLength(1);
    expect(result[0]!.findingId).toBe("good001");
    expect(result[0]!.flySpeech).toBe("Feedback válido da mosca.");
  });

  it("skips a finding whose feedback has an empty field", async () => {
    const emptyField = makeFinding({ id: "empty01", startLine: 1 });
    const goodFinding = makeFinding({ id: "good02", startLine: 2 });
    const code = new Map([["/project/app.ts", "const x = 1;"]]);

    const provider: AIProvider = {
      async analyzeCode(): Promise<RawFinding[]> {
        return [];
      },
      async generateFeedback(finding: Finding): Promise<RawFeedback> {
        if (finding.id === "empty01") {
          return makeRawFeedback({ flySpeech: "" });
        }
        return makeRawFeedback({ flySpeech: "Tudo certo aqui." });
      },
    };

    const result = await generateFeedback([emptyField, goodFinding], code, provider);

    expect(result).toHaveLength(1);
    expect(result[0]!.findingId).toBe("good02");
  });

  it("skips a finding whose flySpeech exceeds 400 characters", async () => {
    const longSpeech = makeFinding({ id: "long01", startLine: 1 });
    const goodFinding = makeFinding({ id: "good02", startLine: 2 });
    const code = new Map([["/project/app.ts", "const x = 1;"]]);

    const provider: AIProvider = {
      async analyzeCode(): Promise<RawFinding[]> {
        return [];
      },
      async generateFeedback(finding: Finding): Promise<RawFeedback> {
        if (finding.id === "long01") {
          return makeRawFeedback({ flySpeech: "x".repeat(401) });
        }
        return makeRawFeedback();
      },
    };

    const result = await generateFeedback([longSpeech, goodFinding], code, provider);

    expect(result).toHaveLength(1);
    expect(result[0]!.findingId).toBe("good02");
  });
});

describe("findInvalidFields", () => {
  it("returns an empty list for a well-formed feedback", () => {
    expect(findInvalidFields(makeRawFeedback())).toEqual([]);
  });

  it("names the empty field", () => {
    expect(findInvalidFields(makeRawFeedback({ suggestedFix: "   " }))).toEqual(["suggestedFix"]);
  });

  it("rejects flySpeech exceeding 400 characters", () => {
    expect(findInvalidFields(makeRawFeedback({ flySpeech: "x".repeat(401) }))).toEqual([
      "flySpeech",
    ]);
  });

  it("accepts flySpeech of exactly 400 characters", () => {
    expect(findInvalidFields(makeRawFeedback({ flySpeech: "x".repeat(400) }))).toEqual([]);
  });

  it("names every field carrying suspicious XML/tool-call markup", () => {
    const invalid = findInvalidFields(
      makeRawFeedback({
        flySpeech: "texto com <parameter name=x>",
        socraticQuestion: "ok",
      })
    );
    expect(invalid).toEqual(["flySpeech"]);
  });

  it("accepts common HTML tags like </div> in suggestedFix", () => {
    expect(
      findInvalidFields(makeRawFeedback({ suggestedFix: "Troque por <div> em vez de </script>" }))
    ).toEqual([]);
  });

  it("rejects HTML entities (&lt; etc.) in any field", () => {
    expect(findInvalidFields(makeRawFeedback({ suggestedFix: "Use &lt;div&gt; aqui" }))).toEqual([
      "suggestedFix",
    ]);

    expect(
      findInvalidFields(makeRawFeedback({ flySpeech: "código &amp; mais código ok" }))
    ).toEqual(["flySpeech"]);
  });

  it("rejects Cyrillic characters in flySpeech", () => {
    expect(findInvalidFields(makeRawFeedback({ flySpeech: "rouба de dados é grave" }))).toEqual([
      "flySpeech",
    ]);
  });

  it("accepts Cyrillic in suggestedFix (code may comment in any language)", () => {
    // Validation of non-latin is intentionally applied only to flySpeech
    expect(findInvalidFields(makeRawFeedback({ suggestedFix: "// тест\nconst x = 1;" }))).toEqual(
      []
    );
  });

  it("treats a non-object response as entirely invalid", () => {
    expect(findInvalidFields("não é um objeto")).toHaveLength(3);
    expect(findInvalidFields(null)).toHaveLength(3);
  });
});

describe("isSafeFix", () => {
  it("rejects eval( in dangerous-eval fix", () => {
    expect(isSafeFix("const r = eval(input)", "dangerous-eval")).toBe(false);
  });

  it("rejects new Function( in dangerous-eval fix", () => {
    expect(isSafeFix("const fn = new Function('x', input)", "dangerous-eval")).toBe(false);
  });

  it("accepts mathjs evaluate in dangerous-eval fix", () => {
    expect(isSafeFix("import { evaluate } from 'mathjs'; evaluate(expr)", "dangerous-eval")).toBe(
      true
    );
  });

  it("rejects .innerHTML = in unsafe-innerHTML fix", () => {
    expect(isSafeFix("el.innerHTML = userInput", "unsafe-innerHTML")).toBe(false);
  });

  it("accepts textContent in unsafe-innerHTML fix", () => {
    expect(
      isSafeFix(
        'const div = document.createElement("div"); div.textContent = msg;',
        "unsafe-innerHTML"
      )
    ).toBe(true);
  });

  it("returns true for categories without a specific rule", () => {
    expect(isSafeFix("anything goes", "sql-injection")).toBe(true);
    expect(isSafeFix("anything goes", "missing-validation")).toBe(true);
  });
});

describe("generateFeedback — error reporting", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  function collectingReporter() {
    const events: ReportedError[] = [];
    return { events, report: (event: ReportedError) => events.push(event) };
  }

  const code = new Map([["/project/app.ts", "const x = 1;"]]);

  it("reports a truncation, keeping the partial output for later investigation", async () => {
    const finding = makeFinding({ id: "trunc001", category: "sql-injection" });
    const { events, report } = collectingReporter();

    const provider: AIProvider = {
      async analyzeCode(): Promise<RawFinding[]> {
        return [];
      },
      async generateFeedback(): Promise<RawFeedback> {
        throw new TruncatedResponseError(
          { findingId: "trunc001", category: "sql-injection", file: "/project/app.ts" },
          "max_tokens",
          '[{"type":"tool_use","input":{"flySpeech":"Pousei aqui porq'
        );
      },
    };

    const result = await generateFeedback([finding], code, provider, "pt-BR", report);

    expect(result).toHaveLength(0);
    expect(events).toHaveLength(1);
    const event = events[0]!;
    expect(event.errorType).toBe("truncation");
    expect(event).toMatchObject({
      findingId: "trunc001",
      category: "sql-injection",
      file: "/project/app.ts",
      stopReason: "max_tokens",
    });
    expect((event as { rawResponse: string }).rawResponse).toContain("Pousei aqui porq");
  });

  it("reports a validation failure listing the offending fields", async () => {
    const finding = makeFinding({ id: "inval001", category: "unsafe-innerHTML" });
    const { events, report } = collectingReporter();

    const provider: AIProvider = {
      async analyzeCode(): Promise<RawFinding[]> {
        return [];
      },
      async generateFeedback(): Promise<RawFeedback> {
        return makeRawFeedback({ suggestedFix: "" });
      },
    };

    await generateFeedback([finding], code, provider, "pt-BR", report);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      errorType: "validation",
      findingId: "inval001",
      category: "unsafe-innerHTML",
      invalidFields: ["suggestedFix"],
    });
    expect((events[0] as { rawResponse: string }).rawResponse).toContain("flySpeech");
  });

  it("reports a malformed response as a validation failure", async () => {
    const finding = makeFinding({ id: "malf001" });
    const { events, report } = collectingReporter();

    const provider: AIProvider = {
      async analyzeCode(): Promise<RawFinding[]> {
        return [];
      },
      async generateFeedback(): Promise<RawFeedback> {
        throw new MalformedResponseError(
          { findingId: "malf001", category: "missing-validation", file: "/project/app.ts" },
          "model did not call provide_feedback tool",
          '[{"type":"text","text":"Claro! Vou explicar..."}]'
        );
      },
    };

    await generateFeedback([finding], code, provider, "pt-BR", report);

    expect(events[0]).toMatchObject({ errorType: "validation", findingId: "malf001" });
    expect((events[0] as { rawResponse: string }).rawResponse).toContain("Claro!");
  });

  it("reports any other provider failure as an api-exception, with a short stack", async () => {
    const finding = makeFinding({ id: "apierr01" });
    const { events, report } = collectingReporter();

    class FailingProvider implements AIProvider {
      async analyzeCode(): Promise<RawFinding[]> {
        return [];
      }
      async generateFeedback(): Promise<RawFeedback> {
        throw new Error("Request timed out after 30000ms");
      }
    }

    await generateFeedback([finding], code, new FailingProvider(), "pt-BR", report);

    expect(events).toHaveLength(1);
    const event = events[0] as { errorType: string; provider: string; stack?: string };
    expect(event.errorType).toBe("api-exception");
    expect(event.provider).toBe("failing");
    expect(event.stack!.split("\n")).toHaveLength(3);
  });

  it("reports one event per failing finding and none for the successful ones", async () => {
    const good = makeFinding({ id: "ok001", startLine: 1 });
    const bad = makeFinding({ id: "bad001", startLine: 2 });
    const { events, report } = collectingReporter();

    const provider: AIProvider = {
      async analyzeCode(): Promise<RawFinding[]> {
        return [];
      },
      async generateFeedback(finding: Finding): Promise<RawFeedback> {
        if (finding.id === "bad001") return makeRawFeedback({ flySpeech: "" });
        return makeRawFeedback();
      },
    };

    const result = await generateFeedback([good, bad], code, provider, "pt-BR", report);

    expect(result.map((f) => f.findingId)).toEqual(["ok001"]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ findingId: "bad001" });
  });

  it("works exactly as before when no reporter is provided", async () => {
    const finding = makeFinding({ id: "noreporter" });

    const provider: AIProvider = {
      async analyzeCode(): Promise<RawFinding[]> {
        return [];
      },
      async generateFeedback(): Promise<RawFeedback> {
        throw new Error("LLM call failed");
      },
    };

    await expect(generateFeedback([finding], code, provider)).resolves.toEqual([]);
  });
});

describe("generateFeedback — unsafe fix retry", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  const code = new Map([["/project/app.ts", "const x = 1;"]]);

  it("retries when first fix uses eval and uses retry result if safe", async () => {
    const finding = makeFinding({ id: "retry01", category: "dangerous-eval" });
    let calls = 0;

    const provider: AIProvider = {
      async analyzeCode(): Promise<RawFinding[]> {
        return [];
      },
      async generateFeedback(): Promise<RawFeedback> {
        calls++;
        const fix =
          calls === 1
            ? "const r = eval(userInput)" // unsafe
            : "import { evaluate } from 'mathjs'; evaluate(userInput)"; // safe
        return makeRawFeedback({ suggestedFix: fix });
      },
    };

    const results = await generateFeedback([finding], code, provider);
    expect(calls).toBe(2);
    expect(results).toHaveLength(1);
    expect(results[0]!.suggestedFix).toContain("mathjs");
  });

  it("falls back to text description when both attempts produce unsafe fix", async () => {
    const finding = makeFinding({ id: "retry02", category: "dangerous-eval" });

    const provider: AIProvider = {
      async analyzeCode(): Promise<RawFinding[]> {
        return [];
      },
      async generateFeedback(): Promise<RawFeedback> {
        return makeRawFeedback({ suggestedFix: "const r = eval(userInput)" });
      },
    };

    const results = await generateFeedback([finding], code, provider);
    expect(results).toHaveLength(1);
    expect(results[0]!.suggestedFix).not.toMatch(/\beval\s*\(/);
    expect(results[0]!.suggestedFix).toContain("mathjs");
  });

  it("falls back when retry throws, still returns the finding with other fields intact", async () => {
    const finding = makeFinding({ id: "retry03", category: "unsafe-innerHTML" });
    let calls = 0;

    const provider: AIProvider = {
      async analyzeCode(): Promise<RawFinding[]> {
        return [];
      },
      async generateFeedback(): Promise<RawFeedback> {
        calls++;
        if (calls === 1) return makeRawFeedback({ suggestedFix: "el.innerHTML = userInput" });
        throw new Error("rate limit");
      },
    };

    const results = await generateFeedback([finding], code, provider);
    expect(results).toHaveLength(1);
    expect(results[0]!.suggestedFix).toContain("textContent");
    expect(results[0]!.flySpeech).toContain("Pousei aqui porque");
  });

  it("does not retry for categories without an unsafe pattern (sql-injection)", async () => {
    const finding = makeFinding({ id: "nortry01", category: "sql-injection" });
    let calls = 0;

    const provider: AIProvider = {
      async analyzeCode(): Promise<RawFinding[]> {
        return [];
      },
      async generateFeedback(): Promise<RawFeedback> {
        calls++;
        return makeRawFeedback({ suggestedFix: "Use parameterized queries" });
      },
    };

    const results = await generateFeedback([finding], code, provider);
    expect(calls).toBe(1);
    expect(results).toHaveLength(1);
  });
});

describe("generateFeedback — validation retries", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  const code = new Map([["/project/app.ts", "const x = 1;"]]);

  it("retenta quando feedback é inválido e aceita resposta válida na segunda tentativa", async () => {
    const finding = makeFinding({ id: "ret-val-1", category: "sql-injection" });
    let calls = 0;

    const provider: AIProvider = {
      async analyzeCode(): Promise<RawFinding[]> {
        return [];
      },
      async generateFeedback(): Promise<RawFeedback> {
        calls++;
        if (calls === 1) return makeRawFeedback({ flySpeech: "" });
        return makeRawFeedback({ flySpeech: "Válido na segunda tentativa." });
      },
    };

    const results = await generateFeedback([finding], code, provider);
    expect(calls).toBe(2);
    expect(results).toHaveLength(1);
    expect(results[0]!.flySpeech).toBe("Válido na segunda tentativa.");
  });

  it("descarta achado após 3 respostas inválidas consecutivas (sem explicação)", async () => {
    const finding = makeFinding({ id: "ret-fail-3", category: "missing-validation" });

    const provider: AIProvider = {
      async analyzeCode(): Promise<RawFinding[]> {
        return [];
      },
      async generateFeedback(): Promise<RawFeedback> {
        return makeRawFeedback({ flySpeech: "" });
      },
    };

    const results = await generateFeedback([finding], code, provider);
    expect(results).toHaveLength(0);
  });
});
