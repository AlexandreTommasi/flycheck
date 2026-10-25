import type * as vscode from "vscode";
import { PROVIDER_ENV_VARS, type ProviderName } from "@flycheck/core";

/**
 * Provider used by the extension today.
 *
 * BYOK is specified for three providers, but OpenAI and Google are still
 * placeholders that throw. Offering them in a picker would only lead the user
 * to a TODO error, so the active provider stays fixed until an adapter exists.
 * Keys are namespaced per provider so adding the picker later needs no
 * migration of already-stored secrets.
 */
export const ACTIVE_PROVIDER: ProviderName = "anthropic";

/** Human-facing provider labels, for messages and (later) the picker. */
export const PROVIDER_LABELS: Record<ProviderName, string> = {
  anthropic: "Anthropic (Claude)",
  openai: "OpenAI (ChatGPT)",
  google: "Google (Gemini)",
};

/** SecretStorage key for a provider's API key. */
export function secretKeyFor(provider: ProviderName): string {
  return `flycheck.apiKey.${provider}`;
}

/** Environment variable the CLI falls back to, for the "no key" message. */
export function envVarFor(provider: ProviderName): string {
  return PROVIDER_ENV_VARS[provider];
}

/**
 * Reads the stored key. Returns undefined when nothing was configured.
 *
 * Note this reads ONLY the SecretStorage — it deliberately does not look at
 * `process.env`. The env fallback lives in `core`, so the extension can tell
 * "the user configured a key here" apart from "something is in the
 * environment", which is what the "Configurar agora" prompt depends on.
 */
export async function getApiKey(
  secrets: vscode.SecretStorage,
  provider: ProviderName = ACTIVE_PROVIDER
): Promise<string | undefined> {
  const stored = await secrets.get(secretKeyFor(provider));
  const trimmed = stored?.trim();
  return trimmed ? trimmed : undefined;
}

export async function storeApiKey(
  secrets: vscode.SecretStorage,
  key: string,
  provider: ProviderName = ACTIVE_PROVIDER
): Promise<void> {
  await secrets.store(secretKeyFor(provider), key.trim());
}

export async function deleteApiKey(
  secrets: vscode.SecretStorage,
  provider: ProviderName = ACTIVE_PROVIDER
): Promise<void> {
  await secrets.delete(secretKeyFor(provider));
}

/**
 * Rejects input that cannot possibly be a key. Returns an error message to
 * show inline in the input box, or undefined when the value is acceptable.
 *
 * Only shape errors that are certainly wrong block the user here. A key whose
 * prefix does not match the provider is still accepted (see
 * {@link looksLikeProviderKey}) so a future change in key format cannot lock
 * anyone out of the extension.
 */
export function validateApiKeyInput(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed === "") {
    return "A chave não pode ficar vazia.";
  }
  if (/\s/.test(trimmed)) {
    return "A chave não pode conter espaços — verifique se colou o valor completo.";
  }
  if (trimmed.length < 20) {
    return "A chave parece curta demais — verifique se colou o valor completo.";
  }
  return undefined;
}

/** Prefix each provider's keys are known to use, for a soft typo warning. */
const KEY_PREFIXES: Record<ProviderName, string> = {
  anthropic: "sk-ant-",
  openai: "sk-",
  google: "AIza",
};

/** False means "accepted, but probably pasted from the wrong place". */
export function looksLikeProviderKey(
  key: string,
  provider: ProviderName = ACTIVE_PROVIDER
): boolean {
  return key.trim().startsWith(KEY_PREFIXES[provider]);
}
