/**
 * Generates the identifier that links one pipeline run to every error it
 * produced: the same value goes in the `runs.jsonl` line and in every
 * `errors.jsonl` line written during that run.
 *
 * Deliberately dependency-free — uniqueness only has to hold across runs on a
 * single machine, so a timestamp plus a short random suffix is enough.
 */
export function createRunId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
