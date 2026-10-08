import { readFileSync } from "fs";
import { findFiles } from "../triage/files";
import { Finding, generateFindingId } from "../types";
import type { ErrorReporter } from "../logging/types";
import type { AIProvider, TokenUsage } from "../providers/types";
import { expandToBlock, deduplicateFindings } from "../shared/expandToBlock";

// Safety net applied after the LLM response — configurable constants.
// MAX_FINDINGS_PER_FILE caps findings from analysis per file (keeps highest severity).
// FEEDBACK_SEVERITIES controls which severities are forwarded to the Feedback agent.
export const MAX_FINDINGS_PER_FILE = 3;
export const FEEDBACK_SEVERITIES = new Set<Finding["severity"]>(["critical", "important"]);

const SEVERITY_ORDER: Record<Finding["severity"], number> = {
  critical: 0,
  important: 1,
  suggestion: 2,
};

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

const ZERO_USAGE: TokenUsage = { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 };

/** First lines of a stack trace — enough to locate the failure, no payload. */
function shortStack(error: unknown, lines = 3): string | undefined {
  if (!(error instanceof Error) || !error.stack) return undefined;
  return error.stack.split("\n").slice(0, lines).join("\n");
}

/** Best-effort provider label for the log ("AnthropicProvider" → "anthropic"). */
function providerName(provider: AIProvider): string {
  return provider.constructor.name.replace(/Provider$/, "").toLowerCase() || "unknown";
}

export async function analyzeProject(
  rootPath: string,
  triageFindings: Finding[],
  provider: AIProvider,
  onError?: ErrorReporter,
  onTotalUsage?: (usage: TokenUsage) => void
): Promise<Finding[]> {
  const files = await findFiles(rootPath);
  const result: Finding[] = [];
  let accUsage = ZERO_USAGE;

  for (const file of files) {
    let code: string;
    try {
      code = readFileSync(file, "utf-8");
    } catch {
      console.warn(`[flycheck] Could not read file: ${file}`);
      continue;
    }

    const fileTriageFindings = triageFindings.filter((f) => f.file === file);

    let rawFindings;
    try {
      rawFindings = await provider.analyzeCode(code, fileTriageFindings, file, (u) => {
        accUsage = addUsage(accUsage, u);
      });
    } catch (err) {
      // A provider failure here still aborts the run, as before — but it no
      // longer vanishes: the log keeps enough to investigate afterwards.
      onError?.({
        errorType: "api-exception",
        provider: providerName(provider),
        file,
        message: err instanceof Error ? err.message : String(err),
        stack: shortStack(err),
      });
      throw err;
    }

    const totalLines = code.split("\n").length;
    const fileFindings: Finding[] = [];

    for (const raw of rawFindings) {
      if (raw.startLine < 1 || raw.startLine > totalLines) {
        onError?.({
          errorType: "api-exception",
          provider: providerName(provider),
          file,
          message: `Finding discarded: startLine ${raw.startLine} is out of bounds (file has ${totalLines} lines)`,
        });
        continue;
      }

      const { startLine, endLine } = expandToBlock(code, raw.startLine, raw.endLine, {
        fileName: file,
      });

      fileFindings.push({
        id: generateFindingId(file, startLine, raw.category),
        file,
        startLine,
        endLine,
        severity: raw.severity,
        category: raw.category,
        origin: "analysis",
        technicalDescription: raw.technicalDescription,
      });
    }

    const deduplicated = deduplicateFindings(fileFindings);
    // Safety net: cap per-file findings at MAX_FINDINGS_PER_FILE, keeping highest severity.
    const capped = [...deduplicated]
      .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
      .slice(0, MAX_FINDINGS_PER_FILE);
    result.push(...capped);
  }

  onTotalUsage?.(accUsage);
  return result;
}
