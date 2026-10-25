import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Finding, EducationalFeedback } from "@flycheck/core";
import * as vscode from "vscode";
import { FindingsTreeProvider, FileTreeItem, FindingTreeItem } from "./findingsTreeProvider";
import { findingsStore } from "../store/findingsStore";

const makeFinding = (overrides: Partial<Finding> = {}): Finding => ({
  id: "f-1",
  file: "src/app.ts",
  startLine: 10,
  endLine: 12,
  severity: "critical",
  category: "exposed-secret",
  origin: "triage",
  technicalDescription: "API key hardcoded",
  ...overrides,
});

const makeFeedback = (overrides: Partial<EducationalFeedback> = {}): EducationalFeedback => ({
  findingId: "f-1",
  flySpeech: "Pousei aqui porque encontrei uma chave exposta.",
  socraticQuestion: "O que acontece se esse segredo for enviado ao GitHub?",
  suggestedFix: "Use variáveis de ambiente.",
  ...overrides,
});

describe("FindingsTreeProvider", () => {
  beforeEach(() => {
    findingsStore.clearAll();
  });

  it("getTreeItem retorna o elemento passado", () => {
    const provider = new FindingsTreeProvider();
    const item = new vscode.TreeItem("Teste");
    expect(provider.getTreeItem(item)).toBe(item);
  });

  it("getChildren retorna lista vazia quando o store não possui achados", () => {
    const provider = new FindingsTreeProvider();
    const children = provider.getChildren();
    expect(children).toEqual([]);
  });

  it("getChildren na raiz retorna nós de arquivo com contagem de achados", () => {
    const findings: Finding[] = [
      makeFinding({ id: "f-1", file: "src/auth.ts" }),
      makeFinding({ id: "f-2", file: "src/auth.ts", startLine: 20, endLine: 22 }),
      makeFinding({ id: "f-3", file: "src/server.ts" }),
    ];
    findingsStore.setResults(findings, [], "/workspace");

    const provider = new FindingsTreeProvider();
    const roots = provider.getChildren() as FileTreeItem[];

    expect(roots).toHaveLength(2);
    expect(roots[0]!.uri.fsPath).toContain("auth.ts");
    expect(roots[0]!.description).toBe("(2 pontos de atenção)");
    expect(roots[1]!.uri.fsPath).toContain("server.ts");
    expect(roots[1]!.description).toBe("(1 ponto de atenção)");
  });

  it("getChildren de um FileTreeItem retorna os achados correspondentes", () => {
    const finding1 = makeFinding({
      id: "f-1",
      file: "src/auth.ts",
      severity: "critical",
      startLine: 5,
      endLine: 5,
    });
    const finding2 = makeFinding({
      id: "f-2",
      file: "src/auth.ts",
      severity: "important",
      startLine: 15,
      endLine: 18,
      category: "sql-injection",
    });
    const feedback1 = makeFeedback({ findingId: "f-1" });

    findingsStore.setResults([finding1, finding2], [feedback1], "/workspace");

    const provider = new FindingsTreeProvider();
    const roots = provider.getChildren() as FileTreeItem[];
    expect(roots).toHaveLength(1);

    const children = provider.getChildren(roots[0]) as FindingTreeItem[];
    expect(children).toHaveLength(2);

    // Primeiro achado (crítico)
    expect(children[0]!.label).toBe("Linha 5: Chave ou senha exposta no código");
    expect(children[0]!.description).toBe("crítico");
    expect(children[0]!.tooltip).toBe("Pousei aqui porque encontrei uma chave exposta.");
    expect(children[0]!.command).toEqual({
      command: "flycheck.showFeedback",
      title: "Ver feedback educativo",
      arguments: [finding1, feedback1, roots[0]!.uri],
    });

    // Segundo achado (importante, sem feedback direto - usa technicalDescription no tooltip)
    expect(children[1]!.label).toBe("Linhas 15–18: Consulta ao banco montada com texto do usuário");
    expect(children[1]!.description).toBe("importante");
    expect(children[1]!.tooltip).toBe(finding2.technicalDescription);
  });

  it("getChildren de um FindingTreeItem retorna array vazio", () => {
    const finding = makeFinding({ file: "src/auth.ts" });
    findingsStore.setResults([finding], [], "/workspace");

    const provider = new FindingsTreeProvider();
    const roots = provider.getChildren() as FileTreeItem[];
    const children = provider.getChildren(roots[0]) as FindingTreeItem[];

    const leafChildren = provider.getChildren(children[0]);
    expect(leafChildren).toEqual([]);
  });

  it("dispara onDidChangeTreeData reativamente quando o store muda", () => {
    const provider = new FindingsTreeProvider();
    const listener = vi.fn();
    provider.onDidChangeTreeData(listener);

    findingsStore.setResults([makeFinding()], [], "/workspace");
    expect(listener).toHaveBeenCalled();

    findingsStore.clearAll();
    expect(listener).toHaveBeenCalledTimes(2);

    provider.dispose();
  });
});
