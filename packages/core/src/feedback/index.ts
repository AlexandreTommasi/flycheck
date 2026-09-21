import type { EducationalFeedback, Finding } from "../types";
import type { AIProvider } from "../providers/types";

export async function generateFeedback(
  findings: Finding[],
  code: Map<string, string>,
  provider: AIProvider
): Promise<EducationalFeedback[]> {
  if (findings.length === 0) {
    return [];
  }

  const results = await Promise.all(
    findings.map(async (finding): Promise<EducationalFeedback> => {
      const fileCode = code.get(finding.file) ?? "";
      const raw = await provider.generateFeedback(finding, fileCode);
      return {
        findingId: finding.id,
        whatIsWrong: raw.whatIsWrong,
        whyItMatters: raw.whyItMatters,
        realWorldConsequence: raw.realWorldConsequence,
        socraticQuestion: raw.socraticQuestion,
        suggestedFix: raw.suggestedFix,
      };
    })
  );

  return results;
}
