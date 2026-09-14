import type { Finding } from "../types";

export interface RawFinding {
  startLine: number;
  endLine: number;
  severity: "critical" | "important" | "suggestion";
  category: string;
  technicalDescription: string;
}

export interface AIProvider {
  analyzeCode(code: string, triageFindings: Finding[], fileName: string): Promise<RawFinding[]>;
}
