// CENÁRIO POSITIVO: chave Anthropic hardcoded no formato real
// Formato: sk-ant-api03-<90+ chars>AA  (regex exige >=90 chars ANTES do AA final)
// Esperado: 1+ achados com categoria "secret-exposto"

const ANTHROPIC_API_KEY =
  "sk-ant-api03-abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyzabAA";

async function gerarTexto(prompt) {
  const resposta = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "claude-opus-4-5",
      max_tokens: 1024,
      messages: [{ role: "user", content: prompt }],
    }),
  });

  const dados = await resposta.json();
  return dados.content[0].text;
}

module.exports = { gerarTexto };
