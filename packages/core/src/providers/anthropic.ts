import Anthropic from "@anthropic-ai/sdk";
import type { Finding, SupportedLanguage } from "../types";
import { buildPrompt } from "../analysis/prompt";
import { FEEDBACK_SYSTEM_PROMPT, buildFeedbackUserContent } from "../feedback/prompt";
import { MalformedResponseError, MissingApiKeyError, TruncatedResponseError } from "./errors";
import type { AIProvider, ProviderOptions, RawFeedback, RawFinding, TokenUsage } from "./types";

// TODO: switch to a more capable model (e.g. claude-sonnet-5) before final submission
const MODEL = "claude-haiku-4-5-20251001";

// Haiku-4-5 pricing per million tokens — update these constants if Anthropic changes pricing.
const HAIKU_4_5_INPUT_PER_MTOK = 1.0;
const HAIKU_4_5_OUTPUT_PER_MTOK = 5.0;
const HAIKU_4_5_CACHE_WRITE_PER_MTOK = 1.0;
const HAIKU_4_5_CACHE_READ_PER_MTOK = 0.08;

function computeCostUsd(
  inputTokens: number,
  outputTokens: number,
  cacheCreation = 0,
  cacheRead = 0
): number {
  return (
    (inputTokens * HAIKU_4_5_INPUT_PER_MTOK +
      outputTokens * HAIKU_4_5_OUTPUT_PER_MTOK +
      cacheCreation * HAIKU_4_5_CACHE_WRITE_PER_MTOK +
      cacheRead * HAIKU_4_5_CACHE_READ_PER_MTOK) /
    1_000_000
  );
}

const REPORT_FINDINGS_TOOL = {
  name: "report_findings",
  description:
    "Reports problems found in the analyzed code. Must always be called, even with an empty list when no problems are found.",
  input_schema: {
    type: "object" as const,
    properties: {
      findings: {
        type: "array",
        description: "List of problems found in the code",
        items: {
          type: "object",
          properties: {
            startLine: {
              type: "integer",
              description: "Line number where the problem starts (1-indexed)",
            },
            endLine: {
              type: "integer",
              description: "Line number where the problem ends (1-indexed)",
            },
            severity: {
              type: "string",
              enum: ["critical", "important"],
              description:
                "Severity of the problem: 'critical' for exploitable security issues, 'important' for concrete correctness failures",
            },
            category: {
              type: "string",
              description: "Category in kebab-case (e.g. 'missing-validation', 'dangerous-logic')",
            },
            technicalDescription: {
              type: "string",
              description: "Detailed technical description: what it is and why it is dangerous",
            },
          },
          required: ["startLine", "endLine", "severity", "category", "technicalDescription"],
          additionalProperties: false,
        },
      },
    },
    required: ["findings"],
    additionalProperties: false,
  },
};

const PROVIDE_FEEDBACK_TOOL = {
  name: "provide_feedback",
  description:
    "Provides short educational feedback for a code problem, as the FlyCheck fly character speaking to a beginner.",
  input_schema: {
    type: "object" as const,
    properties: {
      flySpeech: {
        type: "string",
        description:
          "The fly speaking in first person: what is wrong and why it matters, max 2 short sentences (~20 words each), plain Portuguese for a total beginner.",
      },
      socraticQuestion: {
        type: "string",
        description:
          "One thought-provoking question that guides the developer to think about what can go wrong.",
      },
      suggestedFix: {
        type: "string",
        description:
          "Max 3 lines of code plus at most 1 sentence of context, based only on the code shown.",
      },
    },
    required: ["flySpeech", "socraticQuestion", "suggestedFix"],
    additionalProperties: false,
  },
};

export class AnthropicProvider implements AIProvider {
  private readonly apiKey: string | undefined;

  /**
   * @param options.apiKey Key to use. When omitted, falls back to
   * `process.env.ANTHROPIC_API_KEY`, which is how the CLI scripts work.
   * The extension passes the key from the VSCode SecretStorage instead.
   */
  constructor(options: ProviderOptions = {}) {
    this.apiKey = options.apiKey;
  }

