import fg from "fast-glob";

export async function encontrarArquivos(rootPath: string): Promise<string[]> {
  return fg(["**/*.{js,ts,jsx,tsx}"], {
    cwd: rootPath,
    ignore: ["**/node_modules/**", "**/dist/**", "**/out/**"],
    absolute: true,
    onlyFiles: true,
  });
}
