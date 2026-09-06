import { createHash } from "crypto";

export type CategoriaTriagem =
  | "secret-exposto"
  | "eval-perigoso"
  | "sql-injection"
  | "innerhtml-nao-sanitizado"
  | "tls-desabilitado";

export interface Achado {
  id: string;
  arquivo: string;
  linhaInicio: number;
  linhaFim: number;
  severidade: "critico" | "importante" | "sugestao";
  categoria: string;
  origem: "triagem" | "analise" | "feedback";
  descricaoTecnica: string;
}

export function gerarIdAchado(arquivo: string, linhaInicio: number, categoria: string): string {
  return createHash("sha256")
    .update(`${arquivo}:${linhaInicio}:${categoria}`)
    .digest("hex")
    .slice(0, 12);
}
