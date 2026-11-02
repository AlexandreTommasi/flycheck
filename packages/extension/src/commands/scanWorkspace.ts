import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";
import {
  scanWorkspace,
  findFiles,
  analyzeProject,
  postProcessFindings,
  generateFeedback,
  createRunLogger,
  AnthropicProvider,
  MissingApiKeyError,
  Finding,
  EducationalFeedback,
} from "@flycheck/core";
import { findingsStore } from "../store/findingsStore";
import { getApiKey } from "../secrets/apiKeyStore";
import { promptForApiKey } from "./configureApiKey";

/**
 * Resolves the key before any API call is made, offering to configure it when
 * nothing is stored. Returns undefined when the user chose not to configure —
 * the caller then aborts quietly instead of surfacing a technical error.
 */
async function ensureApiKey(secrets: vscode.SecretStorage): Promise<string | undefined> {
  const existing = await getApiKey(secrets);
  if (existing !== undefined) {
    return existing;
  }

  const choice = await vscode.window.showWarningMessage(
    "FlyCheck precisa de uma chave de API para analisar seu código.",
    { modal: true, detail: "A chave fica guardada no cofre do sistema, nunca no projeto." },
    "Configurar agora"
  );
  if (choice !== "Configurar agora") {
    return undefined;
  }

  return promptForApiKey(secrets);
}

/**
 * True when the provider rejected the credentials. Checks the HTTP status the
 * Anthropic SDK attaches to its errors, with a message fallback for providers
 * whose SDK does not expose one, plus the key-missing error raised by `core`.
 */
function isAuthenticationError(error: unknown): boolean {
  if (error instanceof MissingApiKeyError) {
    return true;
  }
  const status = (error as { status?: unknown } | null)?.status;
  if (status === 401 || status === 403) {
    return true;
  }
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  return (
    message.includes("invalid x-api-key") ||
    message.includes("authentication") ||
    message.includes("unauthorized")
  );
}

