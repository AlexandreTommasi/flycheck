import * as os from "os";
import * as path from "path";
import { describe, expect, it } from "vitest";
import { scrubPaths } from "./scrubPaths";

describe("scrubPaths", () => {
  it("(a) replaces rootPath prefix so only the relative sub-path remains", () => {
    const rootPath = "/ci/project";
    const text = `Feedback inválido — achado abc123. Arquivo: /ci/project/src/app.ts:42`;
    const result = scrubPaths(text, rootPath);
    expect(result).toBe("Feedback inválido — achado abc123. Arquivo: src/app.ts:42");
    expect(result).not.toContain(rootPath);
  });

  it("(a-win) handles Windows backslash paths case-insensitively", () => {
    const rootPath = "C:\\Project\\App";
    const text = `error in C:\\project\\app\\src\\db.ts at line 10`;
    const result = scrubPaths(text, rootPath);
    expect(result).not.toContain("C:\\");
    expect(result).toContain("src");
  });

  it("(b) replaces os.homedir() with ~ in a stack trace", () => {
    const home = os.homedir();
    const stack = `Error: ENOENT\n    at Object.open (${home}${path.sep}.npm${path.sep}cache${path.sep}pack.tgz)`;
    const result = scrubPaths(stack);
    expect(result).not.toContain(home);
    expect(result).toContain("~");
    expect(result).toContain(".npm");
  });

  it("(c) returns text unchanged when it contains no known path prefixes", () => {
    const text = "Campo whatIsWrong malformado — campos reprovados: whatIsWrong, whyItMatters";
    expect(scrubPaths(text)).toBe(text);
    expect(scrubPaths(text, "/some/unrelated/root")).toBe(text);
  });

  it("replaces process.cwd() with <cwd> when no rootPath is provided", () => {
    const cwd = process.cwd();
    const text = `module not found: ${cwd}${path.sep}node_modules${path.sep}missing`;
    const result = scrubPaths(text);
    expect(result).not.toContain(cwd);
    expect(result).toContain("<cwd>");
    expect(result).toContain("node_modules");
  });

  it("handles rootPath with regex special characters without throwing", () => {
    const rootPath = "C:/proj (v2)/src/[app]";
    const text = `error in C:/proj (v2)/src/[app]/main.ts`;
    // Must not throw, and must strip the prefix.
    expect(() => scrubPaths(text, rootPath)).not.toThrow();
    const result = scrubPaths(text, rootPath);
    expect(result).not.toContain("C:/proj (v2)");
    expect(result).toContain("main.ts");
  });

  it("applies rootPath before cwd so a sub-path under both is relativized, not sentinel-replaced", () => {
    const cwd = process.cwd();
    const sub = path.join(cwd, "packages", "core");
    const text = `found at ${sub}${path.sep}types.ts`;
    const result = scrubPaths(text, sub);
    expect(result).not.toContain(cwd);
    expect(result).not.toContain(sub);
    expect(result).not.toContain("<cwd>");
    expect(result).toContain("types.ts");
  });
});
