import { createEngine } from "@secretlint/node";
import { readFileSync } from "fs";
import { Finding, TriageCategory, generateFindingId } from "../types";
import { expandToBlock } from "../shared/expandToBlock";

type SecretlintMessage = {
  message: string;
  loc: { start: { line: number }; end: { line: number } };
};

type SecretlintOutput = {
  filePath: string;
  messages: SecretlintMessage[];
};

let enginePromise: ReturnType<typeof createEngine> | null = null;

export function getEngine() {
  if (!enginePromise) {
    enginePromise = createEngine({
      configFileJSON: {
        rules: [
          // The preset already includes openai and anthropic as sub-rules (do not duplicate)
          { id: "@secretlint/secretlint-rule-preset-recommend" },
          // Google/Gemini API key (AIzaSy + 33 chars): no official secretlint rule
          {
            id: "@secretlint/secretlint-rule-pattern",
            options: {
              patterns: [
                {
                  name: "Google API Key",
                  patterns: ["/AIzaSy[A-Za-z0-9_-]{33}/"],
                },
              ],
            },
          },
        ],
      },
      formatter: "json",
      color: false,
    });
  }
  return enginePromise;
}

const CATEGORY: TriageCategory = "exposed-secret";

export async function detectSecrets(filePath: string): Promise<Finding[]> {
  const content = readFileSync(filePath, "utf-8");
  const engine = await getEngine();

  let result: { ok: boolean; output: string };
  try {
    result = await engine.executeOnContent({ content, filePath });
  } catch {
    return [];
  }

  if (result.ok) return [];

  const parsed = JSON.parse(result.output) as SecretlintOutput[];
  const fileResult = parsed[0];
  if (!fileResult) return [];

  return fileResult.messages.map((msg): Finding => {
    const { startLine, endLine } = expandToBlock(content, msg.loc.start.line, msg.loc.end.line, {
      fileName: filePath,
    });
    return {
      id: generateFindingId(filePath, startLine, CATEGORY),
      file: filePath,
      startLine,
      endLine,
      severity: "critical",
      category: CATEGORY,
      origin: "triage",
      technicalDescription: msg.message,
    };
  });
}
