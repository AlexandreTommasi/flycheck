// TODO(future sprint): implement using the official 'openai' SDK, reading OPENAI_API_KEY. See anthropic.ts for structure reference.

import type { Finding } from "../types";
import type { AIProvider, RawFinding } from "./types";

export class OpenAIProvider implements AIProvider {
  async analyzeCode(
    _code: string,
    _triageFindings: Finding[],
    _fileName: string
  ): Promise<RawFinding[]> {
    throw new Error("TODO: implement OpenAI provider - see packages/core/src/analysis/README.md");
  }
}
