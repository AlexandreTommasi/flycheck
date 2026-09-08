import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { detectarPadroesPerigosos } from "./padroesPerigosos";
import { detectarSegredos, getEngine } from "./secrets";
import { scanWorkspace } from "./index";

// Pre-aquece o engine do secretlint antes de qualquer teste do grupo de secrets,
// evitando timeout por cold start na primeira chamada.
beforeAll(async () => {
  await getEngine();
});

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "flycheck-triagem-"));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function escreverArquivo(nome: string, conteudo: string): string {
  const caminho = join(tempDir, nome);
  writeFileSync(caminho, conteudo, "utf-8");
  return caminho;
}

// ---------------------------------------------------------------------------
// eval-perigoso
// ---------------------------------------------------------------------------

describe("eval-perigoso", () => {
  it("detecta eval() com argumento dinâmico", () => {
    const arquivo = escreverArquivo("eval.ts", `const code = getUserInput(); eval(code);`);
    const achados = detectarPadroesPerigosos(arquivo);
    const encontrados = achados.filter((a) => a.categoria === "eval-perigoso");
    expect(encontrados.length).toBeGreaterThan(0);
    expect(encontrados[0]!.origem).toBe("triagem");
    expect(encontrados[0]!.id.length).toBeGreaterThan(0);
    expect(encontrados[0]!.severidade).toBe("critico");
  });

  it("não detecta eval() com string literal fixa", () => {
    const arquivo = escreverArquivo("eval_seguro.ts", `eval("1 + 1");`);
    const achados = detectarPadroesPerigosos(arquivo);
    expect(achados.filter((a) => a.categoria === "eval-perigoso")).toHaveLength(0);
  });

  it("detecta new Function() com argumento dinâmico", () => {
    const arquivo = escreverArquivo("newfn.ts", `const body = obterCodigo(); new Function(body);`);
    const achados = detectarPadroesPerigosos(arquivo);
    expect(achados.filter((a) => a.categoria === "eval-perigoso").length).toBeGreaterThan(0);
  });

  it("não detecta new Function() com todos os argumentos literais", () => {
    const arquivo = escreverArquivo("newfn_seguro.ts", `new Function("a", "b", "return a + b");`);
    const achados = detectarPadroesPerigosos(arquivo);
    expect(achados.filter((a) => a.categoria === "eval-perigoso")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// sql-injection
// ---------------------------------------------------------------------------

describe("sql-injection", () => {
  it("detecta concatenação de string em .query()", () => {
    const arquivo = escreverArquivo(
      "sql.ts",
      `db.query("SELECT * FROM users WHERE id = " + userId);`
    );
    const achados = detectarPadroesPerigosos(arquivo);
    const encontrados = achados.filter((a) => a.categoria === "sql-injection");
    expect(encontrados.length).toBeGreaterThan(0);
    expect(encontrados[0]!.origem).toBe("triagem");
    expect(encontrados[0]!.id.length).toBeGreaterThan(0);
    expect(encontrados[0]!.severidade).toBe("critico");
  });

  it("detecta template literal dinâmico em .execute()", () => {
    const arquivo = escreverArquivo(
      "sql_template.ts",
      "conn.execute(`SELECT * FROM orders WHERE id = ${orderId}`);"
    );
    const achados = detectarPadroesPerigosos(arquivo);
    expect(achados.filter((a) => a.categoria === "sql-injection").length).toBeGreaterThan(0);
  });

  it("não detecta .query() com string literal e parâmetros separados", () => {
    const arquivo = escreverArquivo(
      "sql_seguro.ts",
      `db.query("SELECT * FROM users WHERE id = $1", [userId]);`
    );
    const achados = detectarPadroesPerigosos(arquivo);
    expect(achados.filter((a) => a.categoria === "sql-injection")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// innerhtml-nao-sanitizado
// ---------------------------------------------------------------------------

describe("innerhtml-nao-sanitizado", () => {
  it("detecta atribuição a innerHTML com valor dinâmico", () => {
    const arquivo = escreverArquivo("xss.ts", `element.innerHTML = userInput;`);
    const achados = detectarPadroesPerigosos(arquivo);
    const encontrados = achados.filter((a) => a.categoria === "innerhtml-nao-sanitizado");
    expect(encontrados.length).toBeGreaterThan(0);
    expect(encontrados[0]!.origem).toBe("triagem");
    expect(encontrados[0]!.id.length).toBeGreaterThan(0);
    expect(encontrados[0]!.severidade).toBe("importante");
  });

  it("não detecta innerHTML com string literal fixa", () => {
    const arquivo = escreverArquivo(
      "xss_seguro.ts",
      `element.innerHTML = "<strong>Texto seguro</strong>";`
    );
    const achados = detectarPadroesPerigosos(arquivo);
    expect(achados.filter((a) => a.categoria === "innerhtml-nao-sanitizado")).toHaveLength(0);
  });

  it("detecta dangerouslySetInnerHTML em JSX", () => {
    const arquivo = escreverArquivo(
      "xss.tsx",
      `function Comp({ html }: { html: string }) {
        return <div dangerouslySetInnerHTML={{ __html: html }} />;
      }`
    );
    const achados = detectarPadroesPerigosos(arquivo);
    expect(
      achados.filter((a) => a.categoria === "innerhtml-nao-sanitizado").length
    ).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// tls-desabilitado
// ---------------------------------------------------------------------------

describe("tls-desabilitado", () => {
  it("detecta rejectUnauthorized: false", () => {
    const arquivo = escreverArquivo(
      "tls.ts",
      `const opts = { rejectUnauthorized: false }; https.request(opts);`
    );
    const achados = detectarPadroesPerigosos(arquivo);
    const encontrados = achados.filter((a) => a.categoria === "tls-desabilitado");
    expect(encontrados.length).toBeGreaterThan(0);
    expect(encontrados[0]!.origem).toBe("triagem");
    expect(encontrados[0]!.id.length).toBeGreaterThan(0);
    expect(encontrados[0]!.severidade).toBe("importante");
  });

  it("não detecta rejectUnauthorized: true", () => {
    const arquivo = escreverArquivo(
      "tls_seguro.ts",
      `https.request({ rejectUnauthorized: true });`
    );
    const achados = detectarPadroesPerigosos(arquivo);
    expect(achados.filter((a) => a.categoria === "tls-desabilitado")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// detectarSegredos
// ---------------------------------------------------------------------------

describe("detectarSegredos", () => {
  it("detecta token Slack exposto no código", async () => {
    const arquivo = escreverArquivo(
      "token.ts",
      `const SLACK_TOKEN = "xoxb-123456789012-123456789012-AbCdEfGhIjKlMnOpQrStUvWx";`
    );
    const achados = await detectarSegredos(arquivo);
    expect(achados.length).toBeGreaterThan(0);
    expect(achados[0]!.categoria).toBe("secret-exposto");
    expect(achados[0]!.origem).toBe("triagem");
    expect(achados[0]!.id.length).toBeGreaterThan(0);
    expect(achados[0]!.severidade).toBe("critico");
  });

  it("detecta chave OpenAI hardcoded (sk-<20chars>T3BlbkFJ<20chars>)", async () => {
    const arquivo = escreverArquivo(
      "openai-token.ts",
      `const OPENAI_API_KEY = "sk-abcdefghijklmnopqrstT3BlbkFJabcdefghijklmnopqrst";`
    );
    const achados = await detectarSegredos(arquivo);
    expect(achados.length).toBeGreaterThan(0);
    expect(achados[0]!.categoria).toBe("secret-exposto");
    expect(achados[0]!.origem).toBe("triagem");
    expect(achados[0]!.severidade).toBe("critico");
  });

  it("detecta chave Anthropic hardcoded (sk-ant-api03-<90+chars>AA)", async () => {
    const arquivo = escreverArquivo(
      "anthropic-token.ts",
      `const KEY = "sk-ant-api03-abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyzabAA";`
    );
    const achados = await detectarSegredos(arquivo);
    expect(achados.length).toBeGreaterThan(0);
    expect(achados[0]!.categoria).toBe("secret-exposto");
    expect(achados[0]!.origem).toBe("triagem");
    expect(achados[0]!.severidade).toBe("critico");
  });

  it("detecta chave Google/Gemini hardcoded (AIzaSy<33chars>)", async () => {
    const arquivo = escreverArquivo(
      "google-token.ts",
      `const GOOGLE_API_KEY = "AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz1234567";`
    );
    const achados = await detectarSegredos(arquivo);
    expect(achados.length).toBeGreaterThan(0);
    expect(achados[0]!.categoria).toBe("secret-exposto");
    expect(achados[0]!.origem).toBe("triagem");
    expect(achados[0]!.severidade).toBe("critico");
  });

  it("não detecta leitura de variável de ambiente via process.env", async () => {
    const arquivo = escreverArquivo(
      "env_seguro.ts",
      `const apiKey = process.env.API_KEY;
       const token = process.env.SLACK_TOKEN ?? "";`
    );
    const achados = await detectarSegredos(arquivo);
    expect(achados).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// scanWorkspace (integração)
// ---------------------------------------------------------------------------

describe("scanWorkspace", () => {
  it("ignora arquivos dentro de node_modules", async () => {
    const nmDir = join(tempDir, "node_modules", "somelib", "src");
    mkdirSync(nmDir, { recursive: true });
    writeFileSync(
      join(nmDir, "index.ts"),
      `eval(userInput); element.innerHTML = userInput;`,
      "utf-8"
    );
    // Nenhum arquivo JS/TS na raiz do tempDir
    const achados = await scanWorkspace(tempDir);
    expect(achados).toHaveLength(0);
  });

  it("detecta achados em arquivos do workspace e garante origem e id", async () => {
    escreverArquivo("vuln.ts", `eval(userCode); db.query("SELECT * FROM t WHERE id = " + id);`);
    const achados = await scanWorkspace(tempDir);
    expect(achados.length).toBeGreaterThan(0);
    expect(achados.every((a) => a.origem === "triagem")).toBe(true);
    expect(achados.every((a) => a.id.length > 0)).toBe(true);
  });

  it("retorna lista vazia para workspace sem problemas", async () => {
    escreverArquivo("limpo.ts", `const x: number = 42; export { x };`);
    const achados = await scanWorkspace(tempDir);
    expect(achados).toHaveLength(0);
  });
});
