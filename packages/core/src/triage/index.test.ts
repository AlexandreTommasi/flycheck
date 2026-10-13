import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { detectDangerousPatterns } from "./dangerousPatterns";
import { detectSecrets, getEngine } from "./secrets";
import { scanWorkspace } from "./index";

// Pre-warm the secretlint engine before any secrets test group,
// avoiding timeout from cold start on the first call.
beforeAll(async () => {
  await getEngine();
});

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "flycheck-triage-"));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function writeFile(name: string, content: string): string {
  const filePath = join(tempDir, name);
  writeFileSync(filePath, content, "utf-8");
  return filePath;
}

// ---------------------------------------------------------------------------
// dangerous-eval
// ---------------------------------------------------------------------------

describe("dangerous-eval", () => {
  it("detects eval() with dynamic argument", () => {
    const file = writeFile("eval.ts", `const code = getUserInput(); eval(code);`);
    const findings = detectDangerousPatterns(file);
    const found = findings.filter((f) => f.category === "dangerous-eval");
    expect(found.length).toBeGreaterThan(0);
    expect(found[0]!.origin).toBe("triage");
    expect(found[0]!.id.length).toBeGreaterThan(0);
    expect(found[0]!.severity).toBe("critical");
  });

  it("does not detect eval() with fixed string literal", () => {
    const file = writeFile("eval_safe.ts", `eval("1 + 1");`);
    const findings = detectDangerousPatterns(file);
    expect(findings.filter((f) => f.category === "dangerous-eval")).toHaveLength(0);
  });

  it("detects new Function() with dynamic argument", () => {
    const file = writeFile("newfn.ts", `const body = getCode(); new Function(body);`);
    const findings = detectDangerousPatterns(file);
    expect(findings.filter((f) => f.category === "dangerous-eval").length).toBeGreaterThan(0);
  });

  it("does not detect new Function() with all literal arguments", () => {
    const file = writeFile("newfn_safe.ts", `new Function("a", "b", "return a + b");`);
    const findings = detectDangerousPatterns(file);
    expect(findings.filter((f) => f.category === "dangerous-eval")).toHaveLength(0);
  });

  // Regression: switch-based arithmetic with new Error(template) must not be flagged.
  // If NewExpression were broadened beyond "Function", new Error() at line 25 of the
  // fixture would trigger; without ThrowStatement/SwitchStatement in expandToBlock
  // visitors the enclosing FunctionDeclaration (line 12) would be reported instead.
  it("does not flag switch-based arithmetic in dangerous-eval.negative.js fixture", () => {
    const fixture = resolve(__dirname, "../../test-scenarios/dangerous-eval.negative.js");
    const findings = detectDangerousPatterns(fixture);
    expect(findings.filter((f) => f.category === "dangerous-eval")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// sql-injection
// ---------------------------------------------------------------------------

describe("sql-injection", () => {
  it("detects string concatenation in .query()", () => {
    const file = writeFile("sql.ts", `db.query("SELECT * FROM users WHERE id = " + userId);`);
    const findings = detectDangerousPatterns(file);
    const found = findings.filter((f) => f.category === "sql-injection");
    expect(found.length).toBeGreaterThan(0);
    expect(found[0]!.origin).toBe("triage");
    expect(found[0]!.id.length).toBeGreaterThan(0);
    expect(found[0]!.severity).toBe("critical");
  });

  it("detects dynamic template literal in .execute()", () => {
    const file = writeFile(
      "sql_template.ts",
      "conn.execute(`SELECT * FROM orders WHERE id = ${orderId}`);"
    );
    const findings = detectDangerousPatterns(file);
    expect(findings.filter((f) => f.category === "sql-injection").length).toBeGreaterThan(0);
  });

  it("does not detect .query() with literal string and separate parameters", () => {
    const file = writeFile(
      "sql_safe.ts",
      `db.query("SELECT * FROM users WHERE id = $1", [userId]);`
    );
    const findings = detectDangerousPatterns(file);
    expect(findings.filter((f) => f.category === "sql-injection")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// unsafe-innerHTML
// ---------------------------------------------------------------------------

describe("unsafe-innerHTML", () => {
  it("detects assignment to innerHTML with dynamic value", () => {
    const file = writeFile("xss.ts", `element.innerHTML = userInput;`);
    const findings = detectDangerousPatterns(file);
    const found = findings.filter((f) => f.category === "unsafe-innerHTML");
    expect(found.length).toBeGreaterThan(0);
    expect(found[0]!.origin).toBe("triage");
    expect(found[0]!.id.length).toBeGreaterThan(0);
    expect(found[0]!.severity).toBe("important");
  });

  it("does not detect innerHTML with fixed string literal", () => {
    const file = writeFile("xss_safe.ts", `element.innerHTML = "<strong>Safe text</strong>";`);
    const findings = detectDangerousPatterns(file);
    expect(findings.filter((f) => f.category === "unsafe-innerHTML")).toHaveLength(0);
  });

  it("detects dangerouslySetInnerHTML in JSX", () => {
    const file = writeFile(
      "xss.tsx",
      `function Comp({ html }: { html: string }) {
        return <div dangerouslySetInnerHTML={{ __html: html }} />;
      }`
    );
    const findings = detectDangerousPatterns(file);
    expect(findings.filter((f) => f.category === "unsafe-innerHTML").length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// tls-disabled
// ---------------------------------------------------------------------------

describe("tls-disabled", () => {
  it("detects rejectUnauthorized: false", () => {
    const file = writeFile(
      "tls.ts",
      `const opts = { rejectUnauthorized: false }; https.request(opts);`
    );
    const findings = detectDangerousPatterns(file);
    const found = findings.filter((f) => f.category === "tls-disabled");
    expect(found.length).toBeGreaterThan(0);
    expect(found[0]!.origin).toBe("triage");
    expect(found[0]!.id.length).toBeGreaterThan(0);
    expect(found[0]!.severity).toBe("important");
  });

  it("does not detect rejectUnauthorized: true", () => {
    const file = writeFile("tls_safe.ts", `https.request({ rejectUnauthorized: true });`);
    const findings = detectDangerousPatterns(file);
    expect(findings.filter((f) => f.category === "tls-disabled")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// detectSecrets
// ---------------------------------------------------------------------------

describe("detectSecrets", () => {
  it("detects Slack token exposed in code", async () => {
    const file = writeFile(
      "token.ts",
      `const SLACK_TOKEN = "xoxb-123456789012-123456789012-AbCdEfGhIjKlMnOpQrStUvWx";`
    );
    const findings = await detectSecrets(file);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0]!.category).toBe("exposed-secret");
    expect(findings[0]!.origin).toBe("triage");
    expect(findings[0]!.id.length).toBeGreaterThan(0);
    expect(findings[0]!.severity).toBe("critical");
  });

  it("detects hardcoded OpenAI key (sk-<20chars>T3BlbkFJ<20chars>)", async () => {
    const file = writeFile(
      "openai-token.ts",
      `const OPENAI_API_KEY = "sk-abcdefghijklmnopqrstT3BlbkFJabcdefghijklmnopqrst";`
    );
    const findings = await detectSecrets(file);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0]!.category).toBe("exposed-secret");
    expect(findings[0]!.origin).toBe("triage");
    expect(findings[0]!.severity).toBe("critical");
  });

  it("detects hardcoded Anthropic key (sk-ant-api03-<90+chars>AA)", async () => {
    const file = writeFile(
      "anthropic-token.ts",
      `const KEY = "sk-ant-api03-abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyzabAA";`
    );
    const findings = await detectSecrets(file);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0]!.category).toBe("exposed-secret");
    expect(findings[0]!.origin).toBe("triage");
    expect(findings[0]!.severity).toBe("critical");
  });

  it("detects hardcoded Google/Gemini key (AIzaSy<33chars>)", async () => {
    const file = writeFile(
      "google-token.ts",
      `const GOOGLE_API_KEY = "AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz1234567";`
    );
    const findings = await detectSecrets(file);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0]!.category).toBe("exposed-secret");
    expect(findings[0]!.origin).toBe("triage");
    expect(findings[0]!.severity).toBe("critical");
  });

  it("does not detect environment variable read via process.env", async () => {
    const file = writeFile(
      "env_safe.ts",
      `const apiKey = process.env.API_KEY;
       const token = process.env.SLACK_TOKEN ?? "";`
    );
    const findings = await detectSecrets(file);
    expect(findings).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// scanWorkspace (integration)
// ---------------------------------------------------------------------------

describe("scanWorkspace", () => {
  it("ignores files inside node_modules", async () => {
    const nmDir = join(tempDir, "node_modules", "somelib", "src");
    mkdirSync(nmDir, { recursive: true });
    writeFileSync(
      join(nmDir, "index.ts"),
      `eval(userInput); element.innerHTML = userInput;`,
      "utf-8"
    );
    // No JS/TS files in the root of tempDir
    const findings = await scanWorkspace(tempDir);
    expect(findings).toHaveLength(0);
  });

  it("detects findings in workspace files and ensures origin and id", async () => {
    writeFile("vuln.ts", `eval(userCode); db.query("SELECT * FROM t WHERE id = " + id);`);
    const findings = await scanWorkspace(tempDir);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((f) => f.origin === "triage")).toBe(true);
    expect(findings.every((f) => f.id.length > 0)).toBe(true);
  });

  it("returns empty list for workspace with no problems", async () => {
    writeFile("clean.ts", `const x: number = 42; export { x };`);
    const findings = await scanWorkspace(tempDir);
    expect(findings).toHaveLength(0);
  });
});
