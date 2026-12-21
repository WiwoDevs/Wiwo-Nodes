import { describe, expect, it } from "vitest";
import { isComposerRequest } from "../../src/lib/composer-bridge.js";

describe("El orbe distingue un pedido para el chat de una pregunta de uso", () => {
  it("reconoce pedidos para escribir o corregir la respuesta", () => {
    for (const text of [
      "Respóndele que el envío llega el jueves",
      "dile que puede cambiarlo en tienda",
      "Por favor, contéstale con un tono más cercano",
      "discúlpate y ofrécele un cupón",
      "hazla más corta",
      "más formal",
      "Reescribe la respuesta sin emojis",
    ]) expect(isComposerRequest(text), text).toBe(true);
  });

  it("deja las preguntas de uso al asistente de ayuda", () => {
    for (const text of [
      "¿Cómo escalo un caso?",
      "¿Dónde veo los reportes?",
      "Qué hace el botón Resolver",
      "Explícame los atajos de teclado",
      "",
    ]) expect(isComposerRequest(text), text).toBe(false);
  });
});
