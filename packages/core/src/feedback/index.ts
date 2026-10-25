import type { EducationalFeedback, Finding, SupportedLanguage } from "../types";
import type { ErrorReporter } from "../logging/types";
import { scrubPaths } from "../logging";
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

// Matches Anthropic internal XML/tool-call leakage patterns only.
// Intentionally narrow: common HTML like </div> must NOT be flagged.
const SUSPICIOUS_MARKUP_RE =
  /(<parameter\b|<\/parameter\b|<antml[_:]|<\/?invoke\b|<function_calls\b)/i;

// HTML entities the model should never produce (prompt already forbids them).
const HTML_ENTITY_RE = /&(?:lt|gt|amp|quot|apos|#\d+|#x[\da-f]+);/i;

// Non-Latin alphabet characters (Cyrillic, Greek, Arabic, etc.) in spoken text.
// Allowed: latin letters, digits, standard pt-BR punctuation, spaces, newlines,
// common code punctuation used in suggestedFix, and code-block backticks.
const NON_LATIN_SPEECH_RE = /[Ѐ-ӿͰ-Ͽ؀-ۿ]/u;

const FLY_SPEECH_MAX_CHARS = 400;

const REQUIRED_FIELDS: Array<keyof RawFeedback> = ["flySpeech", "socraticQuestion", "suggestedFix"];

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
      continue;
    }
    if (HTML_ENTITY_RE.test(value)) {
      invalid.push(field);
      continue;
    }
    if (field === "flySpeech") {
      if (value.length > FLY_SPEECH_MAX_CHARS || NON_LATIN_SPEECH_RE.test(value)) {
        invalid.push(field);
      }
    }
  }

  return invalid;
}

// Patterns that indicate the fix itself still uses the dangerous construct.
// Used for a deterministic retry: if the model's fix triggers one of these
// the call is retried once; on second failure, getFallbackFix replaces it.
const UNSAFE_FIX_PATTERNS: Array<{ category: string; re: RegExp }> = [
  { category: "dangerous-eval", re: /\beval\s*\(|\bnew\s+Function\s*\(/ },
  { category: "unsafe-innerHTML", re: /\.innerHTML\s*=/ },
];

/** Returns false when the suggested fix still uses the dangerous pattern for this category. */
export function isSafeFix(suggestedFix: string, category: string): boolean {
  const pattern = UNSAFE_FIX_PATTERNS.find((p) => p.category === category);
  if (!pattern) return true;
  return !pattern.re.test(suggestedFix);
}

const MAX_FEEDBACK_ATTEMPTS = 3;

/** Text-only fallback used when two attempts both produce an unsafe fix. */
function getFallbackFix(category: string): string {
  if (category === "dangerous-eval") {
    return "Use uma biblioteca como mathjs ou expr-eval para avaliar expressões sem expor o motor JavaScript.";
  }
  if (category === "unsafe-innerHTML") {
    return "Crie o elemento com createElement e atribua o valor do usuário via textContent, nunca via innerHTML.";
  }
  return "";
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
  onTotalUsage?: (usage: TokenUsage) => void,
  rootPath?: string
): Promise<EducationalFeedback[]> {
  if (findings.length === 0) {
    return [];
  }

  let accUsage: TokenUsage = { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 };

  const settled = await Promise.allSettled(
    findings.map(async (finding): Promise<FeedbackOutcome> => {
      const fileCode = code.get(finding.file) ?? "";

      const callOnce = (): Promise<RawFeedback> =>
        provider.generateFeedback(finding, fileCode, language, (u) => {
          accUsage = addUsage(accUsage, u);
        });

      let lastInvalid: { invalidFields: string[]; rawResponse: string } | undefined;
      let lastError: unknown;
      let hadError = false;

      for (let attempt = 1; attempt <= MAX_FEEDBACK_ATTEMPTS; attempt++) {
        try {
          const raw = await callOnce();
          const invalidFields = findInvalidFields(raw);

          if (invalidFields.length > 0) {
            lastInvalid = { invalidFields, rawResponse: JSON.stringify(raw) };
            hadError = false;
            continue;
          }

          // Valid response — check unsafe fix (existing behavior, single retry).
          if (!isSafeFix(raw.suggestedFix, finding.category)) {
            let safeFix: string;
            try {
              const retry = await callOnce();
              const retryInvalid = findInvalidFields(retry);
              if (retryInvalid.length === 0 && isSafeFix(retry.suggestedFix, finding.category)) {
                if (attempt > 1) {
                  console.warn(
                    `[FlyCheck] Achado ${finding.id}: feedback aceito na tentativa ${attempt} (tentativas: ${attempt}).`
                  );
                }
                return {
                  status: "ok",
                  feedback: {
                    findingId: finding.id,
                    flySpeech: retry.flySpeech,
                    socraticQuestion: retry.socraticQuestion,
                    suggestedFix: retry.suggestedFix,
                  },
                };
              }
              // Retry also produced an unsafe or invalid fix — use text-only fallback.
              safeFix = getFallbackFix(finding.category) || raw.suggestedFix;
            } catch {
              // Retry threw — fall back to text description.
              safeFix = getFallbackFix(finding.category) || raw.suggestedFix;
            }
            if (attempt > 1) {
              console.warn(
                `[FlyCheck] Achado ${finding.id}: feedback aceito na tentativa ${attempt} (tentativas: ${attempt}).`
              );
            }
            return {
              status: "ok",
              feedback: {
                findingId: finding.id,
                flySpeech: raw.flySpeech,
                socraticQuestion: raw.socraticQuestion,
                suggestedFix: safeFix,
              },
            };
          }

          if (attempt > 1) {
            console.warn(
              `[FlyCheck] Achado ${finding.id}: feedback aceito na tentativa ${attempt} (tentativas: ${attempt}).`
            );
          }
          return {
            status: "ok",
            feedback: {
              findingId: finding.id,
              flySpeech: raw.flySpeech,
              socraticQuestion: raw.socraticQuestion,
              suggestedFix: raw.suggestedFix,
            },
          };
        } catch (error) {
          if (error instanceof TruncatedResponseError || error instanceof MalformedResponseError) {
            lastError = error;
            hadError = true;
            continue;
          }
          throw error;
        }
      }

      // All attempts exhausted.
      if (hadError) {
        throw lastError;
      }
      return {
        status: "invalid",
        invalidFields: lastInvalid!.invalidFields,
        rawResponse: lastInvalid!.rawResponse,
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
      const displayFile = scrubPaths(finding.file, rootPath);
      const message =
        `Feedback inválido — achado ${finding.id} excluído. Campos reprovados: ` +
        `${invalidFields.join(", ")} (${finding.category} em ${displayFile}:${finding.startLine})`;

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
