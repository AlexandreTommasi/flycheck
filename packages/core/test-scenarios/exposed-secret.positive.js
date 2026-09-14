// CENÁRIO POSITIVO: segredo hardcoded diretamente no código
// Esperado: 1+ achados com categoria "secret-exposto"

const SLACK_TOKEN = "xoxb-123456789012-123456789012-AbCdEfGhIjKlMnOpQrStUvWx";

async function notificarEquipe(mensagem) {
  const resposta = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${SLACK_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ channel: "#alertas", text: mensagem }),
  });
  return resposta.json();
}

module.exports = { notificarEquipe };
