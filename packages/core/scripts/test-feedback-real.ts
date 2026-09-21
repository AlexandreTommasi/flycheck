/**
 * Manual test of the Educational Feedback Agent against real files.
 * Does NOT run in CI — use only during local development.
 *
 * Usage:
 *   cd packages/core
 *   npm run test-feedback-real
 *
 * Runs the full pipeline (Triage → Contextual Analysis → Educational Feedback)
 * against built-in fixtures and prints feedback for the first 2 findings.
 *
 * Requires: ANTHROPIC_API_KEY in the .env file (copy .env.example as .env).
 */

import "dotenv/config";
import { writeFileSync, mkdtempSync, rmSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { AnthropicProvider } from "../src/providers/anthropic";
import { scanWorkspace } from "../src/triage/index";
import { analyzeProject } from "../src/analysis/index";
import { generateFeedback } from "../src/feedback/index";
import type { Finding } from "../src/types";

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

function printFeedback(
  finding: Finding,
  feedback: {
    findingId: string;
    whatIsWrong: string;
    whyItMatters: string;
    realWorldConsequence: string;
    socraticQuestion: string;
    suggestedFix: string;
  }
) {
  const fileName = finding.file.split(/[\\/]/).pop();
  console.log(`\n${"═".repeat(70)}`);
  console.log(`Finding: [${finding.severity.toUpperCase()}] ${fileName}:${finding.startLine}`);
  console.log(`Category: ${finding.category}`);
  console.log(`ID: ${finding.id}`);
  console.log(`${"─".repeat(70)}`);
  console.log(`🐛 What's wrong:\n  ${feedback.whatIsWrong}`);
  console.log(`\n⚠️  Why it matters:\n  ${feedback.whyItMatters}`);
  console.log(`\n🌍 Real-world consequence:\n  ${feedback.realWorldConsequence}`);
  console.log(`\n🤔 Think about it:\n  ${feedback.socraticQuestion}`);
  console.log(`\n✅ Suggested fix:\n  ${feedback.suggestedFix}`);
}

async function main() {
  console.log("=== Manual Test — Educational Feedback Agent ===\n");
  console.log("Running full pipeline: Triage → Analysis → Feedback\n");

  const tempDir = mkdtempSync(join(tmpdir(), "flycheck-feedback-real-"));

  try {
    const fileA = join(tempDir, "calculation.ts");
    const fileB = join(tempDir, "data.ts");

    writeFileSync(fileA, EXAMPLE_DIVISION_WITHOUT_GUARD, "utf-8");
    writeFileSync(fileB, EXAMPLE_WEAK_AUTHENTICATION, "utf-8");

    const provider = new AnthropicProvider();

    console.log("Step 1: Running Triage Agent...");
    const triageFindings = await scanWorkspace(tempDir);
    console.log(`  → ${triageFindings.length} triage finding(s)`);

    console.log("Step 2: Running Contextual Analysis Agent...");
    const analysisFindings = await analyzeProject(tempDir, triageFindings, provider);
    console.log(`  → ${analysisFindings.length} analysis finding(s)`);

    const allFindings = [...triageFindings, ...analysisFindings];
    console.log(`\nTotal findings: ${allFindings.length}`);

    if (allFindings.length === 0) {
      console.log("No findings to generate feedback for.");
      return;
    }

    // Process only the first 2 findings to validate quality without burning tokens
    const findingsToProcess = allFindings.slice(0, 2);
    console.log(
      `\nStep 3: Generating Educational Feedback for ${findingsToProcess.length} finding(s)...`
    );

    const codeMap = new Map<string, string>([
      [fileA, readFileSync(fileA, "utf-8")],
      [fileB, readFileSync(fileB, "utf-8")],
    ]);

    const feedbacks = await generateFeedback(findingsToProcess, codeMap, provider);

    console.log(`\n${"═".repeat(70)}`);
    console.log("EDUCATIONAL FEEDBACK RESULTS");

    for (let i = 0; i < feedbacks.length; i++) {
      const finding = findingsToProcess[i]!;
      const feedback = feedbacks[i]!;
      printFeedback(finding, feedback);
    }

    console.log(`\n${"═".repeat(70)}`);
    console.log("\nDone.");
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("Error:", err);
  process.exit(1);
});
