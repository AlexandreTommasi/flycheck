/**
 * Shared pipeline logic reused by both check.ts and test-feedback-real.ts.
 * Not a runnable script — import from here, do not execute directly.
 */

import "dotenv/config";
import { readFileSync, existsSync } from "fs";
import * as readline from "readline";
import * as path from "path";
import { AnthropicProvider } from "../src/providers/anthropic";
import { scanWorkspace, findFiles } from "../src/triage/index";
import { analyzeProject } from "../src/analysis/index";
import { generateFeedback } from "../src/feedback/index";
import { createRunLogger } from "../src/logging/runLogger";
import type { Finding, EducationalFeedback } from "../src/types";
import type { TokenUsage } from "../src/providers/types";

export interface PipelineOptions {
  /** Skip Contextual Analysis and Feedback; run only Triage (zero API cost). */
  onlyTriage?: boolean;
  /** Run Triage and Analysis but skip Educational Feedback. */
  noFeedback?: boolean;
  /** Cap how many findings go to Feedback, ordered critical → important → suggestion. */
  maxFindings?: number | null;
  /** Skip the >20-call confirmation prompt. */
  yes?: boolean;
}

const SEVERITY_ORDER = { critical: 0, important: 1, suggestion: 2 } as const;

function sortBySeverity(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

function askConfirm(question: string): Promise<boolean> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim().toLowerCase() !== "n");
    });
  });
}

export function printFeedback(finding: Finding, feedback: EducationalFeedback) {
  const fileName = finding.file.split(/[\\/]/).pop();
  console.log(`\n${"═".repeat(70)}`);
  console.log(`Finding: [${finding.severity.toUpperCase()}] ${fileName}:${finding.startLine}`);
  console.log(`Category: ${finding.category}`);
  console.log(`ID: ${finding.id}`);
  console.log(`${"─".repeat(70)}`);
  console.log(`What's wrong:\n  ${feedback.whatIsWrong}`);
  console.log(`\nWhy it matters:\n  ${feedback.whyItMatters}`);
  console.log(`\nReal-world consequence:\n  ${feedback.realWorldConsequence}`);
  console.log(`\nThink about it:\n  ${feedback.socraticQuestion}`);
  console.log(`\nSuggested fix:\n  ${feedback.suggestedFix}`);
}

export function buildCodeMap(findings: Finding[]): Map<string, string> {
  const codeMap = new Map<string, string>();
  const seen = new Set<string>();
  for (const f of findings) {
    if (seen.has(f.file)) continue;
    seen.add(f.file);
    if (existsSync(f.file)) {
      codeMap.set(f.file, readFileSync(f.file, "utf-8"));
    }
  }
  return codeMap;
}

