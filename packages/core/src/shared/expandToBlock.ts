import { parse } from "@babel/parser";
import _traverse from "@babel/traverse";
import * as t from "@babel/types";
import { inferPluginsFromFileName } from "./parserConfig";
import type { Finding } from "../types";

const traverse: typeof _traverse =
  (_traverse as unknown as { default: typeof _traverse }).default ?? _traverse;

const DEFAULT_MAX_LINES = 25;

/**
 * Expands a line range to the smallest enclosing statement or declaration in
 * the AST, so the fly lands on a meaningful code block instead of a single
 * expression token.
 *
 * Falls back silently to the (clamped) original range when:
 * - The file cannot be parsed
 * - No statement fully contains the range
 * - The enclosing statement exceeds maxLines
 */
export function expandToBlock(
  code: string,
  startLine: number,
  endLine: number,
  opts?: { maxLines?: number; fileName?: string }
): { startLine: number; endLine: number } {
  const maxLines = opts?.maxLines ?? DEFAULT_MAX_LINES;
  const totalLines = code.split("\n").length;

  const clampedStart = Math.max(1, Math.min(startLine, totalLines));
  const clampedEnd = Math.max(clampedStart, Math.min(endLine, totalLines));
  const original = { startLine: clampedStart, endLine: clampedEnd };

  let ast: ReturnType<typeof parse>;
  try {
    ast = parse(code, inferPluginsFromFileName(opts?.fileName ?? ""));
  } catch {
    return original;
  }

  let bestStart = -1;
  let bestEnd = -1;
  let bestSize = Infinity;

  function record(loc: t.SourceLocation | null | undefined) {
    if (!loc) return;
    const nStart = loc.start.line;
    const nEnd = loc.end.line;
    if (nStart > clampedStart || nEnd < clampedEnd) return;
    const size = nEnd - nStart + 1;
    if (size < bestSize) {
      bestStart = nStart;
      bestEnd = nEnd;
      bestSize = size;
    }
  }

  // Use explicit per-type visitors instead of a generic `enter` callback to
  // avoid a Babel v8 typing issue where `nodePath.node` resolves to `never`.
  traverse(ast, {
    VariableDeclaration(np) {
      record(np.node.loc);
    },
    ExpressionStatement(np) {
      record(np.node.loc);
    },
    ReturnStatement(np) {
      record(np.node.loc);
    },
    IfStatement(np) {
      record(np.node.loc);
    },
    ForStatement(np) {
      record(np.node.loc);
    },
    ForInStatement(np) {
      record(np.node.loc);
    },
    ForOfStatement(np) {
      record(np.node.loc);
    },
    WhileStatement(np) {
      record(np.node.loc);
    },
    DoWhileStatement(np) {
      record(np.node.loc);
    },
    TryStatement(np) {
      record(np.node.loc);
    },
    FunctionDeclaration(np) {
      record(np.node.loc);
    },
    ClassDeclaration(np) {
      record(np.node.loc);
    },
    ClassMethod(np) {
      record(np.node.loc);
    },
    ObjectMethod(np) {
      record(np.node.loc);
    },
    SwitchStatement(np) {
      record(np.node.loc);
    },
    ThrowStatement(np) {
      record(np.node.loc);
    },
  });

  if (bestStart === -1) return original;
  if (bestSize > maxLines) return original;

  return { startLine: bestStart, endLine: bestEnd };
}

const SEVERITY_RANK: Record<Finding["severity"], number> = {
  critical: 3,
  important: 2,
  suggestion: 1,
};

/**
 * Removes duplicate findings (same id), keeping the one with the highest
 * severity. Logs a warning for each pair so the choice is visible.
 */
export function deduplicateFindings(findings: Finding[]): Finding[] {
  const byId = new Map<string, Finding>();
  for (const f of findings) {
    const existing = byId.get(f.id);
    if (!existing) {
      byId.set(f.id, f);
      continue;
    }
    if (SEVERITY_RANK[f.severity] > SEVERITY_RANK[existing.severity]) {
      console.warn(
        `[flycheck] duplicate id ${f.id}: replacing ` +
          `"${existing.technicalDescription.slice(0, 60)}" (${existing.severity}) ` +
          `with "${f.technicalDescription.slice(0, 60)}" (${f.severity})`
      );
      byId.set(f.id, f);
    } else {
      console.warn(
        `[flycheck] duplicate id ${f.id}: keeping ` +
          `"${existing.technicalDescription.slice(0, 60)}" (${existing.severity}) ` +
          `over "${f.technicalDescription.slice(0, 60)}" (${f.severity})`
      );
    }
  }
  return [...byId.values()];
}
