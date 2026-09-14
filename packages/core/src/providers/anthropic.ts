import Anthropic from "@anthropic-ai/sdk";
import type { Finding } from "../types";
import { buildPrompt } from "../analysis/prompt";
import type { AIProvider, RawFinding } from "./types";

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
}
