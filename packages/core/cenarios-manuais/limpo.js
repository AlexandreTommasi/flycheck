// CENÁRIO LIMPO: código comum sem nenhum padrão perigoso
// Esperado: 0 achados

function calcularMedia(numeros) {
  if (numeros.length === 0) return 0;
  const soma = numeros.reduce((acc, n) => acc + n, 0);
  return soma / numeros.length;
}

function formatarMoeda(valor, moeda = "BRL") {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: moeda,
  }).format(valor);
}

function paginar(lista, pagina, tamanhoPagina) {
  const inicio = (pagina - 1) * tamanhoPagina;
  const fim = inicio + tamanhoPagina;
  return {
    items: lista.slice(inicio, fim),
    total: lista.length,
    pagina,
    totalPaginas: Math.ceil(lista.length / tamanhoPagina),
  };
}

function validarEmail(email) {
  const regex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return regex.test(email);
}

function agruparPor(lista, chave) {
  return lista.reduce((acc, item) => {
    const grupo = item[chave];
    if (!acc[grupo]) acc[grupo] = [];
    acc[grupo].push(item);
    return acc;
  }, {});
}

module.exports = { calcularMedia, formatarMoeda, paginar, validarEmail, agruparPor };
