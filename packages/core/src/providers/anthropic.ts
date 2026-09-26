import Anthropic from "@anthropic-ai/sdk";
import type { Finding, SupportedLanguage } from "../types";
import { buildPrompt } from "../analysis/prompt";
import { buildFeedbackPrompt } from "../feedback/prompt";
import { MalformedResponseError, TruncatedResponseError } from "./errors";
import type { AIProvider, RawFeedback, RawFinding } from "./types";

// TODO: switch to a more capable model (e.g. claude-sonnet-5) before final submission
const MODEL = "claude-haiku-4-5-20251001";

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
    fileName: string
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
    language: SupportedLanguage
  ): Promise<RawFeedback> {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      throw new Error(
        "ANTHROPIC_API_KEY is not set. Configure the environment variable before using AnthropicProvider."
      );
    }

    const client = new Anthropic({ apiKey });
    const prompt = buildFeedbackPrompt(finding, code, language);

    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 4096,
      tools: [PROVIDE_FEEDBACK_TOOL],
      tool_choice: { type: "any" },
      messages: [{ role: "user", content: prompt }],
    });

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
