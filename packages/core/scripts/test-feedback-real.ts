/**
 * Manual test of the Educational Feedback Agent against real files.
 * Does NOT run in CI — use only during local development.
 *
 * Usage:
 *   cd packages/core
 *   npm run test-feedback-real                        # uses built-in fixtures, first 2 findings
 *   npm run test-feedback-real -- --path /some/dir    # full pipeline against a real directory, all findings
 *
 * Requires: ANTHROPIC_API_KEY in the .env file (copy .env.example as .env).
 */

import "dotenv/config";
import { writeFileSync, mkdtempSync, rmSync, readFileSync, existsSync } from "fs";
import { tmpdir } from "os";
import path, { join } from "path";
import { AnthropicProvider } from "../src/providers/anthropic";
import { scanWorkspace } from "../src/triage/index";
import { analyzeProject } from "../src/analysis/index";
import { generateFeedback } from "../src/feedback/index";
import type { Finding, EducationalFeedback } from "../src/types";

const EXAMPLE_DIVISION_WITHOUT_GUARD = `
export function calculateAverage(values: number[]): number {
  const sum = values.reduce((acc, v) => acc + v, 0);
  return sum / values.length; // edge case: empty array → NaN
}

export function findFirst(list: string[], prefix: string): string {
  return list.filter((s) => s.startsWith(prefix))[0]; // may return undefined
}
`;

const EXAMPLE_WEAK_AUTHENTICATION = `
import * as fs from "fs";

export function readData(userId: string, filePath: string): string {
  // PROBLEM: does not validate whether userId matches the file owner
  // nor whether filePath is within the allowed directory
  return fs.readFileSync(filePath, "utf-8");
}

export function processPayment(amount: number): boolean {
  if (amount > 0) {
    console.log("Payment processed: " + amount);
    return true;
  }
  // edge case: amount === 0 returns undefined implicitly (not false)
}
`;

// ── Argument parsing ──────────────────────────────────────────────────────────
function parseArgs(): { pathArg: string | null } {
  const args = process.argv.slice(2);
  const idx = args.indexOf("--path");
  if (idx !== -1 && args[idx + 1]) {
    return { pathArg: path.resolve(args[idx + 1]!) };
  }
  return { pathArg: null };
}

// ── Output helper ─────────────────────────────────────────────────────────────
function printFeedback(finding: Finding, feedback: EducationalFeedback) {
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

function buildCodeMap(findings: Finding[]): Map<string, string> {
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

async function runPipeline(targetDir: string, label: string, maxFindings: number | null) {
  const provider = new AnthropicProvider();

  console.log(`\nStep 1: Running Triage Agent against ${label}...`);
  const triageFindings = await scanWorkspace(targetDir);
  console.log(`  → ${triageFindings.length} triage finding(s)`);

  console.log("Step 2: Running Contextual Analysis Agent...");
  const analysisFindings = await analyzeProject(targetDir, triageFindings, provider);
  console.log(`  → ${analysisFindings.length} analysis finding(s)`);

  const allFindings = [...triageFindings, ...analysisFindings];
  console.log(`\nTotal findings: ${allFindings.length}`);

  if (allFindings.length === 0) {
    console.log("No findings to generate feedback for.");
    return;
  }

  const findingsToProcess = maxFindings !== null ? allFindings.slice(0, maxFindings) : allFindings;

  const limitNote = maxFindings !== null ? ` (limited to first ${maxFindings})` : ` (all findings)`;
  console.log(
    `\nStep 3: Generating Educational Feedback for ${findingsToProcess.length} finding(s)${limitNote}...`
  );

  const codeMap = buildCodeMap(findingsToProcess);
  const feedbacks = await generateFeedback(findingsToProcess, codeMap, provider);

  // Build lookup for clean print loop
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

  console.log(`\n${"═".repeat(70)}`);
  console.log(
    `\nDone. ${feedbacks.length}/${findingsToProcess.length} feedback(s) gerado(s) com sucesso.`
  );
}

// ── FREE SCAN mode: any folder, all findings ──────────────────────────────────
async function freeScanMode(target: string) {
  console.log("=== Manual Test — Educational Feedback Agent (free scan) ===");
  await runPipeline(target, target, null);
}

// ── FIXTURES mode: built-in example files, first 2 findings ──────────────────
async function fixturesMode() {
  console.log("=== Manual Test — Educational Feedback Agent (fixtures) ===");
  const tempDir = mkdtempSync(join(tmpdir(), "flycheck-feedback-real-"));

  try {
    const fileA = join(tempDir, "calculation.ts");
    const fileB = join(tempDir, "data.ts");
    writeFileSync(fileA, EXAMPLE_DIVISION_WITHOUT_GUARD, "utf-8");
    writeFileSync(fileB, EXAMPLE_WEAK_AUTHENTICATION, "utf-8");
    await runPipeline(tempDir, "built-in fixtures", 2);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

// ── Entry point ───────────────────────────────────────────────────────────────
async function main() {
  const { pathArg } = parseArgs();
  if (pathArg) {
    await freeScanMode(pathArg);
  } else {
    await fixturesMode();
  }
}

main().catch((err) => {
  console.error("Error:", err);
  process.exit(1);
});