export async function runPipeline(
  targetDir: string,
  label: string,
  options: PipelineOptions | number | null = {}
) {
  // Backward-compat: accept old positional maxFindings arg
  const opts: PipelineOptions =
    options === null || typeof options === "number" ? { maxFindings: options } : options;

  const { onlyTriage = false, noFeedback = false, yes = false } = opts;
  const maxFindings = opts.maxFindings ?? null;

  const provider = new AnthropicProvider();
  const logger = createRunLogger({ targetPath: path.basename(targetDir), rootPath: targetDir });
  console.log(`\nrunId desta execução: ${logger.runId}`);

  const files = await findFiles(targetDir);
  const totalFiles = files.length;

  // ── Step 1: Triage (always runs, zero LLM cost) ────────────────────────────
  console.log(`\nStep 1: Running Triage Agent against ${label}...`);
  const triageFindings = await scanWorkspace(targetDir);
  console.log(`  → ${triageFindings.length} triage finding(s)`);

  if (onlyTriage) {
    console.log("\n[--only-triage] Parando após a Triagem. Nenhuma chamada à API foi feita.");
    logger.finish({
      totalFiles,
      triageFindings: triageFindings.length,
      analysisFindings: 0,
      feedbacksGenerated: 0,
      feedbacksExcluded: 0,
      findings: triageFindings,
    });
    return;
  }

  // ── Estimate API calls and ask for confirmation ─────────────────────────────
  const analysisCallCount = totalFiles;
  const feedbackCallEstimate = noFeedback
    ? 0
    : maxFindings !== null
      ? Math.min(triageFindings.length, maxFindings)
      : triageFindings.length;

  console.log(`\nPlano de execução:`);
  console.log(`  Análise Contextual  : ${analysisCallCount} chamada(s) à API`);
  if (!noFeedback) {
    console.log(
      `  Feedback Educativo  : ~${feedbackCallEstimate} chamada(s) à API (estimativa pós-análise)`
    );
  } else {
    console.log(`  Feedback Educativo  : pulado (--no-feedback)`);
  }

  const totalCallEstimate = analysisCallCount + feedbackCallEstimate;
  if (totalCallEstimate > 20 && !yes) {
    const ok = await askConfirm(
      `\nEstimativa total: ${totalCallEstimate} chamadas à API. Continuar? (S/n) `
    );
    if (!ok) {
      console.log("Cancelado pelo usuário.");
      return;
    }
  }

  // ── Step 2: Contextual Analysis ────────────────────────────────────────────
  let analysisTokens: TokenUsage | undefined;
  console.log("\nStep 2: Running Contextual Analysis Agent...");
  const analysisFindings = await analyzeProject(
    targetDir,
    triageFindings,
    provider,
    logger.reportError,
    (u) => {
      analysisTokens = u;
    }
  );
  console.log(`  → ${analysisFindings.length} analysis finding(s)`);
  if (analysisTokens) {
    console.log(
      `     tokens: ${analysisTokens.inputTokens} in / ${analysisTokens.outputTokens} out` +
        ` — US$ ${analysisTokens.estimatedCostUsd.toFixed(4)}`
    );
  }

  const allFindings = [...triageFindings, ...analysisFindings];
  console.log(`\nTotal findings: ${allFindings.length}`);

  if (noFeedback) {
    console.log("\n[--no-feedback] Feedback pulado.");
    logger.finish({
      totalFiles,
      triageFindings: triageFindings.length,
      analysisFindings: analysisFindings.length,
      feedbacksGenerated: 0,
      feedbacksExcluded: allFindings.length,
      findings: allFindings,
      analysisTokens,
    });
    return;
  }

  if (allFindings.length === 0) {
    console.log("No findings to generate feedback for.");
    logger.finish({
      totalFiles,
      triageFindings: triageFindings.length,
      analysisFindings: analysisFindings.length,
      feedbacksGenerated: 0,
      feedbacksExcluded: 0,
      findings: allFindings,
      analysisTokens,
    });
    return;
  }

  // Apply severity ordering before capping with maxFindings
  const sortedFindings = sortBySeverity(allFindings);
  const findingsToProcess =
    maxFindings !== null ? sortedFindings.slice(0, maxFindings) : sortedFindings;

  const limitNote =
    maxFindings !== null ? ` (limited to ${maxFindings}, ordered by severity)` : ` (all findings)`;
  console.log(
    `\nStep 3: Generating Educational Feedback for ${findingsToProcess.length} finding(s)${limitNote}...`
  );

  // ── Step 3: Educational Feedback ───────────────────────────────────────────
  let feedbackTokens: TokenUsage | undefined;
  const codeMap = buildCodeMap(findingsToProcess);
  const feedbacks = await generateFeedback(
    findingsToProcess,
    codeMap,
    provider,
    "pt-BR",
    logger.reportError,
    (u) => {
      feedbackTokens = u;
    }
  );

  if (feedbackTokens) {
    console.log(
      `  tokens: ${feedbackTokens.inputTokens} in / ${feedbackTokens.outputTokens} out` +
        ` — US$ ${feedbackTokens.estimatedCostUsd.toFixed(4)}`
    );
  }

  const feedbackById = new Map(feedbacks.map((fb) => [fb.findingId, fb]));

  console.log(`\n${"═".repeat(70)}`);
  console.log("EDUCATIONAL FEEDBACK RESULTS");

  for (const finding of findingsToProcess) {
    const feedback = feedbackById.get(finding.id);
    if (feedback) {
      printFeedback(finding, feedback);
    } else {
      const fileName = finding.file.split(/[\\/]/).pop();
      console.log(`\n${"═".repeat(70)}`);
      console.log(
        `[AVISO] Feedback ausente para ${fileName}:${finding.startLine} (${finding.category}) — excluído por truncamento ou validação falha.`
      );
    }
  }

  const summary = logger.finish({
    totalFiles,
    triageFindings: triageFindings.length,
    analysisFindings: analysisFindings.length,
    feedbacksGenerated: feedbacks.length,
    feedbacksExcluded: findingsToProcess.length - feedbacks.length,
    findings: allFindings,
    analysisTokens,
    feedbackTokens,
  });

  console.log(`\n${"═".repeat(70)}`);
  console.log(
    `\nDone. ${feedbacks.length}/${findingsToProcess.length} feedback(s) gerado(s) com sucesso.`
  );
  console.log(
    `Execução ${summary.runId} registrada em logs/runs.jsonl (${summary.durationMs}ms).` +
      ` Rode "npm run log-summary" para ver o agregado.`
  );
}
