import * as vscode from "vscode";
import { findingsStore } from "../store/findingsStore";

export function registerClearFindingsCommand(): vscode.Disposable {
  return vscode.commands.registerCommand("flycheck.clearFindings", () => {
    findingsStore.clearAll();
  });
}
