import * as vscode from "vscode";
import {
  ACTIVE_PROVIDER,
  PROVIDER_LABELS,
  deleteApiKey,
  getApiKey,
  looksLikeProviderKey,
  storeApiKey,
  validateApiKeyInput,
} from "../secrets/apiKeyStore";

/** Context key read by the viewsWelcome `when` clauses in package.json. */
export const HAS_API_KEY_CONTEXT = "flycheck.hasApiKey";

/** Keeps the context key in sync so the sidebar can offer the right button. */
export async function refreshHasApiKeyContext(secrets: vscode.SecretStorage): Promise<void> {
  const key = await getApiKey(secrets);
  await vscode.commands.executeCommand("setContext", HAS_API_KEY_CONTEXT, key !== undefined);
}

/**
 * Asks for the key and stores it. Returns the stored key, or undefined when
 * the user dismissed the prompt.
 *
 * Exported so the scan command can call it directly from its "no key
 * configured" flow instead of only pointing at the command palette.
 */
export async function promptForApiKey(secrets: vscode.SecretStorage): Promise<string | undefined> {
  const alreadyConfigured = (await getApiKey(secrets)) !== undefined;

  const input = await vscode.window.showInputBox({
    title: `FlyCheck — chave de API (${PROVIDER_LABELS[ACTIVE_PROVIDER]})`,
    prompt: alreadyConfigured
      ? "Já existe uma chave salva. Digite uma nova para substituí-la."
      : "Cole sua chave de API. Ela fica guardada no cofre do sistema, não no projeto.",
    placeHolder: "sk-ant-...",
    // Masks the typed characters so the key is not readable on screen or in a
    // screen share — relevant because the team demos this during the TCC.
    password: true,
    // Without this, clicking anywhere else discards a key that was already
    // pasted, which is easy to do when copying from a browser.
    ignoreFocusOut: true,
    validateInput: validateApiKeyInput,
  });

  if (input === undefined) {
    return undefined;
  }

  const key = input.trim();
  await storeApiKey(secrets, key);
  await refreshHasApiKeyContext(secrets);

  if (looksLikeProviderKey(key)) {
    void vscode.window.showInformationMessage("FlyCheck: chave salva com sucesso.");
  } else {
    // Accepted on purpose (see validateApiKeyInput) — only flagged, so a change
    // in key format never blocks the user.
    void vscode.window.showWarningMessage(
      `FlyCheck: chave salva, mas ela não começa como uma chave da ` +
        `${PROVIDER_LABELS[ACTIVE_PROVIDER]}. Se a análise falhar, confira se colou a chave certa.`
    );
  }

  return key;
}

export function registerConfigureApiKeyCommand(
  context: vscode.ExtensionContext
): vscode.Disposable {
  return vscode.commands.registerCommand("flycheck.configureApiKey", async () => {
    await promptForApiKey(context.secrets);
  });
}

export function registerClearApiKeyCommand(context: vscode.ExtensionContext): vscode.Disposable {
  return vscode.commands.registerCommand("flycheck.clearApiKey", async () => {
    if ((await getApiKey(context.secrets)) === undefined) {
      void vscode.window.showInformationMessage("FlyCheck: nenhuma chave está configurada.");
      return;
    }

    const confirm = await vscode.window.showWarningMessage(
      "Remover a chave de API salva do FlyCheck?",
      { modal: true },
      "Remover"
    );
    if (confirm !== "Remover") {
      return;
    }

    await deleteApiKey(context.secrets);
    await refreshHasApiKeyContext(context.secrets);
    void vscode.window.showInformationMessage("FlyCheck: chave removida.");
  });
}
