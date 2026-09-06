import { parse } from "@babel/parser";
import _traverse from "@babel/traverse";
import * as t from "@babel/types";
import { readFileSync } from "fs";
import path from "path";
import { Achado, CategoriaTriagem, gerarIdAchado } from "../types";

// @babel/traverse interop: in CJS context .default is the function; in ESM context _traverse already is the function
const traverse: typeof _traverse =
  (_traverse as unknown as { default: typeof _traverse }).default ?? _traverse;

const METODOS_SQL = new Set(["query", "execute", "run"]);

function inferirPlugins(ext: string): Parameters<typeof parse>[1] {
  const plugins: Parameters<typeof parse>[1] = { sourceType: "unambiguous", errorRecovery: true };
  if (ext === ".ts") plugins.plugins = ["typescript"];
  else if (ext === ".tsx") plugins.plugins = ["typescript", "jsx"];
  else if (ext === ".jsx") plugins.plugins = ["jsx"];
  return plugins;
}

function criarAchado(
  filePath: string,
  categoria: CategoriaTriagem,
  severidade: Achado["severidade"],
  descricaoTecnica: string,
  linhaInicio: number,
  linhaFim: number
): Achado {
  return {
    id: gerarIdAchado(filePath, linhaInicio, categoria),
    arquivo: filePath,
    linhaInicio,
    linhaFim,
    severidade,
    categoria,
    origem: "triagem",
    descricaoTecnica,
  };
}

export function detectarPadroesPerigosos(filePath: string): Achado[] {
  const content = readFileSync(filePath, "utf-8");
  const ext = path.extname(filePath).toLowerCase();

  let ast: ReturnType<typeof parse>;
  try {
    ast = parse(content, inferirPlugins(ext));
  } catch {
    return [];
  }

  const achados: Achado[] = [];

  traverse(ast, {
    CallExpression(nodePath) {
      const { node } = nodePath;

      // eval(expr) com argumento não-literal
      if (t.isIdentifier(node.callee, { name: "eval" })) {
        const arg = node.arguments[0];
        if (arg && !t.isStringLiteral(arg)) {
          const loc = node.loc!;
          achados.push(
            criarAchado(
              filePath,
              "eval-perigoso",
              "critico",
              "Uso de eval() com expressão dinâmica — permite execução de código arbitrário",
              loc.start.line,
              loc.end.line
            )
          );
        }
      }

      // .query() / .execute() / .run() com concatenação ou template literal dinâmico
      if (
        t.isMemberExpression(node.callee) &&
        t.isIdentifier(node.callee.property) &&
        METODOS_SQL.has(node.callee.property.name)
      ) {
        const arg = node.arguments[0];
        const ehConcatenacao =
          arg &&
          ((t.isBinaryExpression(arg) && arg.operator === "+") ||
            (t.isTemplateLiteral(arg) && arg.expressions.length > 0));

        if (ehConcatenacao) {
          const loc = node.loc!;
          achados.push(
            criarAchado(
              filePath,
              "sql-injection",
              "critico",
              "Concatenação de string em query SQL — use parâmetros nomeados ou prepared statements",
              loc.start.line,
              loc.end.line
            )
          );
        }
      }
    },

    NewExpression(nodePath) {
      const { node } = nodePath;
      // new Function(...args) com algum argumento não-literal
      if (
        t.isIdentifier(node.callee, { name: "Function" }) &&
        node.arguments.some((arg) => !t.isStringLiteral(arg))
      ) {
        const loc = node.loc!;
        achados.push(
          criarAchado(
            filePath,
            "eval-perigoso",
            "critico",
            "Uso de new Function() com argumento dinâmico — equivalente a eval()",
            loc.start.line,
            loc.end.line
          )
        );
      }
    },

    AssignmentExpression(nodePath) {
      const { node } = nodePath;
      // element.innerHTML = valor não-literal
      if (
        t.isMemberExpression(node.left) &&
        t.isIdentifier(node.left.property, { name: "innerHTML" }) &&
        !t.isStringLiteral(node.right)
      ) {
        const loc = node.loc!;
        achados.push(
          criarAchado(
            filePath,
            "innerhtml-nao-sanitizado",
            "importante",
            "Atribuição a innerHTML com valor não-literal — risco de XSS",
            loc.start.line,
            loc.end.line
          )
        );
      }
    },

    JSXAttribute(nodePath) {
      const { node } = nodePath;
      // dangerouslySetInnerHTML sempre flagrado: valor nunca é string literal em JSX
      if (t.isJSXIdentifier(node.name, { name: "dangerouslySetInnerHTML" })) {
        const loc = node.loc!;
        achados.push(
          criarAchado(
            filePath,
            "innerhtml-nao-sanitizado",
            "importante",
            "Uso de dangerouslySetInnerHTML — risco de XSS se o conteúdo não for sanitizado",
            loc.start.line,
            loc.end.line
          )
        );
      }
    },

    ObjectProperty(nodePath) {
      const { node } = nodePath;
      // rejectUnauthorized: false — TLS desabilitado
      const chaveEhRejectUnauthorized =
        (t.isIdentifier(node.key) && node.key.name === "rejectUnauthorized") ||
        (t.isStringLiteral(node.key) && node.key.value === "rejectUnauthorized");

      if (chaveEhRejectUnauthorized && t.isBooleanLiteral(node.value, { value: false })) {
        const loc = node.loc!;
        achados.push(
          criarAchado(
            filePath,
            "tls-desabilitado",
            "importante",
            "TLS desabilitado via rejectUnauthorized: false — conexões sem validação de certificado",
            loc.start.line,
            loc.end.line
          )
        );
      }
    },
  });

  return achados;
}
