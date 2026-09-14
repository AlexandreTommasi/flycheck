import { parse } from "@babel/parser";
import _traverse from "@babel/traverse";
import * as t from "@babel/types";
import { readFileSync } from "fs";
import path from "path";
import { Finding, TriageCategory, generateFindingId } from "../types";

// @babel/traverse interop: in CJS context .default is the function; in ESM context _traverse already is the function
const traverse: typeof _traverse =
  (_traverse as unknown as { default: typeof _traverse }).default ?? _traverse;

const SQL_METHODS = new Set(["query", "execute", "run"]);

function inferPlugins(ext: string): Parameters<typeof parse>[1] {
  const plugins: Parameters<typeof parse>[1] = { sourceType: "unambiguous", errorRecovery: true };
  if (ext === ".ts") plugins.plugins = ["typescript"];
  else if (ext === ".tsx") plugins.plugins = ["typescript", "jsx"];
  else if (ext === ".jsx") plugins.plugins = ["jsx"];
  return plugins;
}

function createFinding(
  filePath: string,
  category: TriageCategory,
  severity: Finding["severity"],
  technicalDescription: string,
  startLine: number,
  endLine: number
): Finding {
  return {
    id: generateFindingId(filePath, startLine, category),
    file: filePath,
    startLine,
    endLine,
    severity,
    category,
    origin: "triage",
    technicalDescription,
  };
}

export function detectDangerousPatterns(filePath: string): Finding[] {
  const content = readFileSync(filePath, "utf-8");
  const ext = path.extname(filePath).toLowerCase();

  let ast: ReturnType<typeof parse>;
  try {
    ast = parse(content, inferPlugins(ext));
  } catch {
    return [];
  }

  const findings: Finding[] = [];

  traverse(ast, {
    CallExpression(nodePath) {
      const { node } = nodePath;

      // eval(expr) with non-literal argument
      if (t.isIdentifier(node.callee, { name: "eval" })) {
        const arg = node.arguments[0];
        if (arg && !t.isStringLiteral(arg)) {
          const loc = node.loc!;
          findings.push(
            createFinding(
              filePath,
              "dangerous-eval",
              "critical",
              "Use of eval() with dynamic expression — allows arbitrary code execution",
              loc.start.line,
              loc.end.line
            )
          );
        }
      }

      // .query() / .execute() / .run() with string concatenation or dynamic template literal
      if (
        t.isMemberExpression(node.callee) &&
        t.isIdentifier(node.callee.property) &&
        SQL_METHODS.has(node.callee.property.name)
      ) {
        const arg = node.arguments[0];
        const isDynamic =
          arg &&
          ((t.isBinaryExpression(arg) && arg.operator === "+") ||
            (t.isTemplateLiteral(arg) && arg.expressions.length > 0));

        if (isDynamic) {
          const loc = node.loc!;
          findings.push(
            createFinding(
              filePath,
              "sql-injection",
              "critical",
              "String concatenation in SQL query — use named parameters or prepared statements",
              loc.start.line,
              loc.end.line
            )
          );
        }
      }
    },

    NewExpression(nodePath) {
      const { node } = nodePath;
      // new Function(...args) with any non-literal argument
      if (
        t.isIdentifier(node.callee, { name: "Function" }) &&
        node.arguments.some((arg) => !t.isStringLiteral(arg))
      ) {
        const loc = node.loc!;
        findings.push(
          createFinding(
            filePath,
            "dangerous-eval",
            "critical",
            "Use of new Function() with dynamic argument — equivalent to eval()",
            loc.start.line,
            loc.end.line
          )
        );
      }
    },

    AssignmentExpression(nodePath) {
      const { node } = nodePath;
      // element.innerHTML = non-literal value
      if (
        t.isMemberExpression(node.left) &&
        t.isIdentifier(node.left.property, { name: "innerHTML" }) &&
        !t.isStringLiteral(node.right)
      ) {
        const loc = node.loc!;
        findings.push(
          createFinding(
            filePath,
            "unsafe-innerHTML",
            "important",
            "Assignment to innerHTML with non-literal value — XSS risk",
            loc.start.line,
            loc.end.line
          )
        );
      }
    },

    JSXAttribute(nodePath) {
      const { node } = nodePath;
      // dangerouslySetInnerHTML is always flagged: value is never a string literal in JSX
      if (t.isJSXIdentifier(node.name, { name: "dangerouslySetInnerHTML" })) {
        const loc = node.loc!;
        findings.push(
          createFinding(
            filePath,
            "unsafe-innerHTML",
            "important",
            "Use of dangerouslySetInnerHTML — XSS risk if content is not sanitized",
            loc.start.line,
            loc.end.line
          )
        );
      }
    },

    ObjectProperty(nodePath) {
      const { node } = nodePath;
      // rejectUnauthorized: false — TLS disabled
      const isRejectUnauthorized =
        (t.isIdentifier(node.key) && node.key.name === "rejectUnauthorized") ||
        (t.isStringLiteral(node.key) && node.key.value === "rejectUnauthorized");

      if (isRejectUnauthorized && t.isBooleanLiteral(node.value, { value: false })) {
        const loc = node.loc!;
        findings.push(
          createFinding(
            filePath,
            "tls-disabled",
            "important",
            "TLS disabled via rejectUnauthorized: false — connections without certificate validation",
            loc.start.line,
            loc.end.line
          )
        );
      }
    },
  });

  return findings;
}
