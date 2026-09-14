// CENÁRIO POSITIVO: rejectUnauthorized: false (TLS desabilitado)
// Esperado: 1+ achados com categoria "tls-desabilitado"

const https = require("https");

function buscarDadosInternos(endpoint) {
  return new Promise((resolve, reject) => {
    const opcoes = {
      hostname: "api.interna.empresa.com",
      path: endpoint,
      // Desabilita verificação de certificado — perigoso em produção
      rejectUnauthorized: false,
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