  /**
   * Resolves the key at call time, so a key configured after the provider was
   * constructed is still picked up from the environment.
   */
  private resolveApiKey(): string {
    const apiKey = this.apiKey ?? process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      throw new MissingApiKeyError("anthropic", "ANTHROPIC_API_KEY");
    }
    return apiKey;
  }

  async analyzeCode(
    code: string,
    triageFindings: Finding[],
    fileName: string,
    onUsage?: (usage: TokenUsage) => void
  ): Promise<RawFinding[]> {
    const client = new Anthropic({ apiKey: this.resolveApiKey() });
    const prompt = buildPrompt(code, triageFindings, fileName);

    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 4096,
      tools: [REPORT_FINDINGS_TOOL],
      tool_choice: { type: "any" },
      messages: [{ role: "user", content: prompt }],
    });

    if (onUsage && response.usage) {
      const u = response.usage;
      const raw = u as unknown as Record<string, number | undefined>;
      const cacheCreation = raw["cache_creation_input_tokens"] ?? 0;
      const cacheRead = raw["cache_read_input_tokens"] ?? 0;
      onUsage({
        inputTokens: u.input_tokens,
        outputTokens: u.output_tokens,
        cacheCreationTokens: cacheCreation || undefined,
        cacheReadTokens: cacheRead || undefined,
        estimatedCostUsd: computeCostUsd(u.input_tokens, u.output_tokens, cacheCreation, cacheRead),
      });
    }

    for (const block of response.content) {
      if (block.type === "tool_use" && block.name === "report_findings") {
        const input = block.input as { findings: RawFinding[] };
        return Array.isArray(input.findings) ? input.findings : [];
      }
    }

    return [];
  }

  async generateFeedback(
    finding: Finding,
    code: string,
    language: SupportedLanguage,
    onUsage?: (usage: TokenUsage) => void
  ): Promise<RawFeedback> {
    const client = new Anthropic({ apiKey: this.resolveApiKey() });
    const userContent = buildFeedbackUserContent(finding, code, language);

    // max_tokens = 500: flySpeech (~250 chars) + socraticQuestion (~100 chars) + suggestedFix (~3
    // linhas de código) totalizam no máximo ~250 tokens de output com boa margem.
    // Se stop_reason === "max_tokens" for observado, aumente.
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 500,
      system: [
        {
          type: "text",
          text: FEEDBACK_SYSTEM_PROMPT,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          cache_control: { type: "ephemeral" } as any,
        },
      ],
      tools: [PROVIDE_FEEDBACK_TOOL],
      tool_choice: { type: "any" },
      messages: [{ role: "user", content: userContent }],
    });

    if (onUsage && response.usage) {
      const u = response.usage;
      const raw = u as unknown as Record<string, number | undefined>;
      const cacheCreation = raw["cache_creation_input_tokens"] ?? 0;
      const cacheRead = raw["cache_read_input_tokens"] ?? 0;
      onUsage({
        inputTokens: u.input_tokens,
        outputTokens: u.output_tokens,
        cacheCreationTokens: cacheCreation || undefined,
        cacheReadTokens: cacheRead || undefined,
        estimatedCostUsd: computeCostUsd(u.input_tokens, u.output_tokens, cacheCreation, cacheRead),
      });
    }

    const errorContext = {
      findingId: finding.id,
      category: finding.category,
      file: finding.file,
    };

    // Detect truncation before inspecting the content: a "max_tokens" stop_reason means
    // the tool call was cut mid-stream and the input object will be partial/corrupt.
    // The partial content is kept so the logging layer can record what the model
    // managed to produce before the cut — that is what makes the failure debuggable.
    if (response.stop_reason === "max_tokens") {
      throw new TruncatedResponseError(
        errorContext,
        response.stop_reason,
        JSON.stringify(response.content)
      );
    }

    for (const block of response.content) {
      if (block.type === "tool_use" && block.name === "provide_feedback") {
        return block.input as RawFeedback;
      }
    }

    throw new MalformedResponseError(
      errorContext,
      "[AnthropicProvider] generateFeedback: model did not call provide_feedback tool",
      JSON.stringify(response.content)
    );
  }
}
