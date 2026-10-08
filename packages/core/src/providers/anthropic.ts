import Anthropic from "@anthropic-ai/sdk";
import type { Finding, SupportedLanguage } from "../types";
import { buildPrompt } from "../analysis/prompt";
import { FEEDBACK_SYSTEM_PROMPT, buildFeedbackUserContent } from "../feedback/prompt";
import { MalformedResponseError, TruncatedResponseError } from "./errors";
import type { AIProvider, RawFeedback, RawFinding, TokenUsage } from "./types";

// TODO: switch to a more capable model (e.g. claude-sonnet-5) before final submission
const MODEL = "claude-haiku-4-5-20251001";

// Haiku-4-5 pricing per million tokens — update these constants if Anthropic changes pricing.
const HAIKU_4_5_INPUT_PER_MTOK = 0.8;
const HAIKU_4_5_OUTPUT_PER_MTOK = 4.0;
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
              enum: ["critical", "important", "suggestion"],
              description: "Severity of the problem",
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
    "Provides educational feedback for a code problem, explaining it in plain language for someone with no formal programming background.",
  input_schema: {
    type: "object" as const,
    properties: {
      whatIsWrong: {
        type: "string",
        description:
          "Clear explanation of what the problem is, in plain language (no jargon without explanation)",
      },
      whyItMatters: {
        type: "string",
        description: "Why this problem matters and what could go wrong if left unfixed",
      },
      realWorldConsequence: {
        type: "string",
        description:
          "A concrete, relatable real-world scenario showing the consequence of this problem",
      },
      socraticQuestion: {
        type: "string",
        description:
          "A thought-provoking question that guides the developer to discover the solution themselves",
      },
      suggestedFix: {
        type: "string",
        description:
          "A specific, actionable suggestion for fixing the problem in the actual code shown",
      },
    },
    required: [
      "whatIsWrong",
      "whyItMatters",
      "realWorldConsequence",
      "socraticQuestion",
      "suggestedFix",
    ],
    additionalProperties: false,
  },
};

export class AnthropicProvider implements AIProvider {
  async analyzeCode(
    code: string,
    triageFindings: Finding[],
    fileName: string,
    onUsage?: (usage: TokenUsage) => void
  ): Promise<RawFinding[]> {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      throw new Error(
        "ANTHROPIC_API_KEY is not set. Configure the environment variable before using AnthropicProvider."
      );
    }

    const client = new Anthropic({ apiKey });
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
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      throw new Error(
        "ANTHROPIC_API_KEY is not set. Configure the environment variable before using AnthropicProvider."
      );
    }

    const client = new Anthropic({ apiKey });
    const userContent = buildFeedbackUserContent(finding, code, language);

    // max_tokens = 1500: o Feedback usa 5 campos de ~100–200 palavras cada (~150–300 tokens/campo),
    // totalizando ~750–1500 tokens de output. 1500 garante margem sem desperdiçar janela de contexto.
    // Se stop_reason === "max_tokens" for observado com frequência, aumente este valor.
    //
    // Prompt caching: FEEDBACK_SYSTEM_PROMPT (~1150 tokens, acima do mínimo de 1024 para haiku-4-5)
    // é marcado como ephemeral. O prefixo estático da Análise (~870 tokens) está abaixo do mínimo
    // e não foi cacheado.
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 1500,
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
