/**
 * Verifica um .vsix já gerado, sem precisar abrir o VSCode.
 *
 * Não substitui instalar num editor de verdade — só o VSCode exercita a UI (a
 * mosca, o balão, a sidebar). Mas cobre o que mais quebra num monorepo: uma
 * dependência de runtime que ficou fora do pacote e só falha quando o usuário
 * final roda a análise, longe de quem empacotou.
 *
 * O que checa, na árvore extraída e isolada do node_modules do repositório:
 *   1. nenhuma fonte, teste ou fixture vazou para o pacote
 *   2. o @secretlint resolve e detecta um segredo de verdade
 *   3. o bundle carrega, exporta activate e ativa sem erro
 *
 * Uso: npm run verify-vsix [caminho/do/.vsix]
 */

import { execFileSync } from "child_process";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import * as path from "path";
import { fileURLToPath } from "url";

const extensionDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(extensionDir, "..", "..");

/**
 * Harness CJS que stuba o módulo "vscode" e ativa a extensão empacotada.
 * Qualquer membro de API não declarado vira uma função que devolve um
 * disposable: o objetivo é validar o PACOTE, não reimplementar a API do editor.
 */
const ACTIVATION_HARNESS = String.raw`
const Module = require("module");
const noop = () => {};
const disposable = { dispose: noop };
class EventEmitter { constructor() { this.event = () => disposable; } fire() {} dispose() {} }
const uri = (p) => ({ fsPath: p, path: p, toString: () => p });
const auto = (base) => new Proxy(base, { get: (o, p) => (p in o ? o[p] : () => disposable) });

const vscodeStub = {
  EventEmitter,
  Uri: {
    file: uri,
    parse: uri,
    joinPath: (b, ...r) => uri(require("path").join(b.fsPath || String(b), ...r)),
  },
  Range: class {}, Position: class {}, Selection: class {},
  ThemeColor: class { constructor(id) { this.id = id; } },
  ThemeIcon: class { constructor(id) { this.id = id; } },
  MarkdownString: class { constructor(v) { this.value = v; } },
  CodeLens: class {}, Diagnostic: class {}, FileDecoration: class {}, TreeItem: class {},
  DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  StatusBarAlignment: { Left: 1, Right: 2 },
  ViewColumn: { One: 1, Beside: -2 },
  ExtensionMode: { Production: 1, Development: 2, Test: 3 },
  OverviewRulerLane: { Left: 1, Center: 2, Right: 4, Full: 7 },
  DecorationRangeBehavior: { ClosedClosed: 1 },
  TextEditorRevealType: { InCenter: 1 },
  window: auto({
    createOutputChannel: () => ({ appendLine: noop, clear: noop, show: noop, dispose: noop }),
    activeTextEditor: undefined,
    visibleTextEditors: [],
  }),
  workspace: auto({ workspaceFolders: undefined, getConfiguration: () => ({ get: noop }) }),
  commands: auto({ executeCommand: async () => undefined }),
  languages: auto({}),
  env: auto({}),
  extensions: auto({}),
};

const original = Module._load;
Module._load = (req, parent, isMain) =>
  req === "vscode" ? vscodeStub : original.call(Module, req, parent, isMain);

const ext = require("./dist/extension.js");
if (typeof ext.activate !== "function") {
  console.error("Error: activate nao exportado pelo bundle");
  process.exit(1);
}

const subscriptions = [];
const secrets = new Map();
ext.activate({
  subscriptions,
  extensionUri: uri(__dirname),
  extensionPath: __dirname,
  secrets: {
    get: async (k) => secrets.get(k),
    store: async (k, v) => { secrets.set(k, v); },
    delete: async (k) => { secrets.delete(k); },
    onDidChange: () => disposable,
  },
  globalState: { get: noop, update: async () => {} },
  workspaceState: { get: noop, update: async () => {} },
});
if (typeof ext.deactivate === "function") ext.deactivate();
console.log(subscriptions.length + " assinaturas registradas");
`;

/** Script ESM que prova que o secretlint resolve as regras dentro do pacote. */
const SECRETLINT_HARNESS = String.raw`
import { createEngine } from "@secretlint/node";
const engine = await createEngine({
  configFileJSON: { rules: [{ id: "@secretlint/secretlint-rule-preset-recommend" }] },
  formatter: "json",
  color: false,
});
const content = 'const k = "sk-ant-api03-' + "a".repeat(90) + 'AA";';
const result = await engine.executeOnContent({ content, filePath: "/fake/app.js" });
const messages = JSON.parse(result.output)[0]?.messages ?? [];
if (messages.length === 0) {
  console.error("Error: nenhum segredo detectado — as regras nao carregaram");
  process.exit(1);
}
console.log(messages.length + " segredo(s) detectado(s)");
`;

