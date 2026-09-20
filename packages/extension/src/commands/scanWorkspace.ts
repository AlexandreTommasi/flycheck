import * as vscode from "vscode";
import { scanWorkspace, analyzeProject, AnthropicProvider, Finding } from "@flycheck/core";

/**
 * Registers the workspace scan command in VSCode.
 * Runs the Triage and Contextual Analysis agents from @flycheck/core
 * and prints the resulting findings to an output channel.
 *
 * NOTE: the Educational Feedback isn't wired in yet — still being built.. AnthropicProvider currently reads
 * ANTHROPIC_API_KEY from the environment — this must be replaced with
 * VSCode's SecretStorage once the BYOK flow is implemented in the
 * extension (see docs/flycheck-spec.md, BYOK section).
 */
export function registerScanWorkspaceCommand(_context: vscode.ExtensionContext): vscode.Disposable {
  const outputChannel = vscode.window.createOutputChannel("FlyCheck");

  return vscode.commands.registerCommand("flycheck.scanWorkspace", async () => {
    const rootPath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!rootPath) {
      vscode.window.showErrorMessage("FlyCheck: nenhuma pasta de workspace aberta.");
      return;
    }

    outputChannel.clear();
    outputChannel.show();
    outputChannel.appendLine("FlyCheck: iniciando análise...");

    try {
      // Step 1: deterministic scan (no LLM) for secrets and dangerous patterns
      outputChannel.appendLine("Executando Agente de Triagem...");
      const triageFindings: Finding[] = await scanWorkspace(rootPath);
      outputChannel.appendLine(`Triagem concluída: ${triageFindings.length} achado(s).`);

      // Step 2: LLM-based analysis, using triage findings as context
      outputChannel.appendLine("Executando Agente de Análise Contextual...");
      const provider = new AnthropicProvider();
      const analysisFindings: Finding[] = await analyzeProject(rootPath, triageFindings, provider);
      outputChannel.appendLine(
        `Análise Contextual concluída: ${analysisFindings.length} achado(s).`
      );

      const allFindings = [...triageFindings, ...analysisFindings];

      outputChannel.appendLine("");
      outputChannel.appendLine(`Total: ${allFindings.length} achado(s).`);
      outputChannel.appendLine(JSON.stringify(allFindings, null, 2));

      vscode.window.showInformationMessage(
        `FlyCheck: análise concluída, ${allFindings.length} achado(s) encontrado(s).`
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      outputChannel.appendLine(`Erro durante a análise: ${message}`);
      vscode.window.showErrorMessage(`FlyCheck: erro durante a análise — ${message}`);
    }
  });
}
