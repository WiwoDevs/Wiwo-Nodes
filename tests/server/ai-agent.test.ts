/**
 * Asistente IA por marca: personalidad, quién lo ajusta, cuándo pasa la conversación a una persona
 * y el modo práctica (sin envíos automáticos permitidos en el servidor). Datos ficticios.
 */
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type SacFlowApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { agentCandidates, currentDateText, defaultAgent, wantsHuman } from "../../server/ai-agent.js";
import { BYTEPLUS_DEFAULT_MODEL, type AiProvider } from "../../server/ai-provider.js";
import type { BrandAiAgent, Interaction } from "../../server/types.js";

const apps: SacFlowApp[] = [];
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function headers(role: "agent" | "supervisor") {
  return {
    "x-sac-user-id": `user-${role}`,
    "x-sac-user-name": `Usuario ${role}`,
    "x-sac-tenant-id": "tenant-test",
    "x-sac-role": role,
    "x-sac-brand-ids": "*",
  };
}

function agentProvider(texto = "¡Hola! Sí, tenemos la talla 42 en tienda. ¿Te ayudo con algo más?") {
  const calls: string[] = [];
  const provider: AiProvider = {
    name: "byteplus",
    model: BYTEPLUS_DEFAULT_MODEL,
    async completeJson(request) {
      calls.push(request.user);
      return {
        model: BYTEPLUS_DEFAULT_MODEL,
        usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0 },
        json: { texto, fuentesQa: [], usaConocimiento: true, sinRespuesta: false, requiereHumano: false, motivo: "Conocimiento de la marca." },
      };
    },
  };
  return { provider, calls };
}

async function makeApp(provider: AiProvider) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "sac-flow-ai-agent-"));
  directories.push(directory);
  const config = loadConfig({
    METRICOOL_MODE: "demo",
    SAC_FLOW_DATA_FILE: path.join(directory, "store.json"),
    SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY: "test-automation-credentials-key-32-chars",
    SAC_FLOW_TRUST_ACTOR_HEADERS: "true",
    SAC_FLOW_AI_BRAND_IDS: "*",
  }, directory);
  const app = await buildApp({ config, aiProvider: provider });
  apps.push(app);
  return app;
}

function agentBody(overrides: Partial<BrandAiAgent> = {}) {
  const base = defaultAgent({ id: "brand-01" });
  const { brandId: _brandId, ...rest } = { ...base, ...overrides };
  return {
    ...rest,
    persona: { ...base.persona, name: "Sofi", tone: "cercano y juvenil", knowledge: "Tenemos tallas 36 a 44 en tienda.", ...(overrides.persona ?? {}) },
  };
}

async function addCustomerMessage(app: SacFlowApp, text: string): Promise<Interaction> {
  const store = await app.sacFlow.repository.snapshot();
  const template = store.interactions.find((item) => item.brandId === "brand-01" && item.direction === "inbound" && item.type === "dm" && item.channel === "instagram")!;
  const conversationId = `conv-${randomUUID()}`;
  const now = new Date().toISOString();
  const interaction: Interaction = {
    ...structuredClone(template),
    id: randomUUID(),
    externalId: `test-${randomUUID()}`,
    text,
    status: "new",
    createdAt: now,
    updatedAt: now,
    version: 1,
    assignedTo: undefined,
    sentiment: "neutral",
    category: "consulta",
    aiTriage: undefined,
    statusReason: undefined,
    audit: [],
    metricoolRef: { conversationId, recipient: conversationId, actorId: conversationId },
  };
  await app.sacFlow.repository.insertInteractions([interaction]);
  return interaction;
}