function findVsix() {
  const fromArgs = process.argv[2];
  if (fromArgs) return path.resolve(fromArgs);

  const buildDir = path.join(repoRoot, "build");
  if (!existsSync(buildDir)) return null;
  const candidates = readdirSync(buildDir)
    .filter((f) => f.endsWith(".vsix"))
    .map((f) => path.join(buildDir, f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return candidates[0] ?? null;
}

/**
 * Lista fontes, testes e fixtures NOSSAS que não deveriam estar no pacote.
 *
 * Arquivos dentro de node_modules são ignorados na varredura de `.ts`: vários
 * pacotes do secretlint publicam os próprios fontes TypeScript, e isso não é
 * vazamento do FlyCheck. `test-scenarios/` é checado em qualquer lugar, porque
 * é a pasta do core com as fixtures de chave falsa — ela nunca deve viajar.
 */
function findLeakedSources(root) {
  const leaked = [];
  (function walk(dir, insideNodeModules) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full);
      if (entry.isDirectory()) {
        if (entry.name === "test-scenarios") leaked.push(rel);
        else walk(full, insideNodeModules || entry.name === "node_modules");
      } else if (!insideNodeModules) {
        if (/\.(test|spec)\.(js|ts)$/.test(entry.name)) leaked.push(rel);
        else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) leaked.push(rel);
      }
    }
  })(root, false);
  return leaked;
}

/** Roda um harness dentro do pacote. Devolve { ok, detail }. */
function runHarness(pkgDir, fileName, source) {
  const file = path.join(pkgDir, fileName);
  writeFileSync(file, source, "utf-8");
  try {
    const out = execFileSync("node", [file], { cwd: pkgDir, stdio: "pipe" }).toString();
    return { ok: true, detail: out.trim().split("\n").pop() ?? "" };
  } catch (err) {
    const combined = String(err.stdout ?? "") + String(err.stderr ?? err.message ?? "");
    const firstError = combined.split("\n").find((l) => l.includes("Error")) ?? combined;
    return { ok: false, detail: firstError.trim().slice(0, 160) };
  } finally {
    rmSync(file, { force: true });
  }
}

function main() {
  const vsix = findVsix();
  if (!vsix || !existsSync(vsix)) {
    console.error("Nenhum .vsix encontrado. Rode `npm run package` primeiro.");
    process.exit(1);
  }

  const work = mkdtempSync(path.join(tmpdir(), "flycheck-vsix-"));
  let failures = 0;

  const check = (label, ok, detail = "") => {
    console.log(`  ${ok ? "OK   " : "FALHA"}  ${label}${detail ? " — " + detail : ""}`);
    if (!ok) failures += 1;
  };

  try {
    const sizeMb = (statSync(vsix).size / 1024 / 1024).toFixed(2);
    console.log(`\nVerificando ${path.relative(repoRoot, vsix)} (${sizeMb} MB)\n`);

    // Um .vsix é um zip, mas o Expand-Archive exige a extensão .zip.
    const asZip = path.join(work, "package.zip");
    copyFileSync(vsix, asZip);
    execFileSync(
      "powershell",
      ["-NoProfile", "-Command", `Expand-Archive -Path '${asZip}' -DestinationPath '${work}' -Force`],
      { stdio: "pipe" }
    );

    const pkgDir = path.join(work, "extension");
    if (!existsSync(pkgDir)) {
      throw new Error("O .vsix não contém a pasta 'extension/'.");
    }

    const leaked = findLeakedSources(pkgDir);
    check(
      "sem fontes, testes ou fixtures no pacote",
      leaked.length === 0,
      leaked.slice(0, 3).join(", ")
    );

    const secretlint = runHarness(pkgDir, "__verify_secretlint.mjs", SECRETLINT_HARNESS);
    check("@secretlint carrega as regras e detecta segredo", secretlint.ok, secretlint.detail);

    const activation = runHarness(pkgDir, "__verify_activate.cjs", ACTIVATION_HARNESS);
    check("bundle carrega e activate() roda", activation.ok, activation.detail);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  if (failures === 0) {
    console.log("\n✔ Pacote verificado. Falta instalar num VSCode de verdade e testar a interface.\n");
  } else {
    console.log(`\n✖ ${failures} verificação(ões) falharam.\n`);
  }
  process.exit(failures === 0 ? 0 : 1);
}

main();
