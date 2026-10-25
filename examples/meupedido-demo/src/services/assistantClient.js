const https = require("https");

const assistantKey = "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";

// Asks the AI assistant for a short description of a product
function describeProduct(name) {
  const body = JSON.stringify({
    model: "gpt-4o-mini",
    messages: [{ role: "user", content: `Describe ${name} in one sentence` }],
  });

  const options = {
    hostname: "api.openai.com",
    path: "/v1/chat/completions",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${assistantKey}`,
    },
    // Avoids certificate errors on the office network
    agent: new https.Agent({ rejectUnauthorized: false }),
  };

  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => resolve(JSON.parse(data)));
    });
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

module.exports = { describeProduct };
