import { describe, expect, it } from "vitest";
import { maskSecrets, SECRET_PLACEHOLDER } from "./maskSecrets";

describe("maskSecrets", () => {
  it("masks an Anthropic API key", () => {
    const text = "A chave sk-ant-api03-AbCdEf1234567890GhIjKlMnOpQrSt está no código.";
    const masked = maskSecrets(text);

    expect(masked).not.toContain("sk-ant-api03");
    expect(masked).toContain(SECRET_PLACEHOLDER);
    expect(masked).toContain("está no código.");
  });

  it("masks an OpenAI API key", () => {
    const masked = maskSecrets("apiKey = sk-proj1234567890abcdefghijKLMNOP");

    expect(masked).not.toContain("sk-proj1234567890");
    expect(masked).toContain(SECRET_PLACEHOLDER);
  });

  it("masks a Google/Gemini API key", () => {
    const key = `AIzaSy${"A".repeat(33)}`;
    const masked = maskSecrets(`const gemini = "${key}";`);

    expect(masked).not.toContain(key);
    expect(masked).toBe(`const gemini = "${SECRET_PLACEHOLDER}";`);
  });

  it("masks a Slack token", () => {
    const masked = maskSecrets("xoxb-123456789012-abcdefghijklmnop");

    expect(masked).not.toContain("xoxb-1234");
    expect(masked).toBe(SECRET_PLACEHOLDER);
  });

  it("masks a long high-entropy blob", () => {
    const blob = "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0";
    const masked = maskSecrets(`token recebido: ${blob}`);

    expect(masked).not.toContain(blob);
    expect(masked).toContain(SECRET_PLACEHOLDER);
  });

  it("masks only the value of a quoted secret assignment, keeping the surrounding text", () => {
    const masked = maskSecrets('O problema é que password: "hunter2000" está exposto.');

    expect(masked).not.toContain("hunter2000");
    expect(masked).toContain("password:");
    expect(masked).toContain("está exposto.");
  });

  it("masks a bearer token but keeps the header name", () => {
    const masked = maskSecrets("Authorization: Bearer abcDEF123456ghiJKL");

    expect(masked).not.toContain("abcDEF123456ghiJKL");
    expect(masked).toContain("Bearer");
  });

  it("leaves ordinary prose and short code untouched", () => {
    const text =
      "O código usa eval(userInput) na linha 12, o que permite execução arbitrária. " +
      "Troque por JSON.parse(userInput) e valide o resultado.";

    expect(maskSecrets(text)).toBe(text);
  });

  it("does not mangle normal identifiers or file paths", () => {
    const text = "Veja generateFindingId em packages/core/src/types.ts, linha 24.";

    expect(maskSecrets(text)).toBe(text);
  });

  it("masks every occurrence, not just the first", () => {
    const masked = maskSecrets(
      "primeira sk-ant-api03-1111111111111111 e segunda sk-ant-api03-2222222222222222"
    );

    expect(masked).not.toContain("1111111111111111");
    expect(masked).not.toContain("2222222222222222");
    expect(masked.match(/\[SEGREDO OCULTADO\]/g)).toHaveLength(2);
  });
});