describe("asistente IA por marca", () => {
  it("le dice a la IA qué día y hora es en Chile", () => {
    expect(currentDateText({}, new Date("2026-11-30T15:00:00.000Z"))).toMatch(/^lunes, 30 de noviembre de 2026.*12:00 \(America\/Santiago\)$/);
  });

  it("reconoce cuando el cliente pide una persona", () => {
    expect(wantsHuman("Quiero hablar con una persona real por favor")).toBe(true);
    expect(wantsHuman("me pueden pasar con un ejecutivo?")).toBe(true);
    expect(wantsHuman("¿Eres un bot?")).toBe(true);
    expect(wantsHuman("Necesito hablar con Recursos Humanos", ["recursos humanos"])).toBe(true);
    expect(wantsHuman("Hola, ¿tienen la talla 42?")).toBe(false);
  });

  it("solo atiende lo nuevo desde que se encendió, sin traspasos ni respuestas de una persona", () => {
    const now = Date.parse("2026-11-30T15:00:00.000Z");
    const agent: BrandAiAgent = { ...defaultAgent({ id: "b" }), enabled: true, enabledAt: "2026-11-30T12:00:00.000Z" };
    const message = (id: string, createdAt: string, extra: Partial<Interaction> = {}): Interaction => ({
      id,
      externalId: id,
      brandId: "b",
      accountId: "a",
      channel: "instagram",
      type: "dm",
      direction: "inbound",
      customerName: "Cliente",
      customerHandle: id,
      text: "Hola",
      category: "consulta",
      sentiment: "neutral",
      confidence: 0.5,
      status: "new",
      createdAt,
      updatedAt: createdAt,
      version: 1,
      internalNotes: [],
      audit: [],
      metricoolRef: { conversationId: id, recipient: id, actorId: id },
      ...extra,
    } as Interaction);
    const fresh = message("nuevo", "2026-11-30T14:00:00.000Z");
    const beforeEnabling = message("antes", "2026-11-30T11:00:00.000Z");
    const handedOff = message("traspaso", "2026-11-30T14:30:00.000Z", { metricoolRef: { conversationId: "traspaso", aiAgent: { handoffAt: "2026-11-30T14:31:00.000Z" } } });
    const comment = message("comentario", "2026-11-30T14:00:00.000Z", { type: "comment" });
    const whatsapp = message("wa", "2026-11-30T14:00:00.000Z", { channel: "whatsapp" });
    const humanReplied = message("persona", "2026-11-30T14:00:00.000Z", {
      audit: [{ id: "x", at: "2026-11-30T14:10:00.000Z", action: "reply_sent", actor: "agent", detail: "" }],
    });
    const candidates = agentCandidates(agent, [fresh, beforeEnabling, handedOff, comment, whatsapp, humanReplied], now);
    expect(candidates.map((item) => item.id)).toEqual(["nuevo"]);
    expect(agentCandidates({ ...agent, enabled: false }, [fresh], now)).toEqual([]);
  });

  it("lo ajustan supervisores y admins, y sin envíos permitidos deja escrito lo que respondería", async () => {
    const { provider, calls } = agentProvider();
    const app = await makeApp(provider);

    const forbidden = await app.inject({ method: "PUT", url: "/api/brands/brand-01/ai-agent", headers: headers("agent"), payload: agentBody({ enabled: true }) });
    expect(forbidden.statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/api/ai-agents", headers: headers("agent") })).statusCode).toBe(403);

    const saved = await app.inject({ method: "PUT", url: "/api/brands/brand-01/ai-agent", headers: headers("supervisor"), payload: agentBody({ enabled: true }) });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data.agent).toMatchObject({ brandId: "brand-01", enabled: true, updatedBy: "Usuario supervisor" });
    expect(saved.json().data.agent.enabledAt).toBeTruthy();
    expect(saved.json().data.sendsAllowed).toBe(false);

    const listed = (await app.inject({ method: "GET", url: "/api/ai-agents", headers: headers("supervisor") })).json().data;
    expect(listed.agents.find((item: { agent: { brandId: string } }) => item.agent.brandId === "brand-01").agent.persona.name).toBe("Sofi");

    // Probar con un mensaje de ejemplo (sin guardar ni enviar nada).
    const preview = await app.inject({ method: "POST", url: "/api/brands/brand-01/ai-agent/preview", headers: headers("supervisor"), payload: { message: "¿Tienen talla 42?", agent: agentBody() } });
    expect(preview.json().data).toMatchObject({ action: "reply" });
    expect(calls.at(-1)).toContain("Sofi");
    expect(calls.at(-1)).toContain("fecha_y_hora_actual");
    const previewHuman = await app.inject({ method: "POST", url: "/api/brands/brand-01/ai-agent/preview", headers: headers("supervisor"), payload: { message: "quiero hablar con una persona real", agent: agentBody() } });
    expect(previewHuman.json().data).toMatchObject({ action: "handoff" });

    // Mensajes nuevos: uno se respondería; el otro pide una persona.
    const question = await addCustomerMessage(app, "Hola, ¿tienen la talla 42?");
    const human = await addCustomerMessage(app, "Quiero hablar con una persona real");
    const result = await app.sacFlow.aiAgent!.runOnce();
    expect(result.practiced).toBe(2);
    const answered = await app.sacFlow.repository.findInteraction(question.id);
    expect(answered?.metricoolRef?.aiAgent).toMatchObject({ practiceText: expect.stringContaining("talla 42"), personaName: "Sofi" });
    expect(answered?.status).toBe("new");
    const handedOff = await app.sacFlow.repository.findInteraction(human.id);
    expect(handedOff?.metricoolRef?.aiAgent).toMatchObject({ handoffReason: "Pidió hablar con una persona." });
    // Ya atendidos: la siguiente pasada no vuelve sobre ellos.
    expect((await app.sacFlow.aiAgent!.runOnce()).practiced).toBe(0);
  });

  it("solo el servicio interno puede enviar como asistente", async () => {
    const { provider } = agentProvider();
    const app = await makeApp(provider);
    await app.inject({ method: "PUT", url: "/api/brands/brand-01/ai-agent", headers: headers("supervisor"), payload: agentBody({ enabled: true }) });
    const message = await addCustomerMessage(app, "Hola");
    const response = await app.inject({
      method: "POST",
      url: `/api/interactions/${message.id}/reply`,
      headers: headers("supervisor"),
      payload: { text: "Hola", mode: "send", approvedByHuman: false, aiAgent: true, expectedVersion: 1 },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("AI_AGENT_SERVICE_ONLY");
  });
});
