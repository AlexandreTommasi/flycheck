import * as os from "os";

/**
 * Builds a regex that matches `p` (forward or backslashes, case-insensitive)
 * followed by an optional path separator — so the separator is consumed along
 * with the prefix, leaving the rest of the path without a leading slash.
 */
function buildPathRe(p: string): RegExp {
  const norm = p.replace(/\\/g, "/");
  const escaped = norm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\//g, "[/\\\\]");
  return new RegExp(escaped + "[/\\\\]?", "gi");
}

/**
 * Strips known absolute path prefixes from a text string so that log files
 * never record the personal directory layout of whoever ran the pipeline.
 *
 * Applied in this order:
 *   1. `rootPath` → `""` (the relative sub-path is preserved)
 *   2. `process.cwd()` → `"<cwd>"`
 *   3. `os.homedir()` → `"~"`
 *
 * Accepts both forward and back slashes, case-insensitive (Windows-safe).
 * Called after `maskSecrets` so credential patterns are never treated as paths.
 */
export function scrubPaths(text: string, rootPath?: string): string {
  let result = text;

  if (rootPath) {
    result = result.replace(buildPathRe(rootPath), "");
  }

  const cwd = process.cwd();
  result = result.replace(buildPathRe(cwd), (m) =>
    m.endsWith("/") || m.endsWith("\\") ? "<cwd>/" : "<cwd>"
  );

  const home = os.homedir();
  result = result.replace(buildPathRe(home), (m) =>
    m.endsWith("/") || m.endsWith("\\") ? "~/" : "~"
  );

  return result;
}
