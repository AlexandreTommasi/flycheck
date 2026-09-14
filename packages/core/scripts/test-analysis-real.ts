/**
 * Manual test of the Contextual Analysis Agent against real files.
 * Does NOT run in CI — use only during local development.
 *
 * Usage:
 *   cd packages/core
 *   npm run test-analysis-real              # uses built-in fixtures
 *   npm run test-analysis-real -- --path /some/dir  # analyzes a real directory
 *
 * Requires: ANTHROPIC_API_KEY in the .env file (copy .env.example as .env).
 */

import "dotenv/config";
import { writeFileSync, mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import path, { join } from "path";
import { AnthropicProvider } from "../src/providers/anthropic";
import { analyzeProject } from "../src/analysis/index";
import type { Finding } from "../src/types";

// --- Examples with subtle logic problems ---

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

// ── Shared output helper ──────────────────────────────────────────────────────
function printFindings(findings: Finding[], label: string) {
  console.log(`=== Manual Test — Contextual Analysis Agent ===\n`);
  console.log(`Analyzing ${label}...\n`);

  if (findings.length === 0) {
    console.log("No findings returned by the agent.");
  } else {
    console.log(`${findings.length} finding(s) found:\n`);
    for (const f of findings) {
      const fileName = f.file.split(/[\\/]/).pop();
      console.log(`[${f.severity.toUpperCase()}] ${fileName}:${f.startLine}`);
      console.log(`  Category    : ${f.category}`);
      console.log(`  Description : ${f.technicalDescription}`);
      console.log(`  ID          : ${f.id}`);
      console.log();
    }
  }
}

// ── FREE SCAN mode: any folder ────────────────────────────────────────────────
async function freeScanMode(target: string) {
  const provider = new AnthropicProvider();
  const findings = await analyzeProject(target, [], provider);
  printFindings(findings, target);
}

// ── FIXTURES mode: built-in example files ────────────────────────────────────
async function fixturesMode() {
  const tempDir = mkdtempSync(join(tmpdir(), "flycheck-real-test-"));

  try {
    const fileA = join(tempDir, "calculation.ts");
    const fileB = join(tempDir, "data.ts");

    writeFileSync(fileA, EXAMPLE_DIVISION_WITHOUT_GUARD, "utf-8");
    writeFileSync(fileB, EXAMPLE_WEAK_AUTHENTICATION, "utf-8");

    const provider = new AnthropicProvider();
    const findings = await analyzeProject(tempDir, [], provider);
    printFindings(findings, tempDir);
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
