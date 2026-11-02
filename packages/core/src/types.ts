import { createHash } from "crypto";

export type SupportedLanguage = "pt-BR";

export type TriageCategory =
  "exposed-secret" | "dangerous-eval" | "sql-injection" | "unsafe-innerHTML" | "tls-disabled";

export interface Finding {
  id: string;
  file: string;
  startLine: number;
  endLine: number;
  severity: "critical" | "important";
  category: string;
  origin: "triage" | "analysis" | "feedback";
  technicalDescription: string;
}

/** A defensive-category analysis finding that was discarded by the noise filter. */
export interface DiscardedFinding {
  file: string;
  startLine: number;
  endLine: number;
  category: string;
  severity: "critical" | "important";
  technicalDescription: string;
}

export interface EducationalFeedback {
  findingId: string;
  flySpeech: string;
  socraticQuestion: string;
  suggestedFix: string;
}

export function generateFindingId(file: string, startLine: number, category: string): string {
  return createHash("sha256").update(`${file}:${startLine}:${category}`).digest("hex").slice(0, 12);
}
