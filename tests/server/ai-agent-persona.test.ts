/**
 * «Ajustar con IA» la personalidad del Asistente IA: la IA lee cómo responde el equipo a esa marca
 * (nunca lo que escribió la IA, ni plantillas repetidas, ni planillas), con nombres y datos
 * enmascarados, y propone tono, trato, emojis, saludo, despedida y palabras a evitar sin guardar nada.
 * Datos ficticios; el proveedor es falso.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defaultAgent } from "../../server/ai-agent.js";
import {
  anonymizeReply,
  brandPostTexts,
  personaStats,
  suggestAgentPersona,
  teamReplies,
} from "../../server/ai-agent-persona.js";
import { BYTEPLUS_DEFAULT_MODEL, type AiJsonRequest, type AiProvider } from "../../server/ai-provider.js";
import { buildApp, type SacFlowApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import type { Brand, Interaction } from "../../server/types.js";

const apps: SacFlowApp[] = [];
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

let counter = 0;
function item(extra: Partial<Interaction>): Interaction {
  counter += 1;
  const at = extra.createdAt ?? new Date(Date.UTC(2026, 10, 1, 12, counter)).toISOString();
  return {
    id: `i-${counter}`,
    externalId: `e-${counter}`,
    brandId: "b",
    accountId: "a",
    channel: "instagram",
    type: "dm",
    direction: "inbound",
    customerName: "Camila Rojas",
    customerHandle: "cami.rojas",
    text: "Hola, ¿tienen la talla 40?",
    category: "consulta",
    sentiment: "neutral",
    confidence: 0.5,
    status: "replied",
    createdAt: at,
    updatedAt: at,
    version: 1,
    audit: [],
    ...extra,
  } as Interaction;
}

const brand = { id: "b", name: "Marca Ficticia", sacPolicy: undefined } as unknown as Brand;

function provider(json: Record<string, unknown>) {
  const requests: AiJsonRequest[] = [];
  const fake: AiProvider = {
    name: "byteplus",
    model: BYTEPLUS_DEFAULT_MODEL,
    async completeJson(request) {
      requests.push(request);
      return { model: BYTEPLUS_DEFAULT_MODEL, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 }, json };
    },
  };
  return { fake, requests };
}

describe("Lo que lee la IA", () => {
  it("cambia el nombre y el usuario del cliente por {nombre} y enmascara sus datos", () => {
    const text = anonymizeReply("¡Hola Camila! Escríbenos a ventas@marca.cl o al +56 9 1234 5678, @cami.rojas 😊", { customerName: "Camila Rojas", customerHandle: "cami.rojas" });
    expect(text).toContain("¡Hola {nombre}!");
    expect(text).not.toMatch(/Camila|cami\.rojas|ventas@marca\.cl|1234 5678/);
  });

  it("solo toma respuestas del equipo: sin la IA, sin plantillas repetidas ni planillas", () => {
    const template = "¡Gracias por escribirnos! Te responderemos pronto.";
    const replies = teamReplies([
      item({ responseText: "¡Hola Camila! Sí, la tenemos en tienda 😊" }),
      item({ responseText: "Hola, te cuento que el despacho tarda 3 días hábiles." }),
      item({ responseText: "Respuesta escrita por la IA para el cliente.", metricoolRef: { aiAgent: { repliedAt: "2026-11-01T12:00:00.000Z" } } } as Partial<Interaction>),
      item({ direction: "outbound", text: template }),
      item({ direction: "outbound", text: template }),
      item({ direction: "outbound", text: template }),
      item({ responseText: "Respuesta de una planilla importada a mano.", source: "planilla" } as Partial<Interaction>),
      item({ responseText: "ok" }),
    ]);
    expect(replies).toHaveLength(2);
    expect(replies[0]).toContain("despacho");
    expect(replies.join(" ")).not.toMatch(/IA para el cliente|Gracias por escribirnos|planilla|Camila/);
  });

  it("calcula trato, emojis y largo habitual", () => {
    const stats = personaStats(["Hola {nombre}, te cuento que sí 😊", "Puedes escribirnos por aquí", "Estimada, le informamos que no"], ["Post"]);
    expect(stats).toMatchObject({ replies: 3, posts: 1, emojiShare: 33, tu: 2, usted: 1 });
    expect(stats.medianWords).toBeGreaterThan(0);
  });

  it("toma el texto de las publicaciones una vez por post", () => {
    const posts = brandPostTexts([
      item({ type: "comment", metricoolRef: { post: { id: "p1", text: "Nueva colección de invierno ❄️" } } } as Partial<Interaction>),
      item({ type: "comment", metricoolRef: { post: { id: "p1", text: "Nueva colección de invierno ❄️" } } } as Partial<Interaction>),
    ]);
    expect(posts).toEqual(["Nueva colección de invierno ❄️"]);
  });
});

describe("Propuesta de personalidad", () => {
  const interactions = [
    item({ responseText: "¡Hola Camila! Sí, la tenemos en tienda 😊 ¿Te la reservo?" }),
    item({ responseText: "Hola, te cuento que el despacho tarda 3 días hábiles 🚚" }),
    item({ responseText: "¡Hola! Puedes cambiarla en cualquier tienda con tu boleta." }),
  ];

  it("propone con lo que hace el equipo y descarta campos con datos personales", async () => {
    const { fake, requests } = provider({
      tono: "Cercano y alegre; respuestas claras de 1 a 2 frases.",
      trato: "tu",
      emojis: true,
      saludo: "¡Hola! Te saluda el equipo de Marca Ficticia 👋",
      despedida: "Escríbenos a ventas@marca.cl",
      nunca_decir: ["Garantizado", "garantizado", "gratis"],
      razones: ["El equipo trata de tú en 3 de 3 respuestas."],
    });
    const suggestion = await suggestAgentPersona({ brand, agent: defaultAgent({ id: "b" }), interactions }, fake);
    expect(suggestion).toMatchObject({ tone: expect.stringContaining("claras"), formality: "tu", emojis: true, signOff: "", neverSay: ["garantizado", "gratis"] });
    expect(suggestion.greeting).toContain("Te saluda");
    expect(suggestion.stats.replies).toBe(3);
    // A la IA nunca le llega el nombre del cliente.
    expect(requests[0]!.user).not.toContain("Camila");
    expect(requests[0]!.user).toContain("{nombre}");
  });

  it("sin respuestas ni información de la marca no inventa una personalidad", async () => {
    const { fake, requests } = provider({});
    await expect(suggestAgentPersona({ brand, agent: defaultAgent({ id: "b" }), interactions: [] }, fake))
      .rejects.toMatchObject({ code: "PERSONA_NO_DATA" });
    expect(requests).toHaveLength(0);
  });
});

describe("POST /api/brands/:brandId/ai-agent/persona-suggest", () => {
  const headers = (role: "viewer" | "agent" | "supervisor") => ({
    "x-sac-user-id": `user-${role}`,
    "x-sac-user-name": `Usuario ${role}`,
    "x-sac-tenant-id": "tenant-test",
    "x-sac-role": role,
    "x-sac-brand-ids": "*",
  });

  async function makeApp(extra: Record<string, string>, ai?: AiProvider) {
    const directory = await mkdtemp(path.join(os.tmpdir(), "sac-flow-persona-"));
    directories.push(directory);
    const config = loadConfig({
      METRICOOL_MODE: "demo",
      SAC_FLOW_DATA_FILE: path.join(directory, "store.json"),
      SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY: "test-automation-credentials-key-32-chars",
      SAC_FLOW_TRUST_ACTOR_HEADERS: "true",
      ...extra,
    }, directory);
    const app = await buildApp({ config, ...(ai ? { aiProvider: ai } : {}) });
    apps.push(app);
    return app;
  }

  const body = () => {
    const { brandId: _brandId, enabledAt: _enabledAt, ...agent } = defaultAgent({ id: "brand-01" });
    return { agent };
  };

  it("un supervisor recibe la propuesta sin que se guarde nada; un agente no puede", async () => {
    const { fake } = provider({ tono: "Cercano y claro; respuestas breves.", trato: "tu", emojis: false, saludo: "", despedida: "", nunca_decir: [], razones: [] });
    const app = await makeApp({ SAC_FLOW_AI_BRAND_IDS: "*" }, fake);
    const before = await app.inject({ method: "GET", url: "/api/ai-agents", headers: headers("supervisor") });
    const response = await app.inject({ method: "POST", url: "/api/brands/brand-01/ai-agent/persona-suggest", headers: headers("supervisor"), payload: body() });
    expect(response.statusCode).toBe(200);
    expect(response.json().data.tone).toContain("Cercano");
    expect(response.json().meta.externalWrites).toBe(false);
    const after = await app.inject({ method: "GET", url: "/api/ai-agents", headers: headers("supervisor") });
    expect(after.json()).toEqual(before.json());
    const tooSoon = await app.inject({ method: "POST", url: "/api/brands/brand-01/ai-agent/persona-suggest", headers: headers("supervisor"), payload: body() });
    expect(tooSoon.statusCode).toBe(429);
    // Los agentes usan Operación SAC (diciembre 2026); un lector no.
    const viewer = await app.inject({ method: "POST", url: "/api/brands/brand-01/ai-agent/persona-suggest", headers: headers("viewer"), payload: body() });
    expect(viewer.statusCode).toBe(403);
  });

  it("sin IA en el servidor responde que no está configurada", async () => {
    const app = await makeApp({});
    const response = await app.inject({ method: "POST", url: "/api/brands/brand-01/ai-agent/persona-suggest", headers: headers("supervisor"), payload: body() });
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe("AI_DISABLED");
  });
});
