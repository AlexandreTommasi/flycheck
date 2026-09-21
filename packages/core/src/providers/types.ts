import type { Finding, SupportedLanguage } from "../types";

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
  analyzeCode(code: string, triageFindings: Finding[], fileName: string): Promise<RawFinding[]>;
  generateFeedback(
    finding: Finding,
    code: string,
    language: SupportedLanguage
  ): Promise<RawFeedback>;
}
