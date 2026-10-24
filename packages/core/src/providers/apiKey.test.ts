import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Finding } from "../types";

/**
 * The Anthropic SDK is mocked so these tests never touch the network: what is
 * under test is which key reaches the client constructor, not the HTTP call.
 */
// vi.hoisted runs before the mock factory, which vi.mock hoists above the
// imports — a plain `const` here would still be in its TDZ when the factory runs.
const { constructorCalls } = vi.hoisted(() => ({
  constructorCalls: [] as Array<{ apiKey?: string }>,
}));

vi.mock("@anthropic-ai/sdk", () => {
  return {
    default: class MockAnthropic {
      messages = {
        create: vi.fn().mockResolvedValue({ content: [], stop_reason: "end_turn", usage: null }),
      };
      constructor(options: { apiKey?: string }) {
        constructorCalls.push(options);
      }
    },
  };
});

import { AnthropicProvider } from "./anthropic";
import { MissingApiKeyError } from "./errors";
import { getProvider, PROVIDER_ENV_VARS } from "./index";

const FINDING: Finding = {
  id: "abc123abc123",
  file: "/project/app.ts",
  startLine: 1,
  endLine: 2,
  severity: "important",
  category: "missing-validation",
  origin: "analysis",
  technicalDescription: "irrelevant for these tests",
};

/** Key the SDK client was last constructed with. */
function lastUsedKey(): string | undefined {
  return constructorCalls[constructorCalls.length - 1]?.apiKey;
}

let savedKey: string | undefined;

beforeEach(() => {
  constructorCalls.length = 0;
  savedKey = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
});

afterEach(() => {
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
});

describe("AnthropicProvider — resolução da chave", () => {
  it("throws MissingApiKeyError when no key is injected and none is in the environment", async () => {
    const provider = new AnthropicProvider();

    await expect(provider.analyzeCode("const x = 1;", [], "app.ts")).rejects.toThrow(
      MissingApiKeyError
    );
    await expect(provider.generateFeedback(FINDING, "const x = 1;", "pt-BR")).rejects.toThrow(
      MissingApiKeyError
    );
    // Never reached the SDK.
    expect(constructorCalls).toHaveLength(0);
  });

  it("names the provider and the env var, so the message is actionable", async () => {
    const provider = new AnthropicProvider();

    await expect(provider.analyzeCode("", [], "app.ts")).rejects.toMatchObject({
      name: "MissingApiKeyError",
      provider: "anthropic",
      envVar: "ANTHROPIC_API_KEY",
    });
  });

  it("uses the key injected via the constructor (extension / SecretStorage path)", async () => {
    const provider = new AnthropicProvider({ apiKey: "sk-ant-injected" });

    await provider.analyzeCode("", [], "app.ts");

    expect(lastUsedKey()).toBe("sk-ant-injected");
  });

  it("falls back to the environment variable when no key is injected (CLI path)", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-from-env";
    const provider = new AnthropicProvider();

    await provider.analyzeCode("", [], "app.ts");

    expect(lastUsedKey()).toBe("sk-ant-from-env");
  });

  it("prefers the injected key over the environment variable", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-from-env";
    const provider = new AnthropicProvider({ apiKey: "sk-ant-injected" });

    await provider.analyzeCode("", [], "app.ts");

    expect(lastUsedKey()).toBe("sk-ant-injected");
  });

  it("applies the same resolution in generateFeedback", async () => {
    const provider = new AnthropicProvider({ apiKey: "sk-ant-injected" });

    await provider.generateFeedback(FINDING, "const x = 1;", "pt-BR").catch(() => {
      // The mocked response has no tool_use block, so the call rejects after
      // the client was built — which is all this assertion needs.
    });

    expect(lastUsedKey()).toBe("sk-ant-injected");
  });

  it("resolves at call time, so a key set after construction is picked up", async () => {
    const provider = new AnthropicProvider();
    await expect(provider.analyzeCode("", [], "app.ts")).rejects.toBeInstanceOf(MissingApiKeyError);

    process.env.ANTHROPIC_API_KEY = "sk-ant-set-later";
    await provider.analyzeCode("", [], "app.ts");

    expect(lastUsedKey()).toBe("sk-ant-set-later");
  });
});

describe("getProvider", () => {
  it("forwards the key to the provider it builds", async () => {
    const provider = getProvider("anthropic", { apiKey: "sk-ant-via-factory" });

    await provider.analyzeCode("", [], "app.ts");

    expect(lastUsedKey()).toBe("sk-ant-via-factory");
  });

  it("works without options, keeping the existing call sites valid", () => {
    expect(() => getProvider("anthropic")).not.toThrow();
    expect(() => getProvider("openai")).not.toThrow();
    expect(() => getProvider("google")).not.toThrow();
  });
});

describe("PROVIDER_ENV_VARS", () => {
  it("maps every provider to its environment variable", () => {
    expect(PROVIDER_ENV_VARS).toEqual({
      anthropic: "ANTHROPIC_API_KEY",
      openai: "OPENAI_API_KEY",
      google: "GOOGLE_API_KEY",
    });
  });
});
