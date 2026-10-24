/**
 * Context carried by a provider error so the logging layer can write a useful
 * `errors.jsonl` line without having to re-derive which finding failed.
 */
export interface ProviderErrorContext {
  findingId: string;
  category: string;
  file: string;
}

/**
 * The model ran out of output tokens mid tool call, so the tool input came back
 * partial and unusable.
 *
 * `rawResponse` holds whatever the API did return before the cut — without it
 * there is no way to tell afterwards WHY a given feedback was dropped.
 */
export class TruncatedResponseError extends Error {
  readonly rawResponse: string;
  readonly stopReason: string;
  readonly context: ProviderErrorContext;

  constructor(context: ProviderErrorContext, stopReason: string, rawResponse: string) {
    super(
      `generateFeedback truncated by ${stopReason} for finding ` +
        `${context.findingId} (${context.category} at ${context.file})`
    );
    this.name = "TruncatedResponseError";
    this.context = context;
    this.stopReason = stopReason;
    this.rawResponse = rawResponse;
  }
}

/**
 * The call completed but the response was not the expected shape — typically
 * the model answered in prose instead of calling the tool it was given.
 */
export class MalformedResponseError extends Error {
  readonly rawResponse: string;
  readonly context: ProviderErrorContext;

  constructor(context: ProviderErrorContext, message: string, rawResponse: string) {
    super(message);
    this.name = "MalformedResponseError";
    this.context = context;
    this.rawResponse = rawResponse;
  }
}

/**
 * No API key was available for the provider — neither passed to the
 * constructor nor present in the environment.
 *
 * A dedicated class (instead of a generic Error) lets the caller offer the
 * "configure your key" flow without matching on the message text. The
 * extension relies on this to show its "Configurar agora" prompt.
 */
export class MissingApiKeyError extends Error {
  readonly provider: string;
  /** Environment variable checked as a fallback, named for the CLI user. */
  readonly envVar: string;

  constructor(provider: string, envVar: string) {
    super(
      `No API key configured for the "${provider}" provider. ` +
        `Set it through the extension command "FlyCheck: Configurar chave" ` +
        `or define ${envVar} in the environment.`
    );
    this.name = "MissingApiKeyError";
    this.provider = provider;
    this.envVar = envVar;
  }
}
