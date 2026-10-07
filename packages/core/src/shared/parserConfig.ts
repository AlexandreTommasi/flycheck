import { parse } from "@babel/parser";
import path from "path";

export function inferPlugins(ext: string): Parameters<typeof parse>[1] {
  const plugins: Parameters<typeof parse>[1] = { sourceType: "unambiguous", errorRecovery: true };
  if (ext === ".ts") plugins.plugins = ["typescript"];
  else if (ext === ".tsx") plugins.plugins = ["typescript", "jsx"];
  else if (ext === ".jsx") plugins.plugins = ["jsx"];
  return plugins;
}

export function inferPluginsFromFileName(fileName: string): Parameters<typeof parse>[1] {
  return inferPlugins(path.extname(fileName).toLowerCase());
}
