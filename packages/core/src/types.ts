export interface Achado {
  arquivo: string;
  linhaInicio: number;
  linhaFim: number;
  severidade: "critico" | "importante" | "sugestao";
  categoria: string;
  descricaoTecnica: string;
}
