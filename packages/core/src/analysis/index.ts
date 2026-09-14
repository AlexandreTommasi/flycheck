import { readFileSync } from "fs";
import { findFiles } from "../triage/files";
import { Finding, generateFindingId } from "../types";
import type { AIProvider } from "../providers/types";

export async function analyzeProject(
  rootPath: string,
  triageFindings: Finding[],
  provider: AIProvider
): Promise<Finding[]> {
  const files = await findFiles(rootPath);
  const result: Finding[] = [];

  for (const file of files) {
    let code: string;
    try {
      code = readFileSync(file, "utf-8");
    } catch {
      console.warn(`[flycheck] Could not read file: ${file}`);
      continue;
    }

    const fileTriageFindings = triageFindings.filter((f) => f.file === file);
    const rawFindings = await provider.analyzeCode(code, fileTriageFindings, file);

    for (const raw of rawFindings) {
      result.push({
        id: generateFindingId(file, raw.startLine, raw.category),
        file,
        startLine: raw.startLine,
        endLine: raw.endLine,
        severity: raw.severity,
        category: raw.category,
        origin: "analysis",
        technicalDescription: raw.technicalDescription,
      });
    }
  }

  return result;
}
