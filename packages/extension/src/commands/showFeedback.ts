import * as vscode from "vscode";
import type { Finding, EducationalFeedback } from "@flycheck/core";
import { FeedbackPanel } from "../webview/feedbackPanel";
import { toEditorRange } from "../decorations/flyDecorator";
import { findingsStore } from "../store/findingsStore";

/**
 * Registers the `flycheck.showFeedback` command.
 * Focuses the code range in the editor and opens the educational feedback panel.
 */
export function registerShowFeedbackCommand(context: vscode.ExtensionContext): vscode.Disposable {
  return vscode.commands.registerCommand(
    "flycheck.showFeedback",
    async (finding?: Finding, feedback?: EducationalFeedback, fileUri?: vscode.Uri) => {
      let targetFinding = finding;
      let targetFeedback = feedback;
      let targetUri = fileUri;

      // When triggered without arguments (e.g. from Command Palette),
      // look for a finding at the active editor's cursor position.
      if (!targetFinding) {
        const editor = vscode.window.activeTextEditor;
        if (editor) {
          const entry = findingsStore.getForFile(editor.document.uri);
          if (entry && entry.findings.length > 0) {
            const cursorLine = editor.selection?.active ? editor.selection.active.line + 1 : 1;

            targetFinding =
              entry.findings.find((f) => cursorLine >= f.startLine && cursorLine <= f.endLine) ??
              entry.findings[0];

            if (targetFinding) {
              targetFeedback = entry.feedbacks.get(targetFinding.id);
              targetUri = editor.document.uri;
            }
          }
        }
      }

      if (!targetFinding) {
        void vscode.window.showInformationMessage(
          "FlyCheck: nenhum achado encontrado para exibição."
        );
        return;
      }

      if (targetUri) {
        try {
          const doc = await vscode.workspace.openTextDocument(targetUri);
          const range = toEditorRange(
            targetFinding.startLine,
            targetFinding.endLine,
            doc.lineCount
          );
          await vscode.window.showTextDocument(doc, {
            preserveFocus: true,
            preview: true,
            selection: range,
          });
        } catch {
          // If document cannot be opened, still proceed to show the panel
        }
      }

      FeedbackPanel.show(context.extensionUri, targetFinding, targetFeedback, targetUri);
    }
  );
}
