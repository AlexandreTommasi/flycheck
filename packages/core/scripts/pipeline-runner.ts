/**
 * Shared pipeline logic reused by both check.ts and test-feedback-real.ts.
 * Not a runnable script — import from here, do not execute directly.
 */

import "dotenv/config";
import { readFileSync, existsSync } from "fs";
import * as path from "path";
import { AnthropicProvider } from "../src/providers/anthropic";
import { scanWorkspace, findFiles } from "../src/triage/index";
import { analyzeProject } from "../src/analysis/index";
import { generateFeedback } from "../src/feedback/index";
import { createRunLogger } from "../src/logging/runLogger";
import type { Finding, EducationalFeedback } from "../src/types";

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

export async function runPipeline(targetDir: string, label: string, maxFindings: number | null) {
  const provider = new AnthropicProvider();

  // Only the folder NAME goes in the log — never the absolute path, which would
  // record the personal directory layout of whoever ran the analysis.
  const logger = createRunLogger({ targetPath: path.basename(targetDir), rootPath: targetDir });
  console.log(`\nrunId desta execução: ${logger.runId}`);

  const totalFiles = (await findFiles(targetDir)).length;

  console.log(`\nStep 1: Running Triage Agent against ${label}...`);
  const triageFindings = await scanWorkspace(targetDir);
  console.log(`  → ${triageFindings.length} triage finding(s)`);

  console.log("Step 2: Running Contextual Analysis Agent...");
  const analysisFindings = await analyzeProject(
    targetDir,
    triageFindings,
    provider,
    logger.reportError
  );
  console.log(`  → ${analysisFindings.length} analysis finding(s)`);

  const allFindings = [...triageFindings, ...analysisFindings];
  console.log(`\nTotal findings: ${allFindings.length}`);

  if (allFindings.length === 0) {
    console.log("No findings to generate feedback for.");
    logger.finish({
      totalFiles,
      triageFindings: triageFindings.length,
      analysisFindings: analysisFindings.length,
      feedbacksGenerated: 0,
      feedbacksExcluded: 0,
      findings: allFindings,
    });
    return;
  }

  const findingsToProcess = maxFindings !== null ? allFindings.slice(0, maxFindings) : allFindings;

  const limitNote = maxFindings !== null ? ` (limited to first ${maxFindings})` : ` (all findings)`;
  console.log(
    `\nStep 3: Generating Educational Feedback for ${findingsToProcess.length} finding(s)${limitNote}...`
  );

  const codeMap = buildCodeMap(findingsToProcess);
  const feedbacks = await generateFeedback(
    findingsToProcess,
    codeMap,
    provider,
    "pt-BR",
    logger.reportError
  );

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
