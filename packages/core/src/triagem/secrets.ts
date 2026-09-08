import { createEngine } from "@secretlint/node";
import { readFileSync } from "fs";
import { Achado, CategoriaTriagem, gerarIdAchado } from "../types";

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
          // O preset já inclui openai e anthropic como sub-regras (não duplicar)
          { id: "@secretlint/secretlint-rule-preset-recommend" },
          // Google/Gemini API key (AIzaSy + 33 chars): sem regra oficial no secretlint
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

const CATEGORIA: CategoriaTriagem = "secret-exposto";

export async function detectarSegredos(filePath: string): Promise<Achado[]> {
  const content = readFileSync(filePath, "utf-8");
  const engine = await getEngine();

  let resultado: { ok: boolean; output: string };
  try {
    resultado = await engine.executeOnContent({ content, filePath });
  } catch {
    return [];
  }

  if (resultado.ok) return [];

  const parsed = JSON.parse(resultado.output) as SecretlintOutput[];
  const fileResult = parsed[0];
  if (!fileResult) return [];

  return fileResult.messages.map((msg): Achado => ({
    id: gerarIdAchado(filePath, msg.loc.start.line, CATEGORIA),
    arquivo: filePath,
    linhaInicio: msg.loc.start.line,
    linhaFim: msg.loc.end.line,
    severidade: "critico",
    categoria: CATEGORIA,
    origem: "triagem",
    descricaoTecnica: msg.message,
  }));
}
