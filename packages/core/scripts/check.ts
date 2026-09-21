/**
 * FlyCheck — pipeline completo via terminal.
 * Comando oficial para analisar qualquer pasta JS/TS.
 *
 * Usage:
 *   cd packages/core
 *   npm run check                          # pergunta interativamente qual pasta analisar
 *   npm run check -- "caminho/da/pasta"    # passa a pasta direto, sem perguntar
 *
 * Requires: ANTHROPIC_API_KEY in the .env file (copy .env.example as .env).
 */

import * as readline from "readline";
import * as path from "path";
import { runPipeline } from "./pipeline-runner";

function resolveTargetFromArgs(): string | null {
  const arg = process.argv[2];
  if (arg && !arg.startsWith("-")) {
    return path.resolve(arg);
  }
  return null;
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

  const fromArgs = resolveTargetFromArgs();
  const targetDir = fromArgs ?? (await askForFolder());

  console.log(`Analisando: ${targetDir}`);

  // Processa todos os achados (sem limite) — comportamento de produção.
  await runPipeline(targetDir, targetDir, null);
}

main().catch((err) => {
  console.error("Error:", err);
  process.exit(1);
});
