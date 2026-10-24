import { describe, expect, it } from "vitest";
import { createSecretStorageMock } from "../__mocks__/vscode";
import type * as vscode from "vscode";
import {
  ACTIVE_PROVIDER,
  deleteApiKey,
  envVarFor,
  getApiKey,
  looksLikeProviderKey,
  secretKeyFor,
  storeApiKey,
  validateApiKeyInput,
} from "./apiKeyStore";

function makeSecrets(initial: Record<string, string> = {}) {
  return createSecretStorageMock(initial) as unknown as vscode.SecretStorage;
}

const VALID_KEY = "sk-ant-api03-0123456789abcdef";

describe("secretKeyFor", () => {
  it("namespaces the key per provider", () => {
    expect(secretKeyFor("anthropic")).toBe("flycheck.apiKey.anthropic");
    expect(secretKeyFor("openai")).toBe("flycheck.apiKey.openai");
  });
});

describe("envVarFor", () => {
  it("names the environment variable the CLI falls back to", () => {
    expect(envVarFor("anthropic")).toBe("ANTHROPIC_API_KEY");
  });
});

describe("getApiKey / storeApiKey / deleteApiKey", () => {
  it("returns undefined when nothing was stored", async () => {
    await expect(getApiKey(makeSecrets())).resolves.toBeUndefined();
  });

  it("round-trips a stored key", async () => {
    const secrets = makeSecrets();
    await storeApiKey(secrets, VALID_KEY);
    await expect(getApiKey(secrets)).resolves.toBe(VALID_KEY);
  });

  it("trims surrounding whitespace on write, so a pasted key with a newline works", async () => {
    const secrets = makeSecrets();
    await storeApiKey(secrets, `  ${VALID_KEY}\n`);
    await expect(getApiKey(secrets)).resolves.toBe(VALID_KEY);
  });

  it("treats a blank stored value as no key", async () => {
    const secrets = makeSecrets({ [secretKeyFor(ACTIVE_PROVIDER)]: "   " });
    await expect(getApiKey(secrets)).resolves.toBeUndefined();
  });

  it("deletes the stored key", async () => {
    const secrets = makeSecrets({ [secretKeyFor(ACTIVE_PROVIDER)]: VALID_KEY });
    await deleteApiKey(secrets);
    await expect(getApiKey(secrets)).resolves.toBeUndefined();
  });

  it("keeps providers isolated from each other", async () => {
    const secrets = makeSecrets();
    await storeApiKey(secrets, VALID_KEY, "anthropic");
    await expect(getApiKey(secrets, "openai")).resolves.toBeUndefined();
  });

  it("never reads the environment — only the SecretStorage", async () => {
    const previous = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = "sk-ant-from-the-environment-0123";
    try {
      // The env fallback belongs to core; the extension must be able to tell
      // "the user configured a key here" apart from "something is in the env".
      await expect(getApiKey(makeSecrets())).resolves.toBeUndefined();
    } finally {
      if (previous === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = previous;
    }
  });
});

describe("validateApiKeyInput", () => {
  it("accepts a plausible key", () => {
    expect(validateApiKeyInput(VALID_KEY)).toBeUndefined();
  });

  it("rejects empty or blank input", () => {
    expect(validateApiKeyInput("")).toMatch(/vazia/);
    expect(validateApiKeyInput("   ")).toMatch(/vazia/);
  });

  it("rejects a value containing spaces", () => {
    expect(validateApiKeyInput("sk-ant-api03 0123456789abcdef")).toMatch(/espaços/);
  });

  it("rejects a value that is too short to be a key", () => {
    expect(validateApiKeyInput("sk-ant-123")).toMatch(/curta/);
  });

  it("accepts a key from another provider — shape errors only, never lock-out", () => {
    expect(validateApiKeyInput("AIzaSyAbCdEfGhIjKlMnOpQrStUv0123456789")).toBeUndefined();
  });
});

describe("looksLikeProviderKey", () => {
  it("recognises the provider prefix", () => {
    expect(looksLikeProviderKey(VALID_KEY, "anthropic")).toBe(true);
    expect(looksLikeProviderKey("AIzaSy0123456789abcdefghij", "google")).toBe(true);
  });

  it("flags a key pasted from the wrong provider", () => {
    expect(looksLikeProviderKey("AIzaSy0123456789abcdefghij", "anthropic")).toBe(false);
  });

  it("ignores surrounding whitespace", () => {
    expect(looksLikeProviderKey(`  ${VALID_KEY}  `, "anthropic")).toBe(true);
  });
});
