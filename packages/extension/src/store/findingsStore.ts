import * as vscode from "vscode";
import * as path from "path";
import { Finding, EducationalFeedback } from "@flycheck/core";

export interface FileEntry {
  findings: Finding[];
  feedbacks: Map<string, EducationalFeedback>;
}

/** Resolves a finding file path (relative or absolute) to an absolute vscode.Uri.
 *  Normalizes Windows backslashes so the URI string never contains `\`. */
export function resolveToUri(filePath: string, workspaceRoot: string): vscode.Uri {
  const abs = path.isAbsolute(filePath) ? filePath : path.join(workspaceRoot, filePath);
  return vscode.Uri.file(abs);
}

class FindingsStore {
  private entries = new Map<string, FileEntry>();
  private emitter = new vscode.EventEmitter<vscode.Uri[]>();

  /** Fires with the list of URIs whose data changed. */
  readonly onDidChange = this.emitter.event;

  /** Replaces all stored results. Fires onDidChange with all affected URIs. */
  setResults(findings: Finding[], feedbacks: EducationalFeedback[], workspaceRoot: string): void {
    this.entries.clear();
    const feedbackMap = new Map(feedbacks.map((fb) => [fb.findingId, fb]));

    for (const finding of findings) {
      const uri = resolveToUri(finding.file, workspaceRoot);
      const key = uri.toString();
      if (!this.entries.has(key)) {
        this.entries.set(key, { findings: [], feedbacks: new Map() });
      }
      const entry = this.entries.get(key)!;
      entry.findings.push(finding);
      const fb = feedbackMap.get(finding.id);
      if (fb) entry.feedbacks.set(finding.id, fb);
    }

    this.emitter.fire(this.getAllFiles());
  }

  /** Returns findings and feedbacks for a specific file URI, or undefined. */
  getForFile(uri: vscode.Uri): FileEntry | undefined {
    return this.entries.get(uri.toString());
  }

  /** Returns all file URIs that currently have findings. */
  getAllFiles(): vscode.Uri[] {
    return [...this.entries.keys()].map((k) => vscode.Uri.parse(k));
  }

  /** Removes all findings for one file and fires onDidChange for that URI. */
  clearFile(uri: vscode.Uri): void {
    if (this.entries.delete(uri.toString())) {
      this.emitter.fire([uri]);
    }
  }

  /** Removes all findings and fires onDidChange for all previously affected URIs. */
  clearAll(): void {
    const uris = this.getAllFiles();
    this.entries.clear();
    if (uris.length > 0) this.emitter.fire(uris);
  }
}

export const findingsStore = new FindingsStore();
