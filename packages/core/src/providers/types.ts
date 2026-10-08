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
  severity: "critical" | "important" | "suggestion";
  category: string;
  technicalDescription: string;
}

export interface RawFeedback {
  whatIsWrong: string;
  whyItMatters: string;
  realWorldConsequence: string;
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
