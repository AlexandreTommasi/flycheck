// CENÁRIO POSITIVO: query SQL montada por concatenação de string
// Esperado: 1+ achados com categoria "sql-injection"

const { Pool } = require("pg");
const pool = new Pool();

async function buscarUsuarioPorNome(nomeUsuario) {
  // Concatenação direta de input do usuário — vulnerável a SQL injection
  const resultado = await pool.query(
    "SELECT * FROM usuarios WHERE nome = '" + nomeUsuario + "'"
  );
  return resultado.rows;
}

async function buscarPedidosPorStatus(status) {
  // Template literal com expressão dinâmica — igualmente vulnerável
  const resultado = await pool.query(
    `SELECT * FROM pedidos WHERE status = '${status}' ORDER BY criado_em DESC`
  );
  return resultado.rows;
}

module.exports = { buscarUsuarioPorNome, buscarPedidosPorStatus };
