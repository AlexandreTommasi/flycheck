import { vi } from "vitest";

export class EventEmitter<T = unknown> {
  private listeners: ((e: T) => unknown)[] = [];

  event = (listener: (e: T) => unknown) => {
    this.listeners.push(listener);
    return { dispose: () => {} };
  };

  fire(data: T): void {
    for (const listener of this.listeners) {
      listener(data);
    }
  }
}

export class TreeItem {
  constructor(
    public label: string,
    public collapsibleState?: number
  ) {}
}

export enum TreeItemCollapsibleState {
  None = 0,
  Collapsed = 1,
  Expanded = 2,
}

export enum OverviewRulerLane {
  Left = 1,
  Center = 2,
  Right = 4,
  Full = 7,
}

export enum ViewColumn {
  Active = -1,
  Beside = -2,
  One = 1,
  Two = 2,
  Three = 3,
}

export const Uri = {
  file: (filePath: string) => ({ fsPath: filePath, path: filePath, scheme: "file" }),
  parse: (uriString: string) => ({ fsPath: uriString, path: uriString, scheme: "file" }),
};

export const mockOutputChannel = {
  name: "FlyCheck",
  clear: vi.fn(),
  show: vi.fn(),
  appendLine: vi.fn(),
  append: vi.fn(),
  replace: vi.fn(),
  hide: vi.fn(),
  dispose: vi.fn(),
};

export const mockDiagnosticCollection = {
  name: "flycheck",
  set: vi.fn(),
  delete: vi.fn(),
  clear: vi.fn(),
  forEach: vi.fn(),
  get: vi.fn(),
  has: vi.fn(),
  dispose: vi.fn(),
};

export const mockDecorationType = {
  key: "mock-decoration",
  dispose: vi.fn(),
};

export enum ExtensionMode {
  Production = 1,
  Development = 2,
  Test = 3,
}

export const window = {
  createOutputChannel: vi.fn(() => mockOutputChannel),
  showInformationMessage: vi.fn(),
  showWarningMessage: vi.fn(),
  showErrorMessage: vi.fn(),
  registerTreeDataProvider: vi.fn((_viewId: string, _provider: unknown) => ({
    dispose: vi.fn(),
  })),
  createTextEditorDecorationType: vi.fn(() => mockDecorationType),
  createWebviewPanel: vi.fn(() => ({
    reveal: vi.fn(),
    dispose: vi.fn(),
    onDidDispose: vi.fn(),
    webview: { html: "", onDidReceiveMessage: vi.fn() },
  })),
  activeTextEditor: undefined as unknown,
};

export const workspace = {
  workspaceFolders: undefined as { uri: { fsPath: string } }[] | undefined,
};

export const commands = {
  registerCommand: vi.fn((id: string, callback: (...args: unknown[]) => unknown) => ({
    dispose: vi.fn(),
    id,
    callback,
  })),
  executeCommand: vi.fn(),
};

export const languages = {
  createDiagnosticCollection: vi.fn(() => mockDiagnosticCollection),
};
