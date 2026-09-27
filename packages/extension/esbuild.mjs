import esbuild from "esbuild";

await esbuild.build({
  entryPoints: ["src/extension.ts"],
  bundle: true,
  outfile: "dist/extension.js",
  // vscode: provided by the Extension Host at runtime
  // @secretlint/*: uses import.meta.url internally to resolve rule file paths;
  // bundling breaks that resolution — keep it external so Node walks node_modules normally
  external: ["vscode", "@secretlint/*"],
  format: "cjs",
  platform: "node",
  sourcemap: true,
  minify: false,
});
