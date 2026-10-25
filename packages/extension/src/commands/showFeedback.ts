import * as vscode from "vscode";
import type { Finding, EducationalFeedback } from "@flycheck/core";
import { FeedbackPanel } from "../webview/feedbackPanel";
import { toEditorRange } from "../decorations/flyDecorator";
import { findingsStore } from "../store/findingsStore";

/** Finds the first open Tab whose document URI matches `uriString`. */
function findTabByUri(uriString: string): vscode.Tab | undefined {
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      const input = tab.input as unknown as { uri?: { toString(): string } };
      if (input?.uri?.toString() === uriString) {
        return tab;
      }
    }
  }
  return undefined;
}

/**
 * Registers the `flycheck.showFeedback` command.
 *
 * The finding's file is always opened in ViewColumn.One so the preview tab
 * reuse works reliably regardless of the user's enablePreview setting.
 * The educational feedback panel opens beside it (ViewColumn.Beside).
 *
 * Tab lifecycle: when the user clicks a finding in a DIFFERENT file, the tab
 * that FlyCheck opened for the previous finding is automatically closed —
 * unless it has unsaved changes or is pinned, or was already open before the
 * first FlyCheck click.
 */
export function registerShowFeedbackCommand(context: vscode.ExtensionContext): vscode.Disposable {
  // URI string of the last editor tab opened BY FlyCheck (not pre-existing).
  // undefined = nothing to track yet, or the last file was already open.
  let lastManagedTabUri: string | undefined;

  async function closeManagedTabIfSafe(): Promise<void> {
    if (!lastManagedTabUri) return;
    const tab = findTabByUri(lastManagedTabUri);
    if (tab && !tab.isDirty && !tab.isPinned) {
      await vscode.window.tabGroups.close(tab);
    }
    lastManagedTabUri = undefined;
  }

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
          const newUriString = targetUri.toString();
          const isDifferentFile =
            lastManagedTabUri !== undefined && lastManagedTabUri !== newUriString;

          // Close the previously FlyCheck-opened tab before switching files.
          if (isDifferentFile) {
            await closeManagedTabIfSafe();
          }

          // Check BEFORE showTextDocument so we know whether we opened it.
          const alreadyOpen = findTabByUri(newUriString) !== undefined;

          const doc = await vscode.workspace.openTextDocument(targetUri);
          const range = toEditorRange(
            targetFinding.startLine,
            targetFinding.endLine,
            doc.lineCount
          );
          // Fixed ViewColumn.One so the preview-tab reuse is reliable,
          // independent of workbench.editor.enablePreview.
          // Capture the editor to call revealRange explicitly: with preserveFocus:true
          // and focus in the WebView panel, the 'selection' option alone does not scroll
          // the editor to the finding's line.
          const editor = await vscode.window.showTextDocument(doc, {
            preserveFocus: true,
            preview: true,
            selection: range,
            viewColumn: vscode.ViewColumn.One,
          });
          editor.revealRange(range, vscode.TextEditorRevealType.InCenter);

          if (!alreadyOpen) {
            // FlyCheck just opened this file — track it for potential close later.
            lastManagedTabUri = newUriString;
          } else if (isDifferentFile) {
            // Moved to a file the user already had open; nothing to track.
            lastManagedTabUri = undefined;
          }
          // Same-file click: leave lastManagedTabUri unchanged.
        } catch {
          // If document cannot be opened, still proceed to show the panel.
        }
      }

      FeedbackPanel.show(context.extensionUri, targetFinding, targetFeedback, targetUri);
    }
  );
}
