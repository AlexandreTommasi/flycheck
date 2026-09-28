import { AnthropicProvider } from "./anthropic";
import { GoogleProvider } from "./google";
import { OpenAIProvider } from "./openai";
import type { AIProvider } from "./types";

export { AnthropicProvider } from "./anthropic";
export { GoogleProvider } from "./google";
export { OpenAIProvider } from "./openai";
export { MalformedResponseError, TruncatedResponseError } from "./errors";
export type { ProviderErrorContext } from "./errors";
export type { AIProvider, RawFeedback, RawFinding } from "./types";

export function getProvider(name: "anthropic" | "openai" | "google"): AIProvider {
  switch (name) {
    case "anthropic":
      return new AnthropicProvider();
    case "openai":
      return new OpenAIProvider();
    case "google":
      return new GoogleProvider();
  }
}
