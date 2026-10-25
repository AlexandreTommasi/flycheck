import type { Finding, SupportedLanguage } from "../types";

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens?: number;
  cacheReadTokens?: number;
  estimatedCostUsd: number;
}

export interface RawFinding {
  startLine: number;
  endLine: number;
  severity: "critical" | "important";
  category: string;
  technicalDescription: string;
}

export interface RawFeedback {
  flySpeech: string;
  socraticQuestion: string;
  suggestedFix: string;
}

export interface AIProvider {
  analyzeCode(
    code: string,
    triageFindings: Finding[],
    fileName: string,
    onUsage?: (usage: TokenUsage) => void
  ): Promise<RawFinding[]>;
  generateFeedback(
    finding: Finding,
    code: string,
    language: SupportedLanguage,
    onUsage?: (usage: TokenUsage) => void
  ): Promise<RawFeedback>;
}

/** Name of a supported LLM provider (BYOK). */
export type ProviderName = "anthropic" | "openai" | "google";

export interface ProviderOptions {
  /**
   * API key for the provider. When omitted, the provider falls back to the
   * matching environment variable (ANTHROPIC_API_KEY, OPENAI_API_KEY,
   * GOOGLE_API_KEY).
   *
   * The extension passes the key stored in the VSCode SecretStorage; the CLI
   * scripts rely on the `.env` fallback. `core` never reads SecretStorage
   * itself — it must stay free of any VSCode dependency.
   */
  apiKey?: string;
}
