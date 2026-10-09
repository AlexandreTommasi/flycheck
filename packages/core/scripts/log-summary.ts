/**
 * FlyCheck — resumo agregado dos logs do pipeline.
 *
 * Lê `logs/runs.jsonl` e `logs/errors.jsonl` e imprime os números que
 * acompanham a evolução do pipeline (e que viram tabela/gráfico no artigo).
 *
 * Usage:
 *   cd packages/core
 *   npm run log-summary
 *   npm run log-summary -- --runs 5        # detalha só as 5 execuções mais recentes
 *   FLYCHECK_LOG_DIR=/outro/caminho npm run log-summary
 *
 * Este script NUNCA imprime `rawResponse`. Para investigar um caso específico,
 * abra `logs/errors.jsonl` diretamente e procure pelo runId/findingId.
 */

import { existsSync, readFileSync } from "fs";
import * as path from "path";
import { ERRORS_FILE, RUNS_FILE, resolveLogDir } from "../src/logging/logWriter";
import type { PipelineErrorEvent, RunSummary } from "../src/logging/types";

const DEFAULT_RECENT_RUNS = 10;

function readJsonl<T>(filePath: string): T[] {
  if (!existsSync(filePath)) return [];

  const records: T[] = [];
  const lines = readFileSync(filePath, "utf-8").split("\n");

  for (const [i, line] of lines.entries()) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    try {
      records.push(JSON.parse(trimmed) as T);
    } catch {
      // A truncated last line happens if a run was killed mid-write. Skip it
      // instead of failing the whole summary.
      console.warn(`[aviso] ${path.basename(filePath)}:${i + 1} — linha inválida, ignorada.`);
    }
  }

  return records;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m${Math.round(seconds % 60)}s`;
}

function formatPercent(part: number, total: number): string {
  if (total === 0) return "—";
  return `${((part / total) * 100).toFixed(1)}%`;
}

function countBy<T>(items: T[], key: (item: T) => string | undefined): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    const value = key(item);
    if (value === undefined) continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

function printRanking(counts: Map<string, number>, limit: number, indent = "  "): void {
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
  if (sorted.length === 0) {
    console.log(`${indent}(nenhum)`);
    return;
  }
  for (const [label, count] of sorted) {
    console.log(`${indent}${String(count).padStart(4)}  ${label}`);
  }
}

function parseRecentLimit(): number {
  const index = process.argv.indexOf("--runs");
  if (index === -1) return DEFAULT_RECENT_RUNS;
  const value = Number(process.argv[index + 1]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : DEFAULT_RECENT_RUNS;
}

function printRunsSection(runs: RunSummary[], recentLimit: number): void {
  console.log("EXECUÇÕES (runs.jsonl)");
  console.log("─".repeat(72));

  if (runs.length === 0) {
    console.log("  Nenhuma execução registrada ainda. Rode `npm run check` primeiro.\n");
    return;
  }

  const totalFindings = runs.reduce((sum, r) => sum + r.totalFindings, 0);
  const totalGenerated = runs.reduce((sum, r) => sum + r.feedbacksGenerated, 0);
  const totalExcluded = runs.reduce((sum, r) => sum + r.feedbacksExcluded, 0);
  const totalAttempted = totalGenerated + totalExcluded;
  const totalDuration = runs.reduce((sum, r) => sum + r.durationMs, 0);

  const severity = runs.reduce(
    (acc, r) => ({
      critical: acc.critical + r.findingsBySeverity.critical,
      important: acc.important + r.findingsBySeverity.important,
      suggestion: acc.suggestion + r.findingsBySeverity.suggestion,
    }),
    { critical: 0, important: 0, suggestion: 0 }
  );

  const timestamps = runs.map((r) => r.timestamp).sort();

  // Token/cost aggregation (only for runs that have usage data)
  const runsWithAnalysis = runs.filter((r) => r.analysisTokens);
  const runsWithFeedback = runs.filter((r) => r.feedbackTokens);
  const totalAnalysisCost = runsWithAnalysis.reduce(
    (sum, r) => sum + (r.analysisTokens?.estimatedCostUsd ?? 0),
    0
  );
  const totalFeedbackCost = runsWithFeedback.reduce(
    (sum, r) => sum + (r.feedbackTokens?.estimatedCostUsd ?? 0),
    0
  );
  const totalAnalysisIn = runsWithAnalysis.reduce(
    (sum, r) => sum + (r.analysisTokens?.inputTokens ?? 0),
    0
  );
  const totalAnalysisOut = runsWithAnalysis.reduce(
    (sum, r) => sum + (r.analysisTokens?.outputTokens ?? 0),
    0
  );
  const totalFeedbackIn = runsWithFeedback.reduce(
    (sum, r) => sum + (r.feedbackTokens?.inputTokens ?? 0),
    0
  );
  const totalFeedbackOut = runsWithFeedback.reduce(
    (sum, r) => sum + (r.feedbackTokens?.outputTokens ?? 0),
    0
  );

  console.log(`  Execuções registradas : ${runs.length}`);
  console.log(`  Período               : ${timestamps[0]} → ${timestamps[timestamps.length - 1]}`);
  console.log(`  Achados (total)       : ${totalFindings}`);
  console.log(`  Achados por execução  : ${(totalFindings / runs.length).toFixed(1)} em média`);
  console.log(`  Duração média         : ${formatDuration(totalDuration / runs.length)}`);
  console.log(
    `  Feedback bem-sucedido : ${totalGenerated}/${totalAttempted} ` +
      `(${formatPercent(totalGenerated, totalAttempted)})`
  );
  console.log(
    `  Severidade            : ${severity.critical} critical, ` +
      `${severity.important} important, ${severity.suggestion} suggestion`
  );

  if (runsWithAnalysis.length > 0) {
    const n = runsWithAnalysis.length;
    console.log(
      `  Análise (tokens/exec) : ${Math.round(totalAnalysisIn / n)} in / ` +
        `${Math.round(totalAnalysisOut / n)} out` +
        ` — US$ ${(totalAnalysisCost / n).toFixed(4)} médio`
    );
  }
  if (runsWithFeedback.length > 0) {
    const n = runsWithFeedback.length;
    console.log(
      `  Feedback (tokens/exec): ${Math.round(totalFeedbackIn / n)} in / ` +
        `${Math.round(totalFeedbackOut / n)} out` +
        ` — US$ ${(totalFeedbackCost / n).toFixed(4)} médio`
    );
  }
  if (runsWithAnalysis.length > 0 || runsWithFeedback.length > 0) {
    const totalCost = totalAnalysisCost + totalFeedbackCost;
    const n = Math.max(runsWithAnalysis.length, runsWithFeedback.length);
    console.log(`  Custo total médio/exec: US$ ${(totalCost / n).toFixed(4)}`);
  }

  console.log(`\n  Últimas ${Math.min(recentLimit, runs.length)} execuções:`);
  console.log(
    `  ${"runId".padEnd(22)} ${"pasta".padEnd(18)} ${"achados".padStart(7)} ` +
      `${"feedback".padStart(9)} ${"taxa".padStart(6)} ${"duração".padStart(8)}`
  );

  const recent = [...runs]
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .slice(-recentLimit);

  for (const run of recent) {
    const attempted = run.feedbacksGenerated + run.feedbacksExcluded;
    console.log(
      `  ${run.runId.padEnd(22)} ${run.targetPath.slice(0, 18).padEnd(18)} ` +
        `${String(run.totalFindings).padStart(7)} ` +
        `${`${run.feedbacksGenerated}/${attempted}`.padStart(9)} ` +
        `${formatPercent(run.feedbacksGenerated, attempted).padStart(6)} ` +
        `${formatDuration(run.durationMs).padStart(8)}`
    );
  }

  console.log("");
}

function printErrorsSection(errors: PipelineErrorEvent[], runs: RunSummary[]): void {
  console.log("ERROS (errors.jsonl)");
  console.log("─".repeat(72));

  if (errors.length === 0) {
    console.log("  Nenhum erro registrado. 🎉\n");
    return;
  }

  console.log(`  Eventos registrados: ${errors.length}\n`);

  console.log("  Por tipo:");
  printRanking(
    countBy(errors, (e) => e.errorType),
    10
  );

  console.log("\n  Categorias de achado que mais falham:");
  printRanking(
    countBy(errors, (e) => ("category" in e ? e.category : undefined)),
    5
  );

  console.log("\n  Arquivos que mais falham:");
  printRanking(
    countBy(errors, (e) => ("file" in e && e.file ? path.basename(e.file) : undefined)),
    5
  );

  console.log("\n  Execuções com mais erros:");
  printRanking(
    countBy(errors, (e) => e.runId),
    5
  );

  const knownRunIds = new Set(runs.map((r) => r.runId));
  const orphans = errors.filter((e) => !knownRunIds.has(e.runId));
  if (orphans.length > 0) {
    // Expected while a run is still in flight, or if runs.jsonl was cleaned up
    // separately — worth surfacing, not worth failing over.
    console.log(
      `\n  [aviso] ${orphans.length} evento(s) com runId sem linha correspondente em ${RUNS_FILE}.`
    );
  }

  console.log(
    `\n  Para investigar um caso, abra ${ERRORS_FILE} e procure pelo runId/findingId.` +
      `\n  O conteúdo bruto da LLM (rawResponse) fica só no arquivo, nunca nesta tela.`
  );
  console.log("");
}

function main(): void {
  const logDir = resolveLogDir();
  const runs = readJsonl<RunSummary>(path.join(logDir, RUNS_FILE));
  const errors = readJsonl<PipelineErrorEvent>(path.join(logDir, ERRORS_FILE));

  console.log("\n=== FlyCheck — Resumo dos Logs ===");
  console.log(`Pasta de logs: ${logDir}\n`);

  printRunsSection(runs, parseRecentLimit());
  printErrorsSection(errors, runs);
}

main();
