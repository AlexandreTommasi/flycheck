// CENÁRIO POSITIVO: chave OpenAI hardcoded no formato real
// Formato: sk-<20 chars>T3BlbkFJ<20 chars>  (T3BlbkFJ = "OpenAI" em base64)
// Esperado: 1+ achados com categoria "secret-exposto"

const OPENAI_API_KEY = "sk-abcdefghijklmnopqrstT3BlbkFJabcdefghijklmnopqrst";

async function gerarTexto(prompt) {
  const resposta = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${OPENAI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-4o",
      messages: [{ role: "user", content: prompt }],
    }),
  });

  const dados = await resposta.json();
  return dados.choices[0].message.content;
}

module.exports = { gerarTexto };
