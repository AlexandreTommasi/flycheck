/**
 * Monta o .vsix instalável do FlyCheck.
 *
 * Por que existe um diretório de staging em vez de rodar `vsce package` aqui:
 * este é um monorepo com npm workspaces, então as dependências ficam hoisted
 * no node_modules da RAIZ e `packages/extension/node_modules` está vazio. O
 * esbuild embute o @flycheck/core e quase tudo em dist/extension.js, mas
 * @secretlint/* fica externo de propósito (resolve caminhos de regra via
 * import.meta.url em runtime, o que o bundling quebra). Essas são as únicas
 * dependências que precisam viajar dentro do pacote.
 *
 * O staging resolve isso instalando SÓ o @secretlint numa pasta limpa, onde o
 * npm monta a árvore completa (incluindo as transitivas) do jeito que o Node
 * vai resolver dentro do .vsix.
 *
 * Uso:
 *   npm run package              (da raiz ou de packages/extension)
 */

import { execFileSync } from "child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

const extensionDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(extensionDir, "..", "..");
const stagingDir = path.join(extensionDir, "build", "staging");
const outDir = path.join(repoRoot, "build");

/** Arquivos e pastas que o .vsix precisa, relativos a packages/extension. */
const ASSETS = ["media", "assets", "README.md", "CHANGELOG.md", "LICENSE"];

function run(command, args, cwd) {
  execFileSync(command, args, { cwd, stdio: "inherit", shell: process.platform === "win32" });
}

function step(message) {
  console.log(`\n→ ${message}`);
}

// ── 1. Bundle ───────────────────────────────────────────────────────────────
step("Gerando o bundle com esbuild");
run("npm", ["run", "build"], extensionDir);

const bundle = path.join(extensionDir, "dist", "extension.js");
if (!existsSync(bundle)) {
  throw new Error(`Bundle não encontrado em ${bundle} — o build falhou?`);
}

// ── 2. Staging limpo ────────────────────────────────────────────────────────
step("Montando o diretório de staging");
rmSync(stagingDir, { recursive: true, force: true });
mkdirSync(path.join(stagingDir, "dist"), { recursive: true });

// Só o .js: o source map tem ~5.5 MB e não serve ao usuário final.
cpSync(bundle, path.join(stagingDir, "dist", "extension.js"));

for (const asset of ASSETS) {
  const from = path.join(extensionDir, asset);
  if (existsSync(from)) {
    cpSync(from, path.join(stagingDir, asset), { recursive: true });
  } else {
    console.warn(`  [aviso] ${asset} não existe e não será incluído`);
  }
}

// ── 3. Manifesto enxuto ─────────────────────────────────────────────────────
step("Escrevendo o package.json do pacote");
const manifest = JSON.parse(readFileSync(path.join(extensionDir, "package.json"), "utf-8"));
const coreManifest = JSON.parse(
  readFileSync(path.join(repoRoot, "packages", "core", "package.json"), "utf-8")
);

// As únicas dependências não embutidas. Lidas do core para não divergirem da
// versão que o repositório realmente usa.
const runtimeDeps = Object.fromEntries(
  Object.entries(coreManifest.dependencies).filter(([name]) => name.startsWith("@secretlint/"))
);
if (Object.keys(runtimeDeps).length === 0) {
  throw new Error(
    "Nenhuma dependência @secretlint/* encontrada no core. " +
      "Se o secretlint saiu do projeto, revise o 'external' em esbuild.mjs e este script."
  );
}

// scripts e devDependencies não vão para o pacote; `vsce` não precisa deles e
// a presença de scripts faria o npm install do staging tentar rodá-los.
delete manifest.scripts;
delete manifest.devDependencies;
manifest.dependencies = runtimeDeps;

writeFileSync(
  path.join(stagingDir, "package.json"),
  JSON.stringify(manifest, null, 2) + "\n",
  "utf-8"
);

// ── 4. Instala as deps de runtime na árvore do pacote ───────────────────────
step(`Instalando dependências de runtime (${Object.keys(runtimeDeps).join(", ")})`);
run("npm", ["install", "--omit=dev", "--no-audit", "--no-fund", "--ignore-scripts"], stagingDir);

// package-lock gerado aqui é artefato de build, não vai no pacote.
rmSync(path.join(stagingDir, "package-lock.json"), { force: true });

// Sem um .vscodeignore o vsce avisa que não sabe o que excluir. Aqui ele também
// corta o que os pacotes do secretlint trazem e não serve em runtime:
// declarações de tipo, mapas e documentação.
writeFileSync(
  path.join(stagingDir, ".vscodeignore"),
  [
    "node_modules/**/*.d.ts",
    "node_modules/**/*.d.ts.map",
    "node_modules/**/*.js.map",
    "node_modules/**/*.md",
    "node_modules/**/LICENSE*",
    // Vários pacotes do secretlint publicam os próprios fontes TypeScript em
    // src/. Restrito a *.ts de propósito: pacotes como `debug` publicam o
    // runtime em src/, e excluir a pasta inteira quebra a resolução do módulo.
    "node_modules/**/src/**/*.ts",
    "node_modules/.package-lock.json",
    "node_modules/.bin/**",
    "**/.DS_Store",
  ].join("\n") + "\n",
  "utf-8"
);

// ── 5. Empacota ─────────────────────────────────────────────────────────────
step("Gerando o .vsix");
mkdirSync(outDir, { recursive: true });
const vsixPath = path.join(outDir, `flycheck-${manifest.version}.vsix`);

const vsceExt = process.platform === "win32" ? "vsce.cmd" : "vsce";
const vsceBin = path.join(repoRoot, "node_modules", ".bin", vsceExt);
run(
  vsceBin,
  [
    "package",
    "--out",
    vsixPath,
    // O staging não é um repositório git, então o vsce não consegue checar isso.
    "--allow-missing-repository",
    // O projeto ainda não escolheu uma licença; sem isso o vsce pede uma de
    // forma interativa e travaria o build. Remova quando houver LICENSE.
    "--skip-license",
  ],
  stagingDir
);

console.log(`\n✔ Pacote gerado: ${path.relative(repoRoot, vsixPath)}`);
console.log(`  Instale com: code --install-extension "${vsixPath}"`);
