import * as vscode from "vscode";
import { findingsStore } from "../store/findingsStore";

/** Converts 1-based core line numbers to a 0-based VSCode Range, clamped to document bounds. */
export function toEditorRange(startLine: number, endLine: number, lineCount: number): vscode.Range {
  const clampedStart = Math.max(0, Math.min(startLine - 1, lineCount - 1));
  const clampedEnd = Math.max(clampedStart, Math.min(endLine - 1, lineCount - 1));
  return new vscode.Range(clampedStart, 0, clampedEnd, Number.MAX_SAFE_INTEGER);
}

/**
 * Applies visual indicators for each finding in every visible editor:
 *
 *  - Block highlight (3 types, one per severity): background + left border on the
 *    full startLine..endLine range.
 *  - Gutter icon (1 type, shared): fly SVG on the FIRST line only, one per finding.
 *    The hoverMessage (flySpeech or fallback) is attached here so it appears on hover.
 *
 * Keeping the gutter icon separate from the block decoration ensures exactly one fly
 * lands per block regardless of how many lines the block spans.
 *
 * Extension point: to animate the fly in a later sprint, replace `this.gutterIcon`
 * with a sequence of decoration types and cycle them on a timer.
 */
export class FlyDecorator {
  private blockCritical: vscode.TextEditorDecorationType;
  private blockImportant: vscode.TextEditorDecorationType;
  private blockSuggestion: vscode.TextEditorDecorationType;
  private gutterIcon: vscode.TextEditorDecorationType;
  private subscriptions: vscode.Disposable[] = [];

  constructor(extensionUri: vscode.Uri) {
    const icon = vscode.Uri.joinPath(extensionUri, "media", "fly.svg");

    const mkBlock = (bg: string, border: string, ruler: string) =>
      vscode.window.createTextEditorDecorationType({
        backgroundColor: new vscode.ThemeColor(bg),
        borderColor: new vscode.ThemeColor(border),
        borderStyle: "solid",
        borderWidth: "0 0 0 2px",
        overviewRulerColor: new vscode.ThemeColor(ruler),
        overviewRulerLane: vscode.OverviewRulerLane.Right,
        isWholeLine: true,
      });

    this.blockCritical = mkBlock(
      "flycheck.critical.background",
      "flycheck.critical.border",
      "flycheck.critical.overview"
    );
    this.blockImportant = mkBlock(
      "flycheck.important.background",
      "flycheck.important.border",
      "flycheck.important.overview"
    );
    this.blockSuggestion = mkBlock(
      "flycheck.suggestion.background",
      "flycheck.suggestion.border",
      "flycheck.suggestion.overview"
    );

    // One fly per block: icon only on the first line, hover shows the fly speech.
    this.gutterIcon = vscode.window.createTextEditorDecorationType({
      gutterIconPath: icon,
      gutterIconSize: "contain",
    });

    this.subscriptions.push(
      findingsStore.onDidChange(() => this.applyAll()),
      vscode.window.onDidChangeActiveTextEditor(() => this.applyAll()),
      vscode.window.onDidChangeVisibleTextEditors(() => this.applyAll())
    );
  }

  private applyAll(): void {
    for (const editor of vscode.window.visibleTextEditors as vscode.TextEditor[]) {
      this.applyToEditor(editor);
    }
  }

  private applyToEditor(editor: vscode.TextEditor): void {
    const entry = findingsStore.getForFile(editor.document.uri);
    const lineCount = editor.document.lineCount;
    const crit: vscode.DecorationOptions[] = [];
    const impo: vscode.DecorationOptions[] = [];
    const sugg: vscode.DecorationOptions[] = [];
    const gutter: vscode.DecorationOptions[] = [];

    for (const finding of entry?.findings ?? []) {
      const blockRange = toEditorRange(finding.startLine, finding.endLine, lineCount);
      // Gutter icon lands only on the first line of the block.
      const iconRange = toEditorRange(finding.startLine, finding.startLine, lineCount);

      const fb = entry?.feedbacks.get(finding.id);
      const speech = fb ? fb.flySpeech : `${finding.category} (${finding.severity})`;
      // Truncate for inline display; full text still visible in the after tooltip.
      const inline = speech.length > 72 ? speech.slice(0, 69) + "…" : speech;

      // Block: background color only — no hoverMessage, so the native language-server
      // hover is never mixed with the fly speech.
      if (finding.severity === "critical") crit.push({ range: blockRange });
      else if (finding.severity === "important") impo.push({ range: blockRange });
      else sugg.push({ range: blockRange });

      // Gutter icon on the first line + inline "speech bubble" text always visible
      // after the code. Styled like ghost text so it reads as annotation, not code.
      gutter.push({
        range: iconRange,
        renderOptions: {
          after: {
            contentText: `   ${inline}`,
            color: new vscode.ThemeColor("editorGhostText.foreground"),
            fontStyle: "italic",
          },
        },
      });
    }

    editor.setDecorations(this.blockCritical, crit);
    editor.setDecorations(this.blockImportant, impo);
    editor.setDecorations(this.blockSuggestion, sugg);
    editor.setDecorations(this.gutterIcon, gutter);
  }

  /** Clears all fly decorations from the given editor. */
  clearDecorations(editor: vscode.TextEditor): void {
    editor.setDecorations(this.blockCritical, []);
    editor.setDecorations(this.blockImportant, []);
    editor.setDecorations(this.blockSuggestion, []);
    editor.setDecorations(this.gutterIcon, []);
  }

  dispose(): void {
    for (const s of this.subscriptions) s.dispose();
    this.blockCritical.dispose();
    this.blockImportant.dispose();
    this.blockSuggestion.dispose();
    this.gutterIcon.dispose();
  }
}
