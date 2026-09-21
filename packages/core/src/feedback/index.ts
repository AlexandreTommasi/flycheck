import type { EducationalFeedback, Finding, SupportedLanguage } from "../types";
import type { AIProvider, RawFeedback } from "../providers/types";

// Matches XML close-tags without a space after "</" (e.g. "</socraticQuestion>", "</anraticQuestion>")
// and the Anthropic internal XML parameter format (e.g. "<parameter name=...>").
// Either pattern in a field value indicates a malformed or truncated tool call response.
const SUSPICIOUS_MARKUP_RE = /(<\/\S|<parameter\s)/;

function isValidRawFeedback(raw: unknown): raw is RawFeedback {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as Record<string, unknown>;
  const fields: Array<keyof RawFeedback> = [
    "whatIsWrong",
    "whyItMatters",
    "realWorldConsequence",
    "socraticQuestion",
    "suggestedFix",
  ];
  for (const field of fields) {
    const value = r[field];
    if (typeof value !== "string" || value.trim() === "") return false;
    if (SUSPICIOUS_MARKUP_RE.test(value)) return false;
  }
  return true;
}

export async function generateFeedback(
  findings: Finding[],
  code: Map<string, string>,
  provider: AIProvider,
  language: SupportedLanguage = "pt-BR"
): Promise<EducationalFeedback[]> {
  if (findings.length === 0) {
    return [];
  }

  const settled = await Promise.allSettled(
    findings.map(async (finding): Promise<EducationalFeedback> => {
      const fileCode = code.get(finding.file) ?? "";
      const raw = await provider.generateFeedback(finding, fileCode, language);

      if (!isValidRawFeedback(raw)) {
        throw new Error(
          `[generateFeedback] Invalid or malformed feedback for finding ${finding.id} ` +
            `(${finding.category} at ${finding.file}:${finding.startLine})`
        );
      }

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

  const results: EducationalFeedback[] = [];
  for (const [i, outcome] of settled.entries()) {
    if (outcome.status === "fulfilled") {
      results.push(outcome.value);
    } else {
      // Log to stderr so the issue is visible in dev without coupling core to the
      // Output Channel (which belongs to the extension layer).
      const msg = outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
      const isTruncated = msg.includes("truncated by max_tokens");
      const finding = findings[i]!;
      const prefix = isTruncated
        ? `[FlyCheck] Truncamento por max_tokens — achado ${finding.id} excluído`
        : `[FlyCheck] Feedback inválido — achado ${finding.id} excluído`;
      console.warn(`${prefix}: ${msg}`);
    }
  }

  return results;
}