export function registerScanWorkspaceCommand(context: vscode.ExtensionContext): vscode.Disposable {
  const outputChannel = vscode.window.createOutputChannel("FlyCheck");
  let isScanning = false;

  return vscode.commands.registerCommand("flycheck.scanWorkspace", async () => {
    if (isScanning) {
      void vscode.window.showWarningMessage("FlyCheck: a análise já está em andamento.");
      return;
    }

    const rootPath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!rootPath) {
      void vscode.window.showErrorMessage("Abra uma pasta no VSCode para o FlyCheck analisar.");
      return;
    }

    // The guard is raised synchronously, before the first await. Resolving the
    // API key first would let a second invocation slip past this check while
    // the key prompt is still open.
    isScanning = true;
    void vscode.commands.executeCommand("setContext", "flycheck.scanning", true);

    // Only the folder NAME is logged — never the absolute path, which would
    // record the personal directory layout of whoever ran the analysis.
    const logger = createRunLogger({ targetPath: path.basename(rootPath), rootPath });

    try {
      // Resolved inside the try so the finally below always clears isScanning,
      // including when the user dismisses the prompt.
      const apiKey = await ensureApiKey(context.secrets);
      if (apiKey === undefined) {
        return;
      }

      outputChannel.clear();

      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: "FlyCheck",
          cancellable: false,
        },
        async (progress) => {
          progress.report({ message: "Iniciando análise..." });
          outputChannel.appendLine("FlyCheck: iniciando análise...");
          if ((vscode.workspace.workspaceFolders?.length ?? 0) > 1) {
            outputChannel.appendLine(
              `Múltiplas pastas de workspace abertas. Analisando apenas a primeira: "${path.basename(rootPath)}".`
            );
          }
          outputChannel.appendLine(`runId desta execução: ${logger.runId}`);

          const totalFiles = (await findFiles(rootPath)).length;

          // Step 1: deterministic scan (no LLM) for secrets and dangerous patterns
          progress.report({ message: "Triagem de padrões perigosos..." });
          outputChannel.appendLine("Executando Agente de Triagem...");
          const triageFindings: Finding[] = await scanWorkspace(rootPath);
          outputChannel.appendLine(`Triagem concluída: ${triageFindings.length} achado(s).`);

          // Step 2: LLM-based analysis, using triage findings as context
          progress.report({ message: "Análise contextual com IA..." });
          outputChannel.appendLine("Executando Agente de Análise Contextual...");
          // Key comes from the VSCode SecretStorage (see secrets/apiKeyStore.ts).
          // `core` never reads SecretStorage itself — it stays VSCode-free.
          const provider = new AnthropicProvider({ apiKey });
          const rawAnalysisFindings: Finding[] = await analyzeProject(
            rootPath,
            triageFindings,
            provider,
            logger.reportError
          );
          outputChannel.appendLine(
            `Análise Contextual concluída: ${rawAnalysisFindings.length} achado(s) antes dos filtros.`
          );

          // Apply defensive noise filter + range deduplication — same pipeline as the CLI runner.
          const {
            findings: allFindings,
            discardedByCategory,
            discardedFindings,
          } = postProcessFindings(triageFindings, rawAnalysisFindings);
          const analysisFindings = allFindings.filter((f) => f.origin === "analysis");
          const discardedTotal = [...discardedByCategory.values()].reduce((s, n) => s + n, 0);
          if (discardedTotal > 0) {
            const cats = [...discardedByCategory.entries()]
              .map(([c, n]) => `${n}x ${c}`)
              .join(", ");
            outputChannel.appendLine(
              `Descartados pelo filtro defensivo: ${discardedTotal} (${cats}).`
            );
          }
          outputChannel.appendLine(`Total de achados após filtros: ${allFindings.length}.`);

          // Step 3: Educational Feedback — one LLM call per finding, run in parallel.
          // Files that cannot be read are excluded from feedback generation to avoid
          // grounding-free LLM responses. Their findings are still shown in the output.
          progress.report({ message: "Gerando explicações educativas..." });
          outputChannel.appendLine("Executando Agente de Feedback Educativo...");
          const { codeMap, unreadableFiles } = readCodeFiles(allFindings, outputChannel);
          const findingsForFeedback = allFindings.filter((f) => !unreadableFiles.has(f.file));
          const feedbacks: EducationalFeedback[] = await generateFeedback(
            findingsForFeedback,
            codeMap,
            provider,
            "pt-BR",
            logger.reportError
          );
          outputChannel.appendLine(`Feedback gerado para ${feedbacks.length} achado(s).`);

          logger.finish({
            totalFiles,
            triageFindings: triageFindings.length,
            analysisFindings: analysisFindings.length,
            feedbacksGenerated: feedbacks.length,
            feedbacksExcluded: findingsForFeedback.length - feedbacks.length,
            findings: allFindings,
            discardedByCategory,
            discardedFindings,
          });

          // Publish results to the store so decorations and badges update automatically.
          findingsStore.setResults(allFindings, feedbacks, rootPath);

          // Build a lookup from findingId → feedback for the print loop below.
          const feedbackById = new Map<string, EducationalFeedback>(
            feedbacks.map((fb) => [fb.findingId, fb])
          );

          // Track findings whose feedback was attempted but failed (malformed/truncated LLM
          // response). These are in findingsForFeedback but absent from feedbackById.
          const feedbackFailedIds = new Set<string>(
            findingsForFeedback.filter((f) => !feedbackById.has(f.id)).map((f) => f.id)
          );
          if (feedbackFailedIds.size > 0) {
            outputChannel.appendLine(
              `[AVISO] ${feedbackFailedIds.size} achado(s) com feedback malformado ou inválido foram pulados.`
            );
          }

          // Print results
          outputChannel.appendLine("");
          outputChannel.appendLine("═".repeat(60));
          outputChannel.appendLine("RESULTADO DA ANÁLISE FLYCHECK");
          outputChannel.appendLine("═".repeat(60));

          for (const finding of allFindings) {
            const feedback = feedbackById.get(finding.id);
            const fileName = finding.file.split(/[\\/]/).pop() ?? finding.file;

            outputChannel.appendLine("");
            outputChannel.appendLine(
              `[${finding.severity.toUpperCase()}] ${fileName}:${finding.startLine}  (${finding.category})`
            );

            if (feedback) {
              outputChannel.appendLine(`Mosca diz: ${feedback.flySpeech}`);
              outputChannel.appendLine(`Pense nisso: ${feedback.socraticQuestion}`);
              outputChannel.appendLine(`Sugestão: ${feedback.suggestedFix}`);
            } else if (feedbackFailedIds.has(finding.id)) {
              outputChannel.appendLine(`[AVISO] Não foi possível gerar feedback para este achado.`);
            } else {
              outputChannel.appendLine(`[SEM FEEDBACK] Arquivo não pôde ser lido.`);
            }

            outputChannel.appendLine("─".repeat(60));
          }

          void vscode.window.showInformationMessage(
            `FlyCheck: análise concluída, ${allFindings.length} achado(s) encontrado(s).`
          );
        }
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // The analysis aborted. Record it before surfacing it, so a failure nobody
      // was watching still leaves a trace in errors.jsonl.
      logger.reportError({
        errorType: "api-exception",
        provider: "anthropic",
        message,
        stack:
          error instanceof Error && error.stack
            ? error.stack.split("\n").slice(0, 3).join("\n")
            : undefined,
      });
      outputChannel.appendLine(`Erro durante a análise: ${message}`);

      // A rejected key is the one failure the user can actually fix from here,
      // so it gets a dedicated path instead of the raw SDK message.
      if (isAuthenticationError(error)) {
        const choice = await vscode.window.showErrorMessage(
          "FlyCheck: a API recusou sua chave. Ela pode estar incorreta, revogada ou sem crédito.",
          "Reconfigurar chave"
        );
        if (choice === "Reconfigurar chave") {
          await promptForApiKey(context.secrets);
        }
      } else {
        const choice = await vscode.window.showErrorMessage(
          `FlyCheck: erro durante a análise — ${message}`,
          "Ver detalhes"
        );
        if (choice === "Ver detalhes") {
          outputChannel.show();
        }
      }
    } finally {
      isScanning = false;
      void vscode.commands.executeCommand("setContext", "flycheck.scanning", false);
    }
  });
}

interface CodeReadResult {
  codeMap: Map<string, string>;
  unreadableFiles: Set<string>;
}

function readCodeFiles(findings: Finding[], outputChannel: vscode.OutputChannel): CodeReadResult {
  const codeMap = new Map<string, string>();
  const unreadableFiles = new Set<string>();
  const seen = new Set<string>();

  for (const finding of findings) {
    if (seen.has(finding.file)) {
      continue;
    }
    seen.add(finding.file);
    try {
      codeMap.set(finding.file, fs.readFileSync(finding.file, "utf-8"));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      outputChannel.appendLine(
        `[AVISO] Não foi possível ler o arquivo ${finding.file}, ` +
          `achados desse arquivo serão pulados no feedback educativo: ${message}`
      );
      unreadableFiles.add(finding.file);
    }
  }

  return { codeMap, unreadableFiles };
}
