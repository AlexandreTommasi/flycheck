import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as vscode from "vscode";
import { commands, createSecretStorageMock, window } from "../__mocks__/vscode";
import {
  promptForApiKey,
  registerClearApiKeyCommand,
  registerConfigureApiKeyCommand,
} from "./configureApiKey";

const KEY = "sk-ant-api03-0123456789abcdef";
const SECRET_KEY = "flycheck.apiKey.anthropic";

function makeContext(initial: Record<string, string> = {}) {
  const secrets = createSecretStorageMock(initial);
  const context = { subscriptions: [], secrets } as unknown as vscode.ExtensionContext;
  return { context, secrets };
}

/** Runs the handler registered for a command name. */
async function runCommand(name: string): Promise<void> {
  const call = vi
    .mocked(commands.registerCommand)
    .mock.calls.find(([registered]) => registered === name);
  await (call![1] as () => Promise<void>)();
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("promptForApiKey", () => {
  it("stores the key the user typed and reports success", async () => {
    const { context, secrets } = makeContext();
    vi.mocked(window.showInputBox).mockResolvedValue(KEY);

    await expect(promptForApiKey(context.secrets)).resolves.toBe(KEY);

    expect(secrets.values.get(SECRET_KEY)).toBe(KEY);
    expect(window.showInformationMessage).toHaveBeenCalledWith(
      "FlyCheck: chave salva com sucesso."
    );
  });

  it("masks the typed characters and survives focus loss", async () => {
    const { context } = makeContext();
    vi.mocked(window.showInputBox).mockResolvedValue(KEY);

    await promptForApiKey(context.secrets);

    expect(window.showInputBox).toHaveBeenCalledWith(
      expect.objectContaining({ password: true, ignoreFocusOut: true })
    );
  });

  it("stores nothing when the user dismisses the prompt", async () => {
    const { context, secrets } = makeContext();
    vi.mocked(window.showInputBox).mockResolvedValue(undefined);

    await expect(promptForApiKey(context.secrets)).resolves.toBeUndefined();
    expect(secrets.store).not.toHaveBeenCalled();
  });

  it("trims a pasted key before storing", async () => {
    const { context, secrets } = makeContext();
    vi.mocked(window.showInputBox).mockResolvedValue(`  ${KEY}\n`);

    await promptForApiKey(context.secrets);

    expect(secrets.values.get(SECRET_KEY)).toBe(KEY);
  });

  it("still stores a key with an unexpected prefix, but warns about it", async () => {
    const { context, secrets } = makeContext();
    const googleKey = "AIzaSyAbCdEfGhIjKlMnOpQrStUv0123456789";
    vi.mocked(window.showInputBox).mockResolvedValue(googleKey);

    await promptForApiKey(context.secrets);

    // Accepted on purpose: a format change must never lock the user out.
    expect(secrets.values.get(SECRET_KEY)).toBe(googleKey);
    expect(window.showWarningMessage).toHaveBeenCalledWith(
      expect.stringContaining("não começa como uma chave")
    );
    expect(window.showInformationMessage).not.toHaveBeenCalled();
  });

  it("tells the user a key already exists when replacing one", async () => {
    const { context } = makeContext({ [SECRET_KEY]: KEY });
    vi.mocked(window.showInputBox).mockResolvedValue(KEY);

    await promptForApiKey(context.secrets);

    expect(window.showInputBox).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: expect.stringContaining("Já existe uma chave salva") })
    );
  });

  it("updates the hasApiKey context so the sidebar can react", async () => {
    const { context } = makeContext();
    vi.mocked(window.showInputBox).mockResolvedValue(KEY);

    await promptForApiKey(context.secrets);

    expect(commands.executeCommand).toHaveBeenCalledWith("setContext", "flycheck.hasApiKey", true);
  });
});

describe("registerConfigureApiKeyCommand", () => {
  it("registers flycheck.configureApiKey and stores through it", async () => {
    const { context, secrets } = makeContext();
    vi.mocked(window.showInputBox).mockResolvedValue(KEY);

    registerConfigureApiKeyCommand(context);
    await runCommand("flycheck.configureApiKey");

    expect(secrets.values.get(SECRET_KEY)).toBe(KEY);
  });
});

describe("registerClearApiKeyCommand", () => {
  it("says nothing is configured when there is no key", async () => {
    const { context, secrets } = makeContext();

    registerClearApiKeyCommand(context);
    await runCommand("flycheck.clearApiKey");

    expect(window.showInformationMessage).toHaveBeenCalledWith(
      "FlyCheck: nenhuma chave está configurada."
    );
    expect(secrets.delete).not.toHaveBeenCalled();
  });

  it("deletes the key after the user confirms", async () => {
    const { context, secrets } = makeContext({ [SECRET_KEY]: KEY });
    vi.mocked(window.showWarningMessage).mockResolvedValue("Remover" as never);

    registerClearApiKeyCommand(context);
    await runCommand("flycheck.clearApiKey");

    expect(secrets.values.has(SECRET_KEY)).toBe(false);
    expect(window.showInformationMessage).toHaveBeenCalledWith("FlyCheck: chave removida.");
  });

  it("keeps the key when the user cancels the confirmation", async () => {
    const { context, secrets } = makeContext({ [SECRET_KEY]: KEY });
    vi.mocked(window.showWarningMessage).mockResolvedValue(undefined as never);

    registerClearApiKeyCommand(context);
    await runCommand("flycheck.clearApiKey");

    expect(secrets.values.get(SECRET_KEY)).toBe(KEY);
    expect(secrets.delete).not.toHaveBeenCalled();
  });
});
