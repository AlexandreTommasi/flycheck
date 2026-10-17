import * as vscode from "vscode";
import type { Finding, EducationalFeedback } from "@flycheck/core";

/**
 * Escapes characters for safe inclusion in HTML.
 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/**
 * Webview panel that renders educational feedback for a finding.
 * Shows the fly mascot's speech, socratic thinking question, and suggested fix.
 */
export class FeedbackPanel {
  public static currentPanel: FeedbackPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private disposables: vscode.Disposable[] = [];

  private constructor(panel: vscode.WebviewPanel) {
    this.panel = panel;
    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);

    this.panel.webview.onDidReceiveMessage(
      async (message: { command: string; line?: number; file?: string }) => {
        if (message.command === "openFile" && message.file) {
          try {
            const uri = vscode.Uri.file(message.file);
            const doc = await vscode.workspace.openTextDocument(uri);
            const editor = await vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
            if (typeof message.line === "number" && message.line > 0) {
              const pos = new vscode.Position(message.line - 1, 0);
              editor.selection = new vscode.Selection(pos, pos);
              editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
            }
          } catch {
            // Ignore if file cannot be opened
          }
        }
      },
      null,
      this.disposables
    );
  }

  public static show(
    _extensionUri: vscode.Uri,
    finding: Finding,
    feedback?: EducationalFeedback,
    fileUri?: vscode.Uri
  ): void {
    const column = vscode.window.activeTextEditor
      ? vscode.ViewColumn.Beside
      : vscode.ViewColumn.One;

    if (FeedbackPanel.currentPanel) {
      FeedbackPanel.currentPanel.panel.reveal(column);
      FeedbackPanel.currentPanel.update(finding, feedback, fileUri);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      "flycheckFeedback",
      "FlyCheck: Feedback Educativo",
      column,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
      }
    );

    FeedbackPanel.currentPanel = new FeedbackPanel(panel);
    FeedbackPanel.currentPanel.update(finding, feedback, fileUri);
  }

  public update(finding: Finding, feedback?: EducationalFeedback, fileUri?: vscode.Uri): void {
    this.panel.title = `FlyCheck: ${finding.category}`;
    this.panel.webview.html = this.renderHtml(finding, feedback, fileUri);
  }

  public renderHtml(
    finding: Finding,
    feedback?: EducationalFeedback,
    fileUri?: vscode.Uri
  ): string {
    const isCritical = finding.severity === "critical";
    const severityLabel = isCritical ? "CRÍTICO" : "IMPORTANTE";
    const severityColor = isCritical
      ? "var(--vscode-errorForeground, #f87171)"
      : "var(--vscode-charts-orange, #fbbf24)";
    const severityBg = isCritical ? "rgba(239, 68, 68, 0.15)" : "rgba(245, 158, 11, 0.15)";
    const severityBorder = isCritical ? "rgba(239, 68, 68, 0.4)" : "rgba(245, 158, 11, 0.4)";

    const speechText = feedback?.flySpeech?.trim() || finding.technicalDescription;
    const socraticQuestion = feedback?.socraticQuestion?.trim();
    const suggestedFix = feedback?.suggestedFix?.trim();

    const filePath = fileUri ? fileUri.fsPath : finding.file;
    const fileName = filePath.split(/[/\\]/).pop() ?? filePath;
    const lineInfo =
      finding.startLine === finding.endLine
        ? `Linha ${finding.startLine}`
        : `Linhas ${finding.startLine}–${finding.endLine}`;

    return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>FlyCheck Feedback</title>
  <style>
    :root {
      --fly-bubble-bg: var(--vscode-editor-background);
      --fly-bubble-fg: var(--vscode-editor-foreground);
      --fly-border: var(--vscode-widget-border, rgba(127, 127, 127, 0.3));
    }
    body {
      font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
      font-size: var(--vscode-font-size, 13px);
      line-height: 1.5;
      color: var(--vscode-editor-foreground);
      background-color: var(--vscode-editor-background);
      padding: 18px 20px 32px;
      margin: 0;
    }
    .header-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      margin-bottom: 14px;
    }
    .badge {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.5px;
      padding: 2px 8px;
      border-radius: 4px;
      text-transform: uppercase;
    }
    .severity-badge {
      color: ${severityColor};
      background: ${severityBg};
      border: 1px solid ${severityBorder};
    }
    .category-badge {
      background: var(--vscode-badge-background, #383838);
      color: var(--vscode-badge-foreground, #ffffff);
      border-radius: 4px;
      font-family: var(--vscode-editor-font-family, monospace);
    }
    .file-location {
      font-size: 12px;
      color: var(--vscode-descriptionForeground, #999999);
      margin-bottom: 18px;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .file-location strong {
      color: var(--vscode-editor-foreground);
    }
    .mascot-card {
      display: flex;
      gap: 12px;
      align-items: flex-start;
      margin-bottom: 20px;
    }
    .mascot-avatar {
      font-size: 32px;
      line-height: 1;
      user-select: none;
      filter: drop-shadow(0 2px 4px rgba(0,0,0,0.2));
    }
    .speech-bubble {
      flex: 1;
      position: relative;
      background: var(--vscode-editorHoverWidget-background, rgba(255, 255, 255, 0.05));
      border: 1px solid var(--fly-border);
      border-radius: 8px;
      padding: 12px 16px;
      box-shadow: 0 4px 12px rgba(0,0,0,0.1);
    }
    .speech-bubble::before {
      content: "";
      position: absolute;
      top: 12px;
      left: -7px;
      width: 12px;
      height: 12px;
      background: inherit;
      border-left: 1px solid var(--fly-border);
      border-bottom: 1px solid var(--fly-border);
      transform: rotate(45deg);
    }
    .speech-title {
      font-size: 12px;
      font-weight: 600;
      color: var(--vscode-textLink-foreground, #38bdf8);
      margin-bottom: 4px;
    }
    .speech-content {
      font-size: 13.5px;
      line-height: 1.5;
    }
    .section-card {
      background: var(--vscode-sideBar-background, rgba(0, 0, 0, 0.08));
      border: 1px solid var(--fly-border);
      border-radius: 8px;
      padding: 14px 16px;
      margin-bottom: 16px;
    }
    .section-title {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      font-weight: 700;
      margin-bottom: 8px;
      color: var(--vscode-editor-foreground);
    }
    .section-content {
      font-size: 13px;
      color: var(--vscode-editor-foreground);
      line-height: 1.5;
    }
    .socratic-card {
      border-left: 4px solid var(--vscode-charts-blue, #38bdf8);
      background: rgba(56, 189, 248, 0.05);
    }
    .fix-card {
      border-left: 4px solid var(--vscode-charts-green, #4ade80);
      background: rgba(74, 222, 128, 0.05);
    }
    .fix-code {
      font-family: var(--vscode-editor-font-family, Consolas, Monaco, "Courier New", monospace);
      font-size: 12px;
      background: var(--vscode-textCodeBlock-background, rgba(0, 0, 0, 0.25));
      border: 1px solid var(--fly-border);
      padding: 10px 12px;
      border-radius: 6px;
      overflow-x: auto;
      white-space: pre-wrap;
      word-break: break-word;
      margin-top: 8px;
    }
    .btn-action {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 14px;
      font-size: 12px;
      font-weight: 600;
      color: var(--vscode-button-foreground, #ffffff);
      background-color: var(--vscode-button-background, #007acc);
      border: none;
      border-radius: 4px;
      cursor: pointer;
      margin-top: 6px;
      transition: background-color 0.15s ease;
    }
    .btn-action:hover {
      background-color: var(--vscode-button-hoverBackground, #0062a3);
    }
  </style>
</head>
<body>
  <div class="header-bar">
    <span class="badge severity-badge">${severityLabel}</span>
    <span class="badge category-badge">${escapeHtml(finding.category)}</span>
  </div>

  <div class="file-location">
    <span>📍 <strong>${escapeHtml(fileName)}</strong> (${lineInfo})</span>
  </div>

  <div class="mascot-card">
    <div class="mascot-avatar" aria-label="Mosca FlyCheck">🪰</div>
    <div class="speech-bubble">
      <div class="speech-title">Fala da Mosca:</div>
      <div class="speech-content">${escapeHtml(speechText)}</div>
    </div>
  </div>

  ${
    socraticQuestion
      ? `<div class="section-card socratic-card">
          <div class="section-title">
            <span>🤔</span>
            <span>Para Pensar:</span>
          </div>
          <div class="section-content">${escapeHtml(socraticQuestion)}</div>
        </div>`
      : ""
  }

  ${
    suggestedFix
      ? `<div class="section-card fix-card">
          <div class="section-title">
            <span>💡</span>
            <span>Sugestão Didática:</span>
          </div>
          <div class="section-content">
            <div>Veja como contornar ou corrigir este ponto de atenção:</div>
            <div class="fix-code">${escapeHtml(suggestedFix)}</div>
          </div>
        </div>`
      : ""
  }

  <div>
    <button class="btn-action" onclick="goToCode()">
      <span>Ir para o código</span>
      <span>→</span>
    </button>
  </div>

  <script>
    const vscode = acquireVsCodeApi();
    function goToCode() {
      vscode.postMessage({
        command: 'openFile',
        file: ${JSON.stringify(filePath)},
        line: ${finding.startLine}
      });
    }
  </script>
</body>
</html>`;
  }

  public dispose(): void {
    FeedbackPanel.currentPanel = undefined;
    this.panel.dispose();
    while (this.disposables.length) {
      const d = this.disposables.pop();
      if (d) {
        d.dispose();
      }
    }
  }
}
