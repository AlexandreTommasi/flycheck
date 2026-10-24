// TODO(future sprint): implement using the '@google/generative-ai' SDK, reading GOOGLE_API_KEY.

import type { Finding, SupportedLanguage } from "../types";
import type { AIProvider, ProviderOptions, RawFeedback, RawFinding } from "./types";

export class GoogleProvider implements AIProvider {
  // Accepted now so the BYOK call sites are uniform across the three
  // providers; it will be used once this adapter is implemented.
  constructor(_options: ProviderOptions = {}) {}

  async analyzeCode(
    _code: string,
    _triageFindings: Finding[],
    _fileName: string
  ): Promise<RawFinding[]> {
    throw new Error(
      "TODO: implement Google/Gemini provider - see packages/core/src/analysis/README.md"
    );
  }

  async generateFeedback(
    _finding: Finding,
    _code: string,
    _language: SupportedLanguage
  ): Promise<RawFeedback> {
    throw new Error(
      "TODO: implement Google/Gemini provider - see packages/core/src/feedback/README.md"
    );
  }
}
