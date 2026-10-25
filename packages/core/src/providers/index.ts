import { AnthropicProvider } from "./anthropic";
import { GoogleProvider } from "./google";
import { OpenAIProvider } from "./openai";
import type { AIProvider, ProviderName, ProviderOptions } from "./types";

export { AnthropicProvider } from "./anthropic";
export { GoogleProvider } from "./google";
export { OpenAIProvider } from "./openai";
export { MalformedResponseError, MissingApiKeyError, TruncatedResponseError } from "./errors";
export type { ProviderErrorContext } from "./errors";
export type { AIProvider, ProviderName, ProviderOptions, RawFeedback, RawFinding } from "./types";

/** Environment variable each provider falls back to when no key is passed in. */
export const PROVIDER_ENV_VARS: Record<ProviderName, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GOOGLE_API_KEY",
};

export function getProvider(name: ProviderName, options: ProviderOptions = {}): AIProvider {
  switch (name) {
    case "anthropic":
      return new AnthropicProvider(options);
    case "openai":
      return new OpenAIProvider(options);
    case "google":
      return new GoogleProvider(options);
  }
}
