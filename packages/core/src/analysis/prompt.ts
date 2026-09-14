import type { Finding } from "../types";

export function buildPrompt(code: string, triageFindings: Finding[], fileName: string): string {
  const triageLines =
    triageFindings.length === 0
      ? "No problems were found by static analysis in this file."
      : triageFindings
          .map((f) => `  - Line ${f.startLine}: [${f.category}] ${f.technicalDescription}`)
          .join("\n");

  return `You are an expert in JavaScript/TypeScript code security and quality. Analyze the file below looking for problems that automatic static analysis CANNOT detect on its own.

## File: ${fileName}

\`\`\`typescript
${code}
\`\`\`

## Problems already detected by static analysis (DO NOT repeat them):

${triageLines}

## Your task

Identify SUBTLE problems that static analysis missed, such as:
- Dangerous business logic (e.g. flow that should require authentication but does not)
- Missing input validation in functions that receive external data
- Unhandled edge cases (division by zero, empty array, undefined, etc.)
- Race conditions or concurrency problems
- Incorrect error handling that silences important failures
- Variables or state that can become inconsistent

**Important rules:**
1. DO NOT repeat the problems already listed above by static analysis
2. Focus only on problems that impact security, reliability, or correctness
3. If you find nothing relevant, call the tool with an empty list
4. Use the \`report_findings\` tool to report your findings (including an empty list)

Analyze the code now and call \`report_findings\`.`;
}
