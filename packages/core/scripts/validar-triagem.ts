import path from "path";
import { readdirSync } from "fs";
import { scanWorkspace } from "../src/triagem";
import type { Achado } from "../src/types";

// ── Cores ANSI ──────────────────────────────────────────────────────────────
const C = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
  gray: "\x1b[90m",
};

function cor(texto: string, ...estilos: string[]): string {
  return estilos.join("") + texto + C.reset;
}

// ── Parse de argumentos ──────────────────────────────────────────────────────
function parseArgs(): { pathArg: string | null } {
  const args = process.argv.slice(2);
  const idx = args.indexOf("--path");
  if (idx !== -1 && args[idx + 1]) {
    return { pathArg: path.resolve(args[idx + 1]!) };
  }
  return { pathArg: null };
}

// ── Modo SCAN LIVRE: qualquer pasta ─────────────────────────────────────────
async function modoScanLivre(alvo: string) {
  console.log(
    cor("\n╔══════════════════════════════════════════════════════════╗", C.cyan, C.bold)
  );
  console.log(cor("  FlyCheck — Agente de Triagem (scan livre)", C.cyan, C.bold));
  console.log(
    cor("╚══════════════════════════════════════════════════════════╝\n", C.cyan, C.bold)
  );
  console.log(cor(`Pasta: ${alvo}\n`, C.gray));

  const achados = await scanWorkspace(alvo);

  if (achados.length === 0) {
    console.log(cor("  Nenhum achado encontrado. Código limpo!\n", C.green, C.bold));
    return;
  }

  // Agrupa por arquivo
  const porArquivo = new Map<string, Achado[]>();
  for (const a of achados) {
    if (!porArquivo.has(a.arquivo)) porArquivo.set(a.arquivo, []);
    porArquivo.get(a.arquivo)!.push(a);
  }

  // Exibe por arquivo
  for (const [arquivo, lista] of porArquivo) {
    const relativo = path.relative(alvo, arquivo);
    console.log(cor(`\n📄 ${relativo}`, C.bold));
    console.log("─".repeat(Math.min(relativo.length + 4, 80)));

    for (const a of lista) {
      const sevColor =
        a.severidade === "critico" ? C.red : a.severidade === "importante" ? C.yellow : C.cyan;

      console.log(
        `  ${cor(`[${a.severidade}]`, sevColor, C.bold).padEnd(28)} ` +
          cor(`linha ${a.linhaInicio}`, C.gray)
      );
      console.log(`  ${cor("categoria:", C.gray)} ${a.categoria}`);
      console.log(`  ${cor("descrição:", C.gray)} ${a.descricaoTecnica}`);
      console.log(`  ${cor("id:", C.gray)} ${a.id}`);
      console.log();
    }
  }

  // Resumo por categoria
  const porCategoria = new Map<string, number>();
  for (const a of achados) {
    porCategoria.set(a.categoria, (porCategoria.get(a.categoria) ?? 0) + 1);
  }

  console.log(cor("══════════════════════════════════════════════════════════", C.bold));
  console.log(cor("  RESUMO", C.bold));
  console.log(cor("══════════════════════════════════════════════════════════\n", C.bold));
  console.log(`  Total de achados : ${cor(String(achados.length), C.yellow, C.bold)}`);
  console.log(`  Arquivos afetados: ${cor(String(porArquivo.size), C.yellow)}\n`);
  console.log(cor("  Por categoria:", C.bold));
  for (const [cat, qtd] of [...porCategoria].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${cor(String(qtd).padStart(3), C.yellow)}  ${cat}`);
  }
  console.log();
}

// ── Modo CENÁRIOS: validação contra os fixtures ──────────────────────────────
type TipoCenario = "positivo" | "negativo" | "limpo";

function classificar(nome: string): TipoCenario {
  if (nome.includes(".positivo.")) return "positivo";
  if (nome.includes(".negativo.")) return "negativo";
  return "limpo";
}

const PROVEDORES_BYOK = ["secret-openai", "secret-anthropic", "secret-google"];

function ehProvedor(nome: string): string | null {
  for (const p of PROVEDORES_BYOK) {
    if (nome.startsWith(p)) return p;
  }
  return null;
}

async function modoCenarios(cenariosDir: string) {
  console.log(
    cor("\n╔══════════════════════════════════════════════════════════╗", C.cyan, C.bold)
  );
  console.log(cor("  FlyCheck — Validação Manual do Agente de Triagem", C.cyan, C.bold));
  console.log(
    cor("╚══════════════════════════════════════════════════════════╝\n", C.cyan, C.bold)
  );
  console.log(cor(`Pasta: ${cenariosDir}\n`, C.gray));

  const todosAchados = await scanWorkspace(cenariosDir);

  const achadosPorArquivo = new Map<string, Achado[]>();
  for (const achado of todosAchados) {
    const nome = path.basename(achado.arquivo);
    if (!achadosPorArquivo.has(nome)) achadosPorArquivo.set(nome, []);
    achadosPorArquivo.get(nome)!.push(achado);
  }

  const arquivos = readdirSync(cenariosDir)
    .filter((f) => f.endsWith(".js") || f.endsWith(".ts"))
    .sort();

  console.log(cor("RESULTADOS POR CENÁRIO", C.bold));
  console.log("─".repeat(80));

  const colunas = ["ARQUIVO", "TIPO", "ACHADOS", "CATEGORIAS", "STATUS"];
  console.log(
    cor(colunas[0]!.padEnd(42), C.bold) +
      cor(colunas[1]!.padEnd(10), C.bold) +
      cor(colunas[2]!.padEnd(9), C.bold) +
      cor(colunas[3]!, C.bold)
  );
  console.log("─".repeat(80));

  type Resultado = {
    nome: string;
    tipo: TipoCenario;
    qtd: number;
    categorias: string[];
    ok: boolean;
  };
  const resultados: Resultado[] = [];
  const resultadosByok: Resultado[] = [];

  for (const arquivo of arquivos) {
    const tipo = classificar(arquivo);
    const achados = achadosPorArquivo.get(arquivo) ?? [];
    const qtd = achados.length;
    const categorias = [...new Set(achados.map((a) => a.categoria))];
    const ok = tipo === "positivo" ? qtd > 0 : qtd === 0;
    const res: Resultado = { nome: arquivo, tipo, qtd, categorias, ok };
    resultados.push(res);
    if (ehProvedor(arquivo)) resultadosByok.push(res);

    const statusLabel = ok
      ? cor("✓ OK", C.green)
      : tipo === "positivo"
        ? cor("✗ FALSO NEGATIVO", C.red, C.bold)
        : cor("✗ FALSO POSITIVO", C.red, C.bold);

    const tipoLabel =
      tipo === "positivo"
        ? cor("positivo", C.yellow)
        : tipo === "negativo"
          ? cor("negativo", C.cyan)
          : cor("limpo", C.gray);

    const qtdLabel = qtd > 0 ? cor(String(qtd), C.yellow) : cor("0", C.gray);
    const catLabel = categorias.length > 0 ? categorias.join(", ") : cor("—", C.gray);

    console.log(arquivo.padEnd(42) + tipoLabel.padEnd(18) + qtdLabel.padEnd(17) + catLabel);
    if (achados.length > 0) {
      for (const a of achados) {
        console.log(cor(`  → linha ${a.linhaInicio}: ${a.descricaoTecnica.slice(0, 70)}`, C.gray));
      }
    }
    console.log(" ".repeat(42 + 10 + 9) + statusLabel);
  }

  console.log("─".repeat(80));

  console.log(cor("\n══════════════════════════════════════════════════════════", C.cyan));
  console.log(cor("  COBERTURA DE PROVEDORES BYOK (secretlint)", C.cyan, C.bold));
  console.log(cor("══════════════════════════════════════════════════════════\n", C.cyan));

  const nomeProvedor: Record<string, string> = {
    "secret-openai": "OpenAI  (sk-...)",
    "secret-anthropic": "Anthropic (sk-ant-...)",
    "secret-google": "Google/Gemini (AIza...)",
  };

  for (const p of PROVEDORES_BYOK) {
    const res = resultadosByok.find((r) => r.nome.startsWith(p));
    const label = nomeProvedor[p] ?? p;
    if (!res) {
      console.log(`  ${label}: ${cor("arquivo não encontrado", C.gray)}`);
      continue;
    }
    if (res.ok) {
      console.log(
        `  ${cor("✓", C.green)} ${label} — ${res.qtd} achado(s) detectado(s) pelo secretlint`
      );
    } else {
      console.log(`  ${cor("✗", C.red, C.bold)} ${label} — ${cor("NÃO detectado", C.red)}`);
    }
  }

  console.log(cor("\n══════════════════════════════════════════════════════════", C.bold));
  console.log(cor("  RESUMO FINAL", C.bold));
  console.log(cor("══════════════════════════════════════════════════════════\n", C.bold));

  const positivos = resultados.filter((r) => r.tipo === "positivo");
  const negativos = resultados.filter((r) => r.tipo !== "positivo");
  const positivosOk = positivos.filter((r) => r.ok).length;
  const negativosOk = negativos.filter((r) => r.ok).length;
  const falsosNegativos = positivos.filter((r) => !r.ok);
  const falsoPositivos = negativos.filter((r) => !r.ok);

  console.log(
    `  Cenários positivos com ≥1 achado : ${cor(`${positivosOk}/${positivos.length}`, positivosOk === positivos.length ? C.green : C.red)}`
  );
  console.log(
    `  Cenários negativos com 0 achados : ${cor(`${negativosOk}/${negativos.length}`, negativosOk === negativos.length ? C.green : C.red)}`
  );

  if (falsosNegativos.length === 0 && falsoPositivos.length === 0) {
    console.log(
      cor(
        "\n  Todos os cenários passaram! Agente de Triagem funcionando corretamente.\n",
        C.green,
        C.bold
      )
    );
  } else {
    if (falsosNegativos.length > 0) {
      console.log(cor(`\n  FALSOS NEGATIVOS:`, C.red, C.bold));
      for (const r of falsosNegativos) console.log(cor(`    • ${r.nome}`, C.red));
    }
    if (falsoPositivos.length > 0) {
      console.log(cor(`\n  FALSOS POSITIVOS:`, C.red, C.bold));
      for (const r of falsoPositivos)
        console.log(cor(`    • ${r.nome} (${r.qtd} achado(s): ${r.categorias.join(", ")})`, C.red));
    }
    console.log();
  }
}

// ── Entry point ──────────────────────────────────────────────────────────────
async function main() {
  const { pathArg } = parseArgs();

  if (pathArg) {
    await modoScanLivre(pathArg);
  } else {
    const cenariosDir = path.resolve(__dirname, "..", "cenarios-manuais");
    await modoCenarios(cenariosDir);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
