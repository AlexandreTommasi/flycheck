// CENÁRIO NEGATIVO: query parametrizada (prepared statement)
// Esperado: 0 achados

const { Pool } = require("pg");
const pool = new Pool();

async function buscarUsuarioPorNome(nomeUsuario) {
  // Parâmetro separado — seguro contra SQL injection
  const resultado = await pool.query(
    "SELECT * FROM usuarios WHERE nome = $1",
    [nomeUsuario]
  );
  return resultado.rows;
}

async function buscarPedidosPorStatus(status) {
  const resultado = await pool.query(
    "SELECT * FROM pedidos WHERE status = $1 ORDER BY criado_em DESC",
    [status]
  );
  return resultado.rows;
}

module.exports = { buscarUsuarioPorNome, buscarPedidosPorStatus };
