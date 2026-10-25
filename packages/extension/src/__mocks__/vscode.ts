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

  dispose(): void {
    this.listeners = [];
  }
}

export class Position {
  constructor(
    readonly line: number,
    readonly character: number
  ) {}
}

export class Range {
  readonly start: Position;
  readonly end: Position;
  constructor(startLine: number, startChar: number, endLine: number, endChar: number) {
    this.start = new Position(startLine, startChar);
    this.end = new Position(endLine, endChar);
  }
}

export class Selection extends Range {
  readonly anchor: Position;
  readonly active: Position;
  constructor(anchor: Position, active: Position) {
    super(anchor.line, anchor.character, active.line, active.character);
    this.anchor = anchor;
    this.active = active;
  }
}

export enum TextEditorRevealType {
  Default = 0,
  InCenter = 1,
  InCenterIfOutsideViewport = 2,
  AtTop = 3,
}

export class ThemeColor {
  constructor(public id: string) {}
}

export class ThemeIcon {
  static readonly File = new ThemeIcon("file");
  constructor(
    public readonly id: string,
    public readonly color?: ThemeColor
  ) {}
}

import type * as vscodeActual from "vscode";

export class TreeItem {
  public description?: string | boolean;
  public tooltip?: string | vscodeActual.MarkdownString;
  public iconPath?: vscodeActual.TreeItem["iconPath"];
  public command?: vscodeActual.Command;
  public contextValue?: string;
  public resourceUri?: vscodeActual.Uri;

  constructor(
    public label: string,
    public collapsibleState?: number
  ) {}
}

export class CodeLens {
  constructor(
    public range: Range,
    public command?: { title: string; command: string; arguments?: unknown[] }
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
  file: (filePath: string) => {
    const normalized = filePath.replace(/\\/g, "/");
    const uriStr = normalized.startsWith("/") ? `file://${normalized}` : `file:///${normalized}`;
    return { fsPath: filePath, path: normalized, scheme: "file", toString: () => uriStr };
  },
  parse: (uriString: string) => {
    const p = uriString.replace(/^file:\/\//, "");
    return { fsPath: p, path: p, scheme: "file", toString: () => uriString };
  },
  joinPath: (base: { path: string }, ...segments: string[]) => {
    const joined = [base.path, ...segments].join("/").replace(/\/+/g, "/");
    return Uri.file(joined);
  },
};

export const mockEditorRevealRange = vi.fn();
export const mockEditor = { revealRange: mockEditorRevealRange };

export const mockTabGroups = {
  all: [] as Array<{
    tabs: Array<{
      input: { uri: ReturnType<typeof Uri.file> };
      isDirty: boolean;
      isPinned: boolean;
    }>;
  }>,
  close: vi.fn().mockResolvedValue(true),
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

export enum ProgressLocation {
  SourceControl = 1,
  Window = 10,
  Notification = 15,
}

export const window = {
  createOutputChannel: vi.fn(() => mockOutputChannel),
  showInformationMessage: vi.fn(),
  showInputBox: vi.fn(),
  showWarningMessage: vi.fn(),
  showErrorMessage: vi.fn(),
  setStatusBarMessage: vi.fn((_msg: string, _timeout?: number) => ({ dispose: vi.fn() })),
  registerTreeDataProvider: vi.fn((_viewId: string, _provider: unknown) => ({
    dispose: vi.fn(),
  })),
  registerFileDecorationProvider: vi.fn((_provider: unknown) => ({ dispose: vi.fn() })),
  createTextEditorDecorationType: vi.fn(() => mockDecorationType),
  createWebviewPanel: vi.fn(() => ({
    reveal: vi.fn(),
    dispose: vi.fn(),
    onDidDispose: vi.fn(),
    webview: {
      html: "",
      onDidReceiveMessage: vi.fn(),
      postMessage: vi.fn(),
      asWebviewUri: vi.fn((uri: unknown) => uri),
    },
  })),
  showTextDocument: vi.fn().mockResolvedValue(mockEditor),
  tabGroups: mockTabGroups,
  withProgress: vi.fn(
    async (
      _options: unknown,
      task: (progress: { report: (v: { message?: string }) => void }) => Promise<unknown>
    ) => task({ report: vi.fn() })
  ),
  activeTextEditor: undefined as unknown,
  visibleTextEditors: [] as unknown[],
  onDidChangeActiveTextEditor: vi.fn((_cb: (e: unknown) => unknown) => ({ dispose: vi.fn() })),
  onDidChangeVisibleTextEditors: vi.fn((_cb: (e: unknown) => unknown) => ({
    dispose: vi.fn(),
  })),
};

export const workspace = {
  workspaceFolders: undefined as { uri: { fsPath: string } }[] | undefined,
  onDidChangeTextDocument: vi.fn((_cb: (e: unknown) => unknown) => ({ dispose: vi.fn() })),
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
  registerCodeLensProvider: vi.fn((_selector: unknown, _provider: unknown) => ({
    dispose: vi.fn(),
  })),
};

/**
 * In-memory stand-in for `vscode.SecretStorage`, so the API-key flows can be
 * tested without the OS credential vault.
 */
export function createSecretStorageMock(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  const emitter = new EventEmitter<{ key: string }>();

  return {
    values,
    onDidChange: emitter.event,
    get: vi.fn(async (key: string) => values.get(key)),
    store: vi.fn(async (key: string, value: string) => {
      values.set(key, value);
      emitter.fire({ key });
    }),
    delete: vi.fn(async (key: string) => {
      values.delete(key);
      emitter.fire({ key });
    }),
  };
}
