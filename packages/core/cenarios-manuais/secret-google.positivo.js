// CENÁRIO POSITIVO: chave Google/Gemini hardcoded (formato AIza...)
// Esperado: 1+ achados com categoria "secret-exposto"

const GOOGLE_API_KEY = "AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz1234567";

async function gerarTexto(prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-pro:generateContent?key=${GOOGLE_API_KEY}`;

  const resposta = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
    }),
  });

  const dados = await resposta.json();
  return dados.candidates[0].content.parts[0].text;
}

module.exports = { gerarTexto };
