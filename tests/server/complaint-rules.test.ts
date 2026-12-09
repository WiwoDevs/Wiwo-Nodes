/**
 * Reclamos por reglas (reporte del usuario, diciembre 2026): «Los molesto para hacerles una
 * consulta sobre un cargador» quedaba como Reclamo, Alta y Revisión humana porque «molest»
 * contaba como enojo. Las fórmulas de cortesía ya no cuentan; el enojo real sí.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type SacFlowApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { createRepository } from "../../server/repository-factory.js";
import { processSacInteractions, ruleWouldMarkNegative, soundsNegative } from "../../server/sac-automation.js";
import { createDemoStore } from "../../server/seed.js";
import { isComplaintText, themeOf } from "../../server/smart-display.js";
import type { Interaction } from "../../server/types.js";

const directories: string[] = [];
const apps: SacFlowApp[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function inbound(text: string, extra: Partial<Interaction> = {}): Interaction {
  const store = createDemoStore(new Date("2026-12-01T12:00:00.000Z"));
  const base = store.interactions.find((item) => item.direction === "inbound")!;
  return { ...base, id: `t-${Math.random()}`, text, category: "sin_clasificar", sentiment: "neutral", audit: [], ...extra };
}

describe("tono negativo por reglas", () => {
  it("no toma la cortesía como enojo", () => {
    for (const text of [
      "Estimados, buenas tardes! Los molesto para hacerles una consulta sobre un cargador",
      "Disculpe la molestia, ¿tienen la talla 40?",
      "Perdón por las molestias, quería saber el horario",
      "Sin ánimo de molestar, ¿me pueden indicar el precio?",
      "Si no es molestia, ¿me envían el catálogo?",
      "Hola, te molesto con una pregunta",
      "Lamento la molestia, ¿hacen envíos a regiones?",
    ]) {
      expect(soundsNegative(text), text).toBe(false);
    }
  });

  it("sigue marcando el enojo y los reclamos reales", () => {
    for (const text of [
      "Estoy muy molesta, nadie me responde",
      "Me molesta que no contesten",
      "Qué molestia, el producto llegó roto",
      "Pésimo servicio",
      "Quiero hacer un reclamo",
      "No me llegó el pedido",
    ]) {
      expect(soundsNegative(text), text).toBe(true);
    }
  });

  it("el protocolo deja neutral la consulta cortés y negativa la queja", () => {
    const store = createDemoStore(new Date("2026-12-01T12:00:00.000Z"));
    const polite = inbound("Estimados, buenas tardes! Los molesto para hacerles una consulta sobre un cargador");
    const angry = inbound("Estoy molesto, el cargador no funciona");
    store.interactions.push(polite, angry);
    processSacInteractions(store, [polite.id, angry.id]);
    expect(polite.sentiment).toBe("neutral");
    expect(themeOf(polite)).not.toBe("reclamo");
    expect(angry.sentiment).toBe("negative");
    expect(themeOf(angry)).toBe("reclamo");
  });

  it("«días hábiles» solo es reclamo cuando ya pasaron", () => {
    expect(isComplaintText("¿Cuántos días hábiles demora el despacho?")).toBe(false);
    expect(isComplaintText("Ya pasaron 10 días hábiles y nada")).toBe(true);
    expect(isComplaintText("Llevo más de 5 días hábiles esperando")).toBe(true);
  });
});

describe("corrección de lo ya marcado", () => {
  it("devuelve a neutral al arrancar lo que una regla anterior marcó negativo", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "sac-flow-complaint-"));
    directories.push(directory);
    const config = loadConfig({
      METRICOOL_MODE: "demo",
      SAC_FLOW_DATA_FILE: path.join(directory, "store.json"),
      SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY: "test-automation-credentials-key-32-chars",
    }, directory);
    const repository = createRepository(config);
    await repository.initialize();
    const classified = [{ id: "a1", at: "2026-12-01T12:00:00.000Z", action: "classified" as const, actor: "workflow", detail: "" }];
    const wrong = inbound("Los molesto para hacerles una consulta sobre un cargador", { id: "cortes", sentiment: "negative", audit: classified });
    const real = inbound("Estoy molesto, nadie responde", { id: "enojo", sentiment: "negative", audit: classified });
    const manual = inbound("Consulta normal", { id: "sin-protocolo", sentiment: "negative" });
    await repository.mutate((store) => { store.interactions.push(wrong, real, manual); });

    const app = await buildApp({ config, repository });
    apps.push(app);
    const after = await repository.snapshot();
    const byId = new Map(after.interactions.map((item) => [item.id, item]));
    expect(byId.get("cortes")?.sentiment).toBe("neutral");
    expect(byId.get("enojo")?.sentiment).toBe("negative");
    // Sin auditoría del protocolo no se toca: no fue una regla la que lo marcó.
    expect(byId.get("sin-protocolo")?.sentiment).toBe("negative");
    expect(ruleWouldMarkNegative(byId.get("cortes")!)).toBe(false);
  });
});

describe("la IA en sombra agrega o corrige el tema Reclamo", () => {
  const ai = (categoria: string, tonalidad: "positive" | "neutral" | "negative", confianza: number, extra = {}) => ({
    categoria, tonalidad, esCasoSac: true, requiereDerivacion: false, sensible: false, confianza,
    clasificadoEn: "2026-12-01T12:00:00.000Z", proveedor: "test", modelo: "test", promptVersion: "sac-triage-v3", ...extra,
  }) as Interaction["aiTriage"];

  it("agrega Reclamo cuando la IA lo ve y las reglas no", () => {
    const item = inbound("Compré el cargador hace un mes y dejó de cargar, quiero una solución", { aiTriage: ai("reclamo", "negative", 0.9) });
    expect(themeOf(item)).toBe("reclamo");
  });

  it("corrige Reclamo cuando la IA está segura de que es una consulta", () => {
    const item = inbound("¿Cómo pido un reembolso si me arrepiento?", { aiTriage: ai("postventa", "neutral", 0.92) });
    expect(themeOf({ ...item, aiTriage: undefined })).toBe("reclamo");
    expect(themeOf(item)).toBe("general");
  });

  it("con poca confianza, ruido o reseñas decide la regla", () => {
    expect(themeOf(inbound("Pésimo servicio", { aiTriage: ai("consulta_general", "neutral", 0.6) }))).toBe("reclamo");
    expect(themeOf(inbound("Hola, quería saber el precio", { aiTriage: ai("reclamo", "negative", 0.5) }))).not.toBe("reclamo");
    expect(themeOf(inbound("Pésimo servicio", { aiTriage: ai("no_aplica", "neutral", 0.95, { ruido: "spam_promocional" }) }))).toBe("reclamo");
    expect(themeOf(inbound("Malo", { type: "review", sentiment: "negative", aiTriage: ai("consulta_general", "neutral", 0.95) }))).toBe("reclamo");
  });

  it("nunca quita lo crítico ni lo sensible", () => {
    expect(themeOf(inbound("Los voy a demandar", { aiTriage: ai("consulta_general", "neutral", 0.99) }))).not.toBe("general");
    expect(themeOf(inbound("Me cobraron dos veces", { category: "pago", aiTriage: ai("consulta_general", "neutral", 0.99) }))).toBe("sensible");
  });
});
