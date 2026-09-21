import { describe, expect, it } from "vitest";
import type { Finding } from "../types";
import type { AIProvider, RawFeedback, RawFinding } from "../providers/types";
import { generateFeedback } from "./index";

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
    whatIsWrong: "The input is used without checking if it is valid.",
    whyItMatters: "An invalid value could break the calculation silently.",
    realWorldConsequence: "A user entering a negative number would see a wrong total.",
    socraticQuestion: "What would happen if someone typed their name in the price field?",
    suggestedFix: "Add a check: if (typeof amount !== 'number' || amount < 0) throw new Error(...)",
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
    const raw = makeRawFeedback({ whatIsWrong: "Custom explanation" });
    const provider = new FakeProvider(new Map([["findingid0001", raw]]));

    const result = await generateFeedback(
      [finding],
      new Map([[finding.file, "const x = userInput;"]]),
      provider
    );

    expect(result).toHaveLength(1);
    const fb = result[0]!;
    expect(fb.findingId).toBe("findingid0001");
    expect(fb.whatIsWrong).toBe("Custom explanation");
    expect(fb.whyItMatters).toBe(raw.whyItMatters);
    expect(fb.realWorldConsequence).toBe(raw.realWorldConsequence);
    expect(fb.socraticQuestion).toBe(raw.socraticQuestion);
    expect(fb.suggestedFix).toBe(raw.suggestedFix);
  });

  it("maps multiple findings to multiple EducationalFeedbacks, each with correct findingId", async () => {
    const findingA = makeFinding({ id: "aaaa00000001", file: "/project/a.ts", startLine: 1 });
    const findingB = makeFinding({ id: "bbbb00000002", file: "/project/b.ts", startLine: 5 });
    const findingC = makeFinding({ id: "cccc00000003", file: "/project/a.ts", startLine: 20 });

    const provider = new FakeProvider(
      new Map([
        ["aaaa00000001", makeRawFeedback({ whatIsWrong: "Problem A" })],
        ["bbbb00000002", makeRawFeedback({ whatIsWrong: "Problem B" })],
        ["cccc00000003", makeRawFeedback({ whatIsWrong: "Problem C" })],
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
    expect(result.map((f) => f.whatIsWrong)).toEqual(["Problem A", "Problem B", "Problem C"]);
  });

  it("calls provider once per finding (parallel execution)", async () => {
    // Verify each finding triggers exactly one provider call regardless of resolution order.
    const resolutionOrder: string[] = [];

    const findings = [
      makeFinding({ id: "id1", startLine: 1 }),
      makeFinding({ id: "id2", startLine: 2 }),
      makeFinding({ id: "id3", startLine: 3 }),
    ];

    // Stagger resolution: id3 resolves first, id1 last — tests that output order
    // still matches input order regardless of promise resolution order.
    const delays: Record<string, number> = { id1: 30, id2: 10, id3: 0 };

    const parallelProvider: AIProvider = {
      async analyzeCode(): Promise<RawFinding[]> {
        return [];
      },
      async generateFeedback(finding: Finding): Promise<RawFeedback> {
        await new Promise((resolve) => setTimeout(resolve, delays[finding.id] ?? 0));
        resolutionOrder.push(finding.id);
        return makeRawFeedback({ whatIsWrong: `Feedback for ${finding.id}` });
      },
    };

    const code = new Map([["/project/app.ts", "const x = 1;"]]);
    const result = await generateFeedback(findings, code, parallelProvider);

    // All three were called
    expect(result).toHaveLength(3);

    // Promises resolved out of order (id3 → id2 → id1) but output is in input order
    expect(resolutionOrder).toEqual(["id3", "id2", "id1"]);
    expect(result.map((f) => f.findingId)).toEqual(["id1", "id2", "id3"]);
    expect(result[0]!.whatIsWrong).toBe("Feedback for id1");
    expect(result[1]!.whatIsWrong).toBe("Feedback for id2");
    expect(result[2]!.whatIsWrong).toBe("Feedback for id3");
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
        return makeRawFeedback({ whatIsWrong: "Valid feedback" });
      },
    };

    const result = await generateFeedback([goodFinding, badFinding], code, partialProvider);

    expect(result).toHaveLength(1);
    expect(result[0]!.findingId).toBe("good001");
    expect(result[0]!.whatIsWrong).toBe("Valid feedback");
  });

  it("skips a finding whose feedback has an empty field or suspicious XML markup", async () => {
    const emptyField = makeFinding({ id: "empty01", startLine: 1 });
    const xmlMarkup = makeFinding({ id: "xml002", startLine: 2 });
    const goodFinding = makeFinding({ id: "good03", startLine: 3 });
    const code = new Map([["/project/app.ts", "const x = 1;"]]);

    const malformedProvider: AIProvider = {
      async analyzeCode(): Promise<RawFinding[]> {
        return [];
      },
      async generateFeedback(finding: Finding): Promise<RawFeedback> {
        if (finding.id === "empty01") {
          return makeRawFeedback({ whatIsWrong: "" });
        }
        if (finding.id === "xml002") {
          return makeRawFeedback({ suggestedFix: "Use </input> correctly" });
        }
        return makeRawFeedback({ whatIsWrong: "Good feedback" });
      },
    };

    const result = await generateFeedback(
      [emptyField, xmlMarkup, goodFinding],
      code,
      malformedProvider
    );

    expect(result).toHaveLength(1);
    expect(result[0]!.findingId).toBe("good03");
  });
});
