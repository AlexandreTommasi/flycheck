// CENÁRIO NEGATIVO: JSON.parse como alternativa segura ao eval para dados
// Esperado: 0 achados

function parsearDados(entrada) {
  try {
    return JSON.parse(entrada);
  } catch {
    throw new Error("Entrada inválida: não é um JSON válido");
  }
}

function calcularExpressao(a, b, operador) {
  // Lógica explícita sem eval
  switch (operador) {
    case "+":
      return a + b;
    case "-":
      return a - b;
    case "*":
      return a * b;
    case "/":
      if (b === 0) throw new Error("Divisão por zero");
      return a / b;
    default:
      throw new Error(`Operador não suportado: ${operador}`);
  }
}

module.exports = { parsearDados, calcularExpressao };
