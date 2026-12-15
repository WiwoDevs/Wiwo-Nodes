/**
 * Criticidad con IA (reporte del usuario, diciembre 2026): «No están las bases legales en el enlace
 * que aparece en el perfil» salía «Crítico · legal». Las frases comunes ya no disparan la palabra, y
 * la IA en sombra, que lee el mensaje completo, confirma o descarta el crítico.
 */
import { describe, expect, it } from "vitest";
import { classifyInteractions } from "../../server/ai-classifier.js";
import type { AiProvider } from "../../server/ai-provider.js";
import { needsShadowTriage, toAiTriage } from "../../server/ai-shadow-triage.js";
import { criticalTriggerOf } from "../../server/critical-triggers.js";
import { criticalReasonOf, themeOf } from "../../server/smart-display.js";
import type { Interaction } from "../../server/types.js";

function inbound(text: string, extra: Partial<Interaction> = {}): Interaction {
  return {
    id: "c1", brandId: "b1", channel: "instagram", type: "dm", direction: "inbound", status: "pending",
    text, customerName: "Cliente", customerHandle: "cliente", createdAt: "2026-12-14T23:05:00.000Z",
    category: "otro", sentiment: "neutral", confidence: 0.5, version: 1, source: "metricool",
    ...extra,
  } as Interaction;
}

const ai = (critico: boolean | undefined, confianza: number, extra = {}) => ({
  categoria: "consulta_general", tonalidad: "neutral", esCasoSac: true, requiereDerivacion: false, sensible: false,
  ruido: "ninguno", confianza, clasificadoEn: "2026-12-15T12:00:00.000Z", proveedor: "test", modelo: "test",
  promptVersion: "sac-triage-v4", ...(critico === undefined ? {} : { critico }), ...extra,
}) as Interaction["aiTriage"];

describe("palabras gatillo en frases comunes", () => {
  it("«bases legales» o «aviso legal» no son críticos", () => {
    expect(criticalTriggerOf("No estan las bases legales en el enlace que aparece en el perfil, me manda a maps")).toBeUndefined();
    expect(criticalTriggerOf("¿Dónde está el aviso legal del sorteo?")).toBeUndefined();
    expect(criticalReasonOf(inbound("No estan las bases legales en el enlace"))).toBeUndefined();
    expect(themeOf(inbound("No estan las bases legales en el enlace"))).not.toBe("sensible");
  });

  it("una amenaza legal real sigue siendo crítica", () => {
    expect(criticalTriggerOf("Voy a tomar acciones legales si no me devuelven el dinero")).toBe("legal");
    expect(criticalTriggerOf("Los voy a demandar")).toBe("demanda");
  });
});

describe("la IA confirma o descarta el crítico", () => {
  const legal = "Según la ley tengo 6 meses de garantía y me dicen que no corresponde";

  it("sin opinión de la IA deciden las palabras", () => {
    expect(criticalReasonOf(inbound(legal))).toBe("ley");
    expect(criticalReasonOf(inbound(legal, { aiTriage: ai(undefined, 0.95) }))).toBe("ley");
  });

  it("la IA segura de que no es crítico quita la palabra gatillo", () => {
    const item = inbound(legal, { aiTriage: ai(false, 0.85) });
    expect(criticalReasonOf(item)).toBeUndefined();
    expect(themeOf(item)).not.toBe("sensible");
    // Con poca confianza, la palabra se mantiene.
    expect(criticalReasonOf(inbound(legal, { aiTriage: ai(false, 0.5) }))).toBe("ley");
  });

  it("la IA segura de que es crítico lo marca aunque no haya palabra", () => {
    const text = "Si no me responden hoy subo todo a TikTok con sus nombres";
    expect(criticalReasonOf(inbound(text))).toBeUndefined();
    expect(criticalReasonOf(inbound(text, { aiTriage: ai(true, 0.9, { motivoCritico: "amenaza de exponer" }) }))).toBe("amenaza de exponer");
    expect(criticalReasonOf(inbound(text, { aiTriage: ai(true, 0.6) }))).toBeUndefined();
    expect(criticalReasonOf(inbound(text, { aiTriage: ai(true, 0.95, { ruido: "spam_promocional" }) }))).toBeUndefined();
  });

  it("lo respondido o resuelto nunca es crítico", () => {
    expect(criticalReasonOf(inbound("Los voy a demandar", { status: "replied" }))).toBeUndefined();
  });

  it("un crítico abierto clasificado antes de v4 vuelve a la IA", () => {
    const old = ai(undefined, 0.9, { promptVersion: "sac-triage-v3" });
    expect(needsShadowTriage(inbound(legal, { aiTriage: old }))).toBe(true);
    expect(needsShadowTriage(inbound("Hola, ¿tienen talla 40?", { aiTriage: old }))).toBe(false);
    expect(needsShadowTriage(inbound(legal, { aiTriage: ai(false, 0.9) }))).toBe(false);
  });
});

describe("el clasificador devuelve la opinión de criticidad", () => {
  it("guarda critico y motivoCritico, y el motivo solo cuando es crítico", async () => {
    const provider: AiProvider = {
      name: "test", model: "test",
      completeJson: async () => ({
        json: { results: [
          { id: "a", categoria: "reclamo", tonalidad: "negative", esCasoSac: true, requiereDerivacion: false, sensible: true, motivoSensible: "legal", ruido: "ninguno", critico: true, motivoCritico: "amenaza de demanda", confianza: 0.9 },
          { id: "b", categoria: "consulta_general", tonalidad: "neutral", esCasoSac: true, requiereDerivacion: false, sensible: false, motivoSensible: "ninguno", ruido: "ninguno", critico: false, motivoCritico: "", confianza: 0.9 },
        ] },
        usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 },
      }),
    } as unknown as AiProvider;
    const outcomes = await classifyInteractions([inbound("Los voy a demandar", { id: "a" }), inbound("bases legales", { id: "b" })], { provider });
    expect(outcomes[0]).toMatchObject({ critico: true, motivoCritico: "amenaza de demanda" });
    expect(outcomes[1]!.critico).toBe(false);
    expect(outcomes[1]!.motivoCritico).toBeUndefined();
    expect(toAiTriage(outcomes[0]!, provider, "2026-12-15T12:00:00.000Z")).toMatchObject({ critico: true, motivoCritico: "amenaza de demanda", promptVersion: "sac-triage-v4" });
  });
});
