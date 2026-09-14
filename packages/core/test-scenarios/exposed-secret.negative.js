// CENÁRIO NEGATIVO: configuração via variável de ambiente
// Esperado: 0 achados

const SLACK_TOKEN = process.env.SLACK_TOKEN;

async function notificarEquipe(mensagem) {
  if (!SLACK_TOKEN) {
    throw new Error("SLACK_TOKEN não configurado nas variáveis de ambiente");
  }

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
