import path from "path";
import { readdirSync } from "fs";
import { scanWorkspace } from "../src/triage";
import type { Finding } from "../src/types";

// ── ANSI colors ──────────────────────────────────────────────────────────────
const C = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
  gray: "\x1b[90m",
};

function colorize(text: string, ...styles: string[]): string {
  return styles.join("") + text + C.reset;
}

// ── Argument parsing ──────────────────────────────────────────────────────────
function parseArgs(): { pathArg: string | null } {
  const args = process.argv.slice(2);
  const idx = args.indexOf("--path");
  if (idx !== -1 && args[idx + 1]) {
    return { pathArg: path.resolve(args[idx + 1]!) };
  }
  return { pathArg: null };
}

// ── FREE SCAN mode: any folder ────────────────────────────────────────────────
async function freeScanMode(target: string) {
  console.log(
    colorize("\n╔══════════════════════════════════════════════════════════╗", C.cyan, C.bold)
  );
  console.log(colorize("  FlyCheck — Triage Agent (free scan)", C.cyan, C.bold));
  console.log(
    colorize("╚══════════════════════════════════════════════════════════╝\n", C.cyan, C.bold)
  );
  console.log(colorize(`Folder: ${target}\n`, C.gray));

  const findings = await scanWorkspace(target);

  if (findings.length === 0) {
    console.log(colorize("  No findings. Clean code!\n", C.green, C.bold));
    return;
  }

  // Group by file
  const byFile = new Map<string, Finding[]>();
  for (const f of findings) {
    if (!byFile.has(f.file)) byFile.set(f.file, []);
    byFile.get(f.file)!.push(f);
  }

  // Display by file
  for (const [file, list] of byFile) {
    const relative = path.relative(target, file);
    console.log(colorize(`\n📄 ${relative}`, C.bold));
    console.log("─".repeat(Math.min(relative.length + 4, 80)));

    for (const f of list) {
      const sevColor =
        f.severity === "critical" ? C.red : f.severity === "important" ? C.yellow : C.cyan;

      console.log(
        `  ${colorize(`[${f.severity}]`, sevColor, C.bold).padEnd(28)} ` +
          colorize(`line ${f.startLine}`, C.gray)
      );
      console.log(`  ${colorize("category:", C.gray)} ${f.category}`);
      console.log(`  ${colorize("description:", C.gray)} ${f.technicalDescription}`);
      console.log(`  ${colorize("id:", C.gray)} ${f.id}`);
      console.log();
    }
  }

  // Summary by category
  const byCategory = new Map<string, number>();
  for (const f of findings) {
    byCategory.set(f.category, (byCategory.get(f.category) ?? 0) + 1);
  }

  console.log(colorize("══════════════════════════════════════════════════════════", C.bold));
  console.log(colorize("  SUMMARY", C.bold));
  console.log(colorize("══════════════════════════════════════════════════════════\n", C.bold));
  console.log(`  Total findings  : ${colorize(String(findings.length), C.yellow, C.bold)}`);
  console.log(`  Files affected  : ${colorize(String(byFile.size), C.yellow)}\n`);
  console.log(colorize("  By category:", C.bold));
  for (const [cat, count] of [...byCategory].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${colorize(String(count).padStart(3), C.yellow)}  ${cat}`);
  }
  console.log();
}

// ── SCENARIOS mode: validation against fixtures ───────────────────────────────
type ScenarioType = "positive" | "negative" | "clean";

function classify(name: string): ScenarioType {
  if (name.includes(".positive.")) return "positive";
  if (name.includes(".negative.")) return "negative";
  return "clean";
}

const BYOK_PROVIDERS = ["secret-openai", "secret-anthropic", "secret-google"];

function isProvider(name: string): string | null {
  for (const p of BYOK_PROVIDERS) {
    if (name.startsWith(p)) return p;
  }
  return null;
}

async function scenariosMode(scenariosDir: string) {
  console.log(
    colorize("\n╔══════════════════════════════════════════════════════════╗", C.cyan, C.bold)
  );
  console.log(colorize("  FlyCheck — Triage Agent Manual Validation", C.cyan, C.bold));
  console.log(
    colorize("╚══════════════════════════════════════════════════════════╝\n", C.cyan, C.bold)
  );
  console.log(colorize(`Folder: ${scenariosDir}\n`, C.gray));

  const allFindings = await scanWorkspace(scenariosDir);

  const findingsByFile = new Map<string, Finding[]>();
  for (const finding of allFindings) {
    const name = path.basename(finding.file);
    if (!findingsByFile.has(name)) findingsByFile.set(name, []);
    findingsByFile.get(name)!.push(finding);
  }

  const files = readdirSync(scenariosDir)
    .filter((f) => f.endsWith(".js") || f.endsWith(".ts"))
    .sort();

  console.log(colorize("RESULTS BY SCENARIO", C.bold));
  console.log("─".repeat(80));

  const columns = ["FILE", "TYPE", "FINDINGS", "CATEGORIES", "STATUS"];
  console.log(
    colorize(columns[0]!.padEnd(42), C.bold) +
      colorize(columns[1]!.padEnd(10), C.bold) +
      colorize(columns[2]!.padEnd(9), C.bold) +
      colorize(columns[3]!, C.bold)
  );
  console.log("─".repeat(80));

  type Result = {
    name: string;
    type: ScenarioType;
    count: number;
    categories: string[];
    ok: boolean;
  };
  const results: Result[] = [];
  const byokResults: Result[] = [];

  for (const file of files) {
    const type = classify(file);
    const findings = findingsByFile.get(file) ?? [];
    const count = findings.length;
    const categories = [...new Set(findings.map((f) => f.category))];
    const ok = type === "positive" ? count > 0 : count === 0;
    const res: Result = { name: file, type, count, categories, ok };
    results.push(res);
    if (isProvider(file)) byokResults.push(res);

    const statusLabel = ok
      ? colorize("✓ OK", C.green)
      : type === "positive"
        ? colorize("✗ FALSE NEGATIVE", C.red, C.bold)
        : colorize("✗ FALSE POSITIVE", C.red, C.bold);

    const typeLabel =
      type === "positive"
        ? colorize("positive", C.yellow)
        : type === "negative"
          ? colorize("negative", C.cyan)
          : colorize("clean", C.gray);

    const countLabel = count > 0 ? colorize(String(count), C.yellow) : colorize("0", C.gray);
    const catLabel = categories.length > 0 ? categories.join(", ") : colorize("—", C.gray);

    console.log(file.padEnd(42) + typeLabel.padEnd(18) + countLabel.padEnd(17) + catLabel);
    if (findings.length > 0) {
      for (const f of findings) {
        console.log(
          colorize(`  → line ${f.startLine}: ${f.technicalDescription.slice(0, 70)}`, C.gray)
        );
      }
    }
    console.log(" ".repeat(42 + 10 + 9) + statusLabel);
  }

  console.log("─".repeat(80));

  console.log(colorize("\n══════════════════════════════════════════════════════════", C.cyan));
  console.log(colorize("  BYOK PROVIDER COVERAGE (secretlint)", C.cyan, C.bold));
  console.log(colorize("══════════════════════════════════════════════════════════\n", C.cyan));

  const providerName: Record<string, string> = {
    "secret-openai": "OpenAI  (sk-...)",
    "secret-anthropic": "Anthropic (sk-ant-...)",
    "secret-google": "Google/Gemini (AIza...)",
  };

  for (const p of BYOK_PROVIDERS) {
    const res = byokResults.find((r) => r.name.startsWith(p));
    const label = providerName[p] ?? p;
    if (!res) {
      console.log(`  ${label}: ${colorize("file not found", C.gray)}`);
      continue;
    }
    if (res.ok) {
      console.log(
        `  ${colorize("✓", C.green)} ${label} — ${res.count} finding(s) detected by secretlint`
      );
    } else {
      console.log(
        `  ${colorize("✗", C.red, C.bold)} ${label} — ${colorize("NOT detected", C.red)}`
      );
    }
  }

  console.log(colorize("\n══════════════════════════════════════════════════════════", C.bold));
  console.log(colorize("  FINAL SUMMARY", C.bold));
  console.log(colorize("══════════════════════════════════════════════════════════\n", C.bold));

  const positives = results.filter((r) => r.type === "positive");
  const negatives = results.filter((r) => r.type !== "positive");
  const positivesOk = positives.filter((r) => r.ok).length;
  const negativesOk = negatives.filter((r) => r.ok).length;
  const falseNegatives = positives.filter((r) => !r.ok);
  const falsePositives = negatives.filter((r) => !r.ok);

  console.log(
    `  Positive scenarios with ≥1 finding : ${colorize(`${positivesOk}/${positives.length}`, positivesOk === positives.length ? C.green : C.red)}`
  );
  console.log(
    `  Negative scenarios with 0 findings : ${colorize(`${negativesOk}/${negatives.length}`, negativesOk === negatives.length ? C.green : C.red)}`
  );

  if (falseNegatives.length === 0 && falsePositives.length === 0) {
    console.log(
      colorize("\n  All scenarios passed! Triage Agent working correctly.\n", C.green, C.bold)
    );
  } else {
    if (falseNegatives.length > 0) {
      console.log(colorize(`\n  FALSE NEGATIVES:`, C.red, C.bold));
      for (const r of falseNegatives) console.log(colorize(`    • ${r.name}`, C.red));
    }
    if (falsePositives.length > 0) {
      console.log(colorize(`\n  FALSE POSITIVES:`, C.red, C.bold));
      for (const r of falsePositives)
        console.log(
          colorize(`    • ${r.name} (${r.count} finding(s): ${r.categories.join(", ")})`, C.red)
        );
    }
    console.log();
  }
}

// ── Entry point ───────────────────────────────────────────────────────────────
async function main() {
  const { pathArg } = parseArgs();

  if (pathArg) {
    await freeScanMode(pathArg);
  } else {
    const scenariosDir = path.resolve(__dirname, "..", "test-scenarios");
    await scenariosMode(scenariosDir);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
