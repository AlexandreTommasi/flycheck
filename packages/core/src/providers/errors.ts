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
