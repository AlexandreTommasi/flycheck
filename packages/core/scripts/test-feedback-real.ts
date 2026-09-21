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

import { writeFileSync, mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import path, { join } from "path";
import { runPipeline } from "./pipeline-runner";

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

// ── FREE SCAN mode: any folder, all findings ──────────────────────────────────
async function freeScanMode(target: string) {
  console.log("=== Manual Test — Educational Feedback Agent (free scan) ===");
  // Com --path, processa todos os achados (sem limite) — usado para testar contra projetos reais.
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
    // Sem --path, roda contra fixtures fixas e limita a 2 achados — smoke test rápido, não análise completa.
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
