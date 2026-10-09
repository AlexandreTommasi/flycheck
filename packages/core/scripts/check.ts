/**
 * FlyCheck — pipeline completo via terminal.
 * Comando oficial para analisar qualquer pasta JS/TS.
 *
 * Usage:
 *   cd packages/core
 *   npm run check                              # pergunta interativamente qual pasta analisar
 *   npm run check -- "caminho/da/pasta"        # passa a pasta direto
 *   npm run check -- . --only-triage           # só triagem (custo zero)
 *   npm run check -- . --no-feedback           # triagem + análise, sem feedback
 *   npm run check -- . --max-findings 10       # limita o feedback a 10 achados (critical first)
 *   npm run check -- . --yes                   # pula a confirmação se >20 chamadas à API
 *
 * Requires: ANTHROPIC_API_KEY in the .env file (copy .env.example as .env).
 */

import * as readline from "readline";
import * as path from "path";
import type { PipelineOptions } from "./pipeline-runner";
import { runPipeline } from "./pipeline-runner";

function parseFlags(): { targetArg: string | null; opts: PipelineOptions } {
  const args = process.argv.slice(2);

  let targetArg: string | null = null;
  const opts: PipelineOptions = {};

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--only-triage") {
      opts.onlyTriage = true;
    } else if (arg === "--no-feedback") {
      opts.noFeedback = true;
    } else if (arg === "--yes" || arg === "-y") {
      opts.yes = true;
    } else if (arg === "--max-findings") {
      const raw = args[++i];
      const n = Number(raw);
      if (!raw || !Number.isFinite(n) || n < 1) {
        console.error(
          `[check] --max-findings requer um inteiro positivo, recebeu: ${raw ?? "(nada)"}`
        );
        process.exit(1);
      }
      opts.maxFindings = Math.floor(n);
    } else if (!arg.startsWith("-")) {
      targetArg = path.resolve(arg);
    }
  }

  return { targetArg, opts };
}

function askForFolder(): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question("Qual pasta você quer analisar? (Enter para usar a pasta atual): ", (answer) => {
      rl.close();
      const trimmed = answer.trim();
      resolve(trimmed ? path.resolve(trimmed) : process.cwd());
    });
  });
}

async function main() {
  console.log("=== FlyCheck — Análise de Código ===\n");

  const { targetArg, opts } = parseFlags();
  const targetDir = targetArg ?? (await askForFolder());

  console.log(`Analisando: ${targetDir}`);

  await runPipeline(targetDir, targetDir, opts);
}

main().catch((err) => {
  console.error("Error:", err);
  process.exit(1);
});
