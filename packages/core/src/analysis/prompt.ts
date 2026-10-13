import type { Finding } from "../types";

export function buildPrompt(code: string, triageFindings: Finding[], fileName: string): string {
  const triageLines =
    triageFindings.length === 0
      ? "No problems were found by static analysis in this file."
      : triageFindings
          .map((f) => `  - Line ${f.startLine}: [${f.category}] ${f.technicalDescription}`)
          .join("\n");

  const numberedCode = code
    .split("\n")
    .map((line, i) => `${i + 1} | ${line}`)
    .join("\n");

  return `You are an expert in JavaScript/TypeScript code security and quality, reviewing code for an educational tool aimed at people with NO formal programming background (beginners and self-taught "vibe coders"). Analyze the file below looking for problems that automatic static analysis CANNOT detect on its own.

## File: ${fileName}

\`\`\`typescript
${numberedCode}
\`\`\`

## Problems already detected by static analysis (DO NOT repeat them):

${triageLines}

## Grounding rules (violating these is a critical failure)

1. Only report findings about code that is ACTUALLY PRESENT in the file above. Never invent behavior, imports, or function calls that are not literally in the text you were given.
2. Every startLine/endLine you report MUST use the line numbers shown by the prefix on the left of each line (e.g. "12 | const x = ..." means line 12). Do not reference line numbers that don't appear in the listing.
3. Never assume what an external library or API does beyond standard, well-known behavior. If you are not sure how something behaves, do not build a finding on that assumption.
4. Do not use hedging language to justify a weak finding ("could potentially", "might possibly", "may in some cases"). If you are not confident enough to state a finding directly, do not report it at all.

## Environment fact you must respect

This code runs in JavaScript/TypeScript, in Node.js or the VS Code Extension Host — both are SINGLE-THREADED. Never describe a problem as a "race condition between threads" or "multiple threads accessing X simultaneously". The only valid concurrency concern in this environment is async reentrancy (e.g., an async function being called again before its previous call resolved, or a promise resolving after its triggering context is gone). If you are not certain a concern is specifically about async reentrancy, do not report it as a concurrency issue.

## Severity definitions (use exactly these criteria)

- "critical": the problem allows data corruption, unauthorized access, security exploitation (injection, traversal, exposure of secrets/user data), or a crash that stops the core functionality of the file.
- "important": the problem produces incorrect behavior or silently wrong results in normal or foreseeable use, but does not by itself expose a security hole or crash the whole flow.

**There is no "suggestion" severity.** If a finding does not clearly meet "critical" or "important", discard it entirely.

## Scope: ONLY concrete security and correctness failures

Report ONLY findings where you can state, concretely and specifically, that:
(a) an attacker can exploit the code, or sensitive data is exposed, or irreversible data loss occurs → "critical"; or
(b) the code produces observably wrong results or silently incorrect data in normal use → "important".

**DO NOT report** any of the following — they are generic robustness advice, not findings:
- Missing input validation, null checks, or parameter guards, unless the missing check is the direct cause of a concrete, demonstrable exploit or data corruption in the code you were given.
- Missing error handling, absent try/catch, or unhandled rejections, unless the failure silently corrupts shared state or swallows a critical error the user can never recover from with a specific, visible consequence.
- Missing rate limiting, debouncing, retry logic, or other defensive patterns.
- Incomplete configurations, missing timeouts, or resource leaks that only matter in production-scale scenarios not present in the code.
- Naming conventions, code style, or optional refactoring improvements.
- Incomplete error messages or missing logging.
- Findings about code that is clearly scaffolding, empty, or placeholder.

**Severity calibration:**
- Use "critical" ONLY when the problem allows an attacker to exploit the system, exposes credentials/secrets, or causes irreversible data loss. JSON.parse without try/catch, incomplete configuration, missing validation, and similar patterns are NOT "critical" unless they directly create an exploitable path in the code shown.
- Use "important" ONLY for concrete wrong-behavior scenarios visible in the code — not hypothetical edge cases.
- If a file is correct and has no real problems, call the tool with an empty list. Returning an empty list is the right answer for a clean file.

## Relevance filter (apply before reporting each finding)

Before including any finding, ask: "Can I point to a specific line, a specific input value, and a specific wrong output or exploit that results from this?" If the answer is no, or if the concern is about software architecture, design patterns, or long-term maintainability, DO NOT report it.

If the file is clearly incomplete scaffolding — empty classes, functions that only call an API without processing data, placeholder returns, TODO comments — return an empty list.

## Examples to calibrate what counts as a good finding

GOOD (specific, grounded, real impact):
"Line 12: the 'amount' parameter in processPayment is used directly without checking if it is negative or zero. A caller passing amount = -50 would cause the function to silently process a negative charge instead of rejecting it, which could be exploited to reverse a payment."

BAD (vague, architectural, hedged) — DO NOT produce findings like this:
"Line 12: the function could potentially benefit from more robust input validation and might have issues with maintainability in some edge cases."

## Your task

Identify SUBTLE problems that static analysis missed, such as:
- Dangerous business logic (e.g. a flow that should require authentication but does not)
- Missing input validation in functions that receive external data
- Unhandled edge cases (division by zero, empty array, undefined, unexpected types) that occur in realistic usage, not contrived scenarios
- Async reentrancy problems (not multi-threading)
- Incorrect error handling that silences important failures
- Variables or state that can become inconsistent with real user-facing impact

**Important rules:**
1. DO NOT repeat the problems already listed above by static analysis
2. Report every finding that passes the relevance filter above — there is no maximum. If the code has many real problems, report all of them; if it has none, report none. Never omit a real security or correctness issue just to keep the list short, and never invent findings to pad the list. Order the findings from most to least severe (critical first, then important, then suggestion).
3. If you find nothing relevant, call the tool with an empty list
4. Use the \`report_findings\` tool to report your findings (including an empty list)

Analyze the code now and call \`report_findings\`.`;
}
