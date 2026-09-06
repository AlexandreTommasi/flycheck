import { Achado } from "../types";
import { encontrarArquivos } from "./arquivos";
import { detectarPadroesPerigosos } from "./padroesPerigosos";
import { detectarSegredos } from "./secrets";

export async function scanWorkspace(rootPath: string): Promise<Achado[]> {
  const arquivos = await encontrarArquivos(rootPath);

  const resultados = await Promise.all(
    arquivos.map(async (arquivo) => {
      const [segredos, padroes] = await Promise.all([
        detectarSegredos(arquivo),
        Promise.resolve(detectarPadroesPerigosos(arquivo)),
      ]);
      return [...segredos, ...padroes];
    })
  );

  return resultados.flat();
}
