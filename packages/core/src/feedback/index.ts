import type { EducationalFeedback, Finding, SupportedLanguage } from "../types";
import type { ErrorReporter } from "../logging/types";
import { MalformedResponseError, TruncatedResponseError } from "../providers/errors";
import type { AIProvider, RawFeedback, TokenUsage } from "../providers/types";

function addUsage(acc: TokenUsage, delta: TokenUsage): TokenUsage {
  return {
    inputTokens: acc.inputTokens + delta.inputTokens,
    outputTokens: acc.outputTokens + delta.outputTokens,
    cacheCreationTokens:
      (acc.cacheCreationTokens ?? 0) + (delta.cacheCreationTokens ?? 0) || undefined,
    cacheReadTokens: (acc.cacheReadTokens ?? 0) + (delta.cacheReadTokens ?? 0) || undefined,
    estimatedCostUsd: acc.estimatedCostUsd + delta.estimatedCostUsd,
  };
}

// Matches XML close-tags without a space after "</" (e.g. "</socraticQuestion>", "</anraticQuestion>")
// and the Anthropic internal XML parameter format (e.g. "<parameter name=...>").
// Either pattern in a field value indicates a malformed or truncated tool call response.
const SUSPICIOUS_MARKUP_RE = /(<\/\S|<parameter\s)/;

const REQUIRED_FIELDS: Array<keyof RawFeedback> = [
  "whatIsWrong",
  "whyItMatters",
  "realWorldConsequence",
  "socraticQuestion",
  "suggestedFix",
];

/**
 * Returns the names of the fields that failed validation — empty means valid.
 *
 * Returning the list rather than a boolean is what lets the logging layer
 * record `invalidFields` in `errors.jsonl`, so a recurring prompt problem shows
 * up as "always suggestedFix" instead of an anonymous rejection.
 */
export function findInvalidFields(raw: unknown): string[] {
  if (!raw || typeof raw !== "object") {
    return [...REQUIRED_FIELDS];
  }

  const record = raw as Record<string, unknown>;
  const invalid: string[] = [];

  for (const field of REQUIRED_FIELDS) {
    const value = record[field];
    if (typeof value !== "string" || value.trim() === "" || SUSPICIOUS_MARKUP_RE.test(value)) {
      invalid.push(field);
    }
  }

  return invalid;
}

type FeedbackOutcome =
  | { status: "ok"; feedback: EducationalFeedback }
  | { status: "invalid"; invalidFields: string[]; rawResponse: string };

/** Best-effort provider label for the log ("AnthropicProvider" → "anthropic"). */
function providerName(provider: AIProvider): string {
  return provider.constructor.name.replace(/Provider$/, "").toLowerCase() || "unknown";
}

/** First lines of a stack trace — enough to locate the failure, no payload. */
function shortStack(error: unknown, lines = 3): string | undefined {
  if (!(error instanceof Error) || !error.stack) return undefined;
  return error.stack.split("\n").slice(0, lines).join("\n");
}

export async function generateFeedback(
  findings: Finding[],
  code: Map<string, string>,
  provider: AIProvider,
  language: SupportedLanguage = "pt-BR",
  onError?: ErrorReporter,
  onTotalUsage?: (usage: TokenUsage) => void
): Promise<EducationalFeedback[]> {
  if (findings.length === 0) {
    return [];
  }

  let accUsage: TokenUsage = { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 };

  const settled = await Promise.allSettled(
    findings.map(async (finding): Promise<FeedbackOutcome> => {
      const fileCode = code.get(finding.file) ?? "";
      const raw = await provider.generateFeedback(finding, fileCode, language, (u) => {
        accUsage = addUsage(accUsage, u);
      });

      const invalidFields = findInvalidFields(raw);
      if (invalidFields.length > 0) {
        return { status: "invalid", invalidFields, rawResponse: JSON.stringify(raw) };
      }

      return {
        status: "ok",
        feedback: {
          findingId: finding.id,
          whatIsWrong: raw.whatIsWrong,
          whyItMatters: raw.whyItMatters,
          realWorldConsequence: raw.realWorldConsequence,
          socraticQuestion: raw.socraticQuestion,
          suggestedFix: raw.suggestedFix,
        },
      };
    })
  );

  const results: EducationalFeedback[] = [];

  for (const [i, outcome] of settled.entries()) {
    const finding = findings[i]!;

    // A discarded finding is reported twice on purpose: to stderr, so whoever is
    // watching sees it immediately, and to the error log, so it survives the run
    // (which is the whole point of the log system).
    if (outcome.status === "fulfilled") {
      if (outcome.value.status === "ok") {
        results.push(outcome.value.feedback);
        continue;
      }

      const { invalidFields, rawResponse } = outcome.value;
      const message =
        `Feedback inválido — achado ${finding.id} excluído. Campos reprovados: ` +
        `${invalidFields.join(", ")} (${finding.category} em ${finding.file}:${finding.startLine})`;

      console.warn(`[FlyCheck] ${message}`);
      onError?.({
        errorType: "validation",
        findingId: finding.id,
        category: finding.category,
        file: finding.file,
        invalidFields,
        message,
        rawResponse,
      });
      continue;
    }

    const reason = outcome.reason;
    const message = reason instanceof Error ? reason.message : String(reason);

    if (reason instanceof TruncatedResponseError) {
      console.warn(
        `[FlyCheck] Truncamento por max_tokens — achado ${finding.id} excluído: ${message}`
      );
      onError?.({
        errorType: "truncation",
        findingId: finding.id,
        category: finding.category,
        file: finding.file,
        stopReason: reason.stopReason,
        message,
        rawResponse: reason.rawResponse,
      });
      continue;
    }

    if (reason instanceof MalformedResponseError) {
      console.warn(`[FlyCheck] Resposta malformada — achado ${finding.id} excluído: ${message}`);
      onError?.({
        errorType: "validation",
        findingId: finding.id,
        category: finding.category,
        file: finding.file,
        invalidFields: [],
        message,
        rawResponse: reason.rawResponse,
      });
      continue;
    }

    console.warn(`[FlyCheck] Feedback inválido — achado ${finding.id} excluído: ${message}`);
    onError?.({
      errorType: "api-exception",
      provider: providerName(provider),
      findingId: finding.id,
      category: finding.category,
      file: finding.file,
      message,
      stack: shortStack(reason),
    });
  }

  onTotalUsage?.(accUsage);
  return results;
}
