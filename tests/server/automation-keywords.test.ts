import { describe, expect, it } from "vitest";
import { KEYWORDS_MAX, keywordsProblem, parseKeywords } from "../../src/lib/automation-keywords";
import { brandAutomationsSchema } from "../../server/schemas.js";

const accepted = (keywords: string[]) => brandAutomationsSchema.safeParse({
  automations: [{ id: "a", name: "Horario", active: true, surface: "dm", channels: ["instagram"], keywords, action: "text", instruction: "", text: "Abrimos a las 10" }],
}).success;

describe("palabras clave de las automatizaciones", () => {
  it("acepta comas, líneas y listas pegadas con viñetas, sin repetir", () => {
    expect(parseKeywords("horario, abren;Horario")).toEqual(["horario", "abren"]);
    expect(parseKeywords("- A qué hora abren\n- ¿Ya están abiertos?\r\n• atienden")).toEqual(["A qué hora abren", "Ya están abiertos", "atienden"]);
    expect(parseKeywords(" , \n - ")).toEqual([]);
  });

  it("avisa lo mismo que rechaza el servidor", () => {
    const cases = [["horario"], [], ["a".repeat(60)], ["a".repeat(61)], Array.from({ length: KEYWORDS_MAX }, (_, i) => `k${i}`), Array.from({ length: KEYWORDS_MAX + 1 }, (_, i) => `k${i}`)];
    for (const keywords of cases) expect(keywordsProblem(keywords) === null).toBe(accepted(keywords));
    expect(keywordsProblem(["Analiza el mensaje del usuario y clasifícalo en una de las siguientes intenciones"])).toContain("Analiza el mensaje");
  });
});
