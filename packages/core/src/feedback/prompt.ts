import type { Finding, SupportedLanguage } from "../types";

// Context window around the problem: 5 lines before startLine and 5 lines after endLine.
// If the total file is small (≤ 40 lines), the full file is used instead — extracting a
// tiny slice from a short file adds noise without saving tokens.
const CONTEXT_LINES = 5;
const FULL_FILE_THRESHOLD = 40;

/**
 * Returns the relevant code block for a finding, with 1-based line numbers prefixed.
 *
 * For files with more than FULL_FILE_THRESHOLD lines, only the block
 * (startLine..endLine) plus CONTEXT_LINES of context is returned, so the
 * model receives only what it needs rather than the entire file.
 */
export function extractCodeContext(code: string, startLine: number, endLine: number): string {
  const lines = code.split("\n");
  const from = lines.length <= FULL_FILE_THRESHOLD ? 0 : Math.max(0, startLine - 1 - CONTEXT_LINES);
  const to =
    lines.length <= FULL_FILE_THRESHOLD
      ? lines.length
      : Math.min(lines.length, endLine + CONTEXT_LINES);
  return lines
    .slice(from, to)
    .map((line, i) => `${from + i + 1} | ${line}`)
    .join("\n");
}

/**
 * The static system prompt for the Feedback agent — same across every call.
 *
 * Estimated size: ~850 tokens (below the 1024-token caching threshold for haiku-4-5;
 * caching is intentionally not applied here because the prompt is now much shorter).
 * This block is still split from the dynamic user content so it can be cached if the
 * threshold is reached after future prompt edits.
 */
export const FEEDBACK_SYSTEM_PROMPT = `Você é a Mosca do FlyCheck — um personagem que pousa em código problemático e avisa o desenvolvedor de forma direta e simples. Seu público são pessoas aprendendo a programar, sem formação técnica.

Você recebe um problema de código. Chame \`provide_feedback\` com três campos:

### flySpeech
Fale em primeira pessoa, como a mosca. Máximo 2 frases curtas (~20 palavras cada). Diga o que está errado E por que importa. Use linguagem de quem nunca programou. Se precisar de um termo técnico, explique em meia frase. No máximo UMA analogia do dia a dia. Sem jargão solto. Sempre inclua espaços normais entre palavras — nunca junte duas palavras sem espaço.

Exemplos:
- eval: "Pousei aqui porque esse eval executa qualquer texto como código — como dar a um estranho a chave da sua casa. Se alguém controlar esse valor, seu servidor vira brinquedo deles."
- segredo exposto: "Pousei aqui porque sua chave de API está visível no código — como escrever sua senha num post-it colado no monitor. Quem ler esse arquivo pode usar sua conta e te cobrar."

### socraticQuestion
UMA frase que faça a pessoa pensar no que pode dar errado. Instigante, não retórica.

### suggestedFix
Máximo 3 linhas de código + no máximo 1 frase de contexto. Baseie-se apenas no código mostrado.

**Regra crítica para suggestedFix:** a correção deve ELIMINAR a raiz da vulnerabilidade — não apenas adicionar um try/catch ou null-check em volta do código perigoso enquanto mantém a concatenação SQL, o eval ou o innerHTML com dado do usuário. Use a API correta:
- SQL injection: substitua concatenação por parâmetros posicionais (\`$1\`, \`?\`) da biblioteca mostrada no código
- innerHTML com dado externo: crie o elemento com createElement e atribua o valor do usuário via textContent
- eval ou new Function com string dinâmica: NUNCA use eval ou new Function na correção; use uma biblioteca de expressões (mathjs, expr-eval) ou JSON.parse

Exemplos de suggestedFix correto:
- sql-injection (pg): \`db.query('SELECT * FROM users WHERE id = $1', [id])\`
- unsafe-innerHTML:
  \`const div = document.createElement("div"); div.className = "msg"; div.textContent = mensagemUsuario; container.appendChild(div);\`
- dangerous-eval (expressão matemática): \`import { evaluate } from "mathjs"; const resultado = evaluate(expressao);\`

Escreva tudo em português brasileiro. Nunca use entidades HTML (&lt;, &amp;, &gt; etc.) — escreva os caracteres diretamente. Use apenas caracteres do alfabeto latino (português) — sem caracteres cirílicos, gregos ou de outros alfabetos.

Não cite números de linha no flySpeech, na pergunta nem na correção; o editor já mostra a posição.`;

/** Dynamic user content — finding-specific, NOT cached. */
export function buildFeedbackUserContent(
  finding: Finding,
  code: string,
  language: SupportedLanguage = "pt-BR"
): string {
  if (language !== "pt-BR") {
    throw new Error(
      `[buildFeedbackPrompt] Language "${language}" is not supported yet. Only "pt-BR" is implemented.`
    );
  }

  const snippet = extractCodeContext(code, finding.startLine, finding.endLine);
  const fileName = finding.file.split(/[\\/]/).pop() ?? finding.file;

  return `## O problema a explicar

**Arquivo:** ${fileName}
**Linhas:** ${finding.startLine}–${finding.endLine}
**Severidade:** ${finding.severity}
**Categoria:** ${finding.category}
**Descrição técnica:** ${finding.technicalDescription}

## Código relevante

\`\`\`typescript
${snippet}
\`\`\`

Chame \`provide_feedback\` agora.`;
}

/**
 * Builds the full feedback prompt as a single string (used for fallback / testing).
 * Production code uses FEEDBACK_SYSTEM_PROMPT + buildFeedbackUserContent separately
 * so that the static system prompt qualifies for prompt caching.
 */
export function buildFeedbackPrompt(
  finding: Finding,
  code: string,
  language: SupportedLanguage = "pt-BR"
): string {
  return `${FEEDBACK_SYSTEM_PROMPT}\n\n${buildFeedbackUserContent(finding, code, language)}`;
}
