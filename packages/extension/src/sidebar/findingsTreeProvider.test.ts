import { describe, expect, it, vi } from "vitest";
import { TreeItem } from "../__mocks__/vscode";
import { FindingsTreeProvider } from "./findingsTreeProvider";

describe("FindingsTreeProvider", () => {
  it("getTreeItem retorna o elemento passado", () => {
    const provider = new FindingsTreeProvider();
    const item = new TreeItem("Teste");
    expect(provider.getTreeItem(item)).toBe(item);
  });

  it("getChildren retorna lista vazia no scaffold atual", () => {
    const provider = new FindingsTreeProvider();
    const children = provider.getChildren();
    expect(children).toEqual([]);
  });

  it("refresh dispara o evento onDidChangeTreeData", () => {
    const provider = new FindingsTreeProvider();
    const listener = vi.fn();
    provider.onDidChangeTreeData(listener);

    provider.refresh();
    expect(listener).toHaveBeenCalled();
  });
});
