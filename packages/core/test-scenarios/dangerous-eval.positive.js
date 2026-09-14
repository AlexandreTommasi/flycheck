// CENÁRIO POSITIVO: eval() com expressão dinâmica (não literal)
// Esperado: 1+ achados com categoria "eval-perigoso"

function executarComando(entrada) {
  // Simula execução dinâmica de código recebido do usuário
  const resultado = eval(entrada);
  return resultado;
}

function calcularExpressao(formula) {
  // Outro padrão perigoso: construção dinâmica
  const fn = new Function("x", formula);
  return fn(42);
}

module.exports = { executarComando, calcularExpressao };
