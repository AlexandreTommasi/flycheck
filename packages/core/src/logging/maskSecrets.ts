/**
 * Placeholder written in place of anything that looks like a credential.
 * Kept in Portuguese on purpose: it is log content read by the team, the same
 * as the warning messages already printed by the Feedback agent.
 */
export const SECRET_PLACEHOLDER = "[SEGREDO OCULTADO]";

/**
 * Patterns that mask the WHOLE match — each one is specific enough to a
 * credential format that a match is never legitimate source code.
 *
 * These mirror the formats the Triage agent already looks for (OpenAI,
 * Anthropic, Google/Gemini via secretlint in `triage/secrets.ts`), plus a few
 * common token shapes the LLM might quote back while explaining a finding.
 */
const FULL_MATCH_PATTERNS: RegExp[] = [
  // Anthropic: sk-ant-api03-xxxx (must come before the generic OpenAI "sk-" rule)
  /sk-ant-[A-Za-z0-9_-]{16,}/g,
  // OpenAI: sk-xxxx and sk-proj-xxxx
  /sk-[A-Za-z0-9_-]{16,}/g,
  // Google / Gemini: AIzaSy + 33 chars
  /AIzaSy[A-Za-z0-9_-]{33}/g,
  // Slack: xoxb-, xoxp-, xoxa-, xoxr-, xoxs-
  /xox[abprs]-[A-Za-z0-9-]{10,}/g,
  // GitHub: ghp_, gho_, ghu_, ghs_, ghr_
  /gh[pousr]_[A-Za-z0-9]{30,}/g,
  // AWS access key id
  /AKIA[0-9A-Z]{16}/g,
  // Private key blocks
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  // Any long, high-entropy blob: at least 40 chars mixing letters and digits.
  // The length floor keeps ordinary identifiers and prose out of range.
  /\b(?=[A-Za-z0-9_-]*[A-Za-z])(?=[A-Za-z0-9_-]*[0-9])[A-Za-z0-9_-]{40,}\b/g,
];

/**
 * Patterns that mask only the captured group (group 1) — the surrounding text
 * is kept so the log still shows WHERE the secret appeared.
 */
const CAPTURED_GROUP_PATTERNS: RegExp[] = [
  // Bearer / token authorization headers
  /\b(?:Bearer|Token)\s+([A-Za-z0-9._~+/=-]{12,})/gi,
  // key/token/secret/password assigned to a quoted value, in code or prose:
  //   apiKey: "abc123"   API_KEY='abc123'   "password": "abc123"
  /\b(?:api[_-]?key|apikey|secret|token|password|passwd|senha)\b\s*[:=]\s*["'`]([^"'`\n]{6,})["'`]/gi,
];

/**
 * Replaces anything that looks like a credential with {@link SECRET_PLACEHOLDER}.
 *
 * Applied to EVERY `rawResponse` before it reaches `errors.jsonl`, not only to
 * `exposed-secret` findings: the LLM can quote a key found elsewhere in the
 * file while explaining an unrelated problem, and a log line is written once
 * but read many times.
 *
 * Intentionally simple — the goal is to keep a literal credential off disk,
 * not to be a complete secret scanner (that is the Triage agent's job).
 */
export function maskSecrets(text: string): string {
  let masked = text;

  for (const pattern of FULL_MATCH_PATTERNS) {
    masked = masked.replace(pattern, SECRET_PLACEHOLDER);
  }

  for (const pattern of CAPTURED_GROUP_PATTERNS) {
    masked = masked.replace(pattern, (match, value: string) =>
      match.replace(value, SECRET_PLACEHOLDER)
    );
  }

  return masked;
}
