// CENÁRIO NEGATIVO: requisição HTTPS sem mexer na configuração de TLS
// Esperado: 0 achados

const https = require("https");

function buscarDadosInternos(endpoint) {
  return new Promise((resolve, reject) => {
    // Sem rejectUnauthorized: false — usa o padrão seguro do Node.js
    const opcoes = {
      hostname: "api.interna.empresa.com",
      path: endpoint,
      method: "GET",
      headers: { Accept: "application/json" },
    };

    const req = https.get(opcoes, (res) => {
      let dados = "";
      res.on("data", (chunk) => {
        dados += chunk;
      });
      res.on("end", () => resolve(JSON.parse(dados)));
    });

    req.on("error", reject);
  });
}

module.exports = { buscarDadosInternos };
