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
import {
  AiAgentRunner,
  agentCandidates,
  agentDueAt,
  currentDateText,
  dataRequestText,
  defaultAgent,
  generalDelayMs,
  isUrgentForAgent,
  wantsHuman,
} from "../../server/ai-agent.js";
import { BYTEPLUS_DEFAULT_MODEL, type AiProvider } from "../../server/ai-provider.js";
import type { BrandAiAgent, Interaction } from "../../server/types.js";

const apps: SacFlowApp[] = [];
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function headers(role: "viewer" | "agent" | "supervisor") {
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
  // Sin espera para lo no urgente: las pruebas de la API no esperan 4 a 8 minutos.
  const base = { ...defaultAgent({ id: "brand-01" }), timing: { generalMinMinutes: 0, generalMaxMinutes: 0, assignedFallbackMinutes: 0 } };
  const { brandId: _brandId, enabledAt: _enabledAt, ...rest } = { ...base, ...overrides };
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
    // WhatsApp vinculado directo (Baileys): nunca; WiWO Talk: sí, salvo el historial importado.
    const whatsapp = message("wa", "2026-11-30T14:00:00.000Z", { channel: "whatsapp" });
    const talk = message("talk", "2026-11-30T14:00:00.000Z", {
      channel: "whatsapp",
      metricoolRef: { conversationId: "talk", whatsapp: { provider: "wiwo_talk", lineId: "c1", chatId: "x1" } } as Interaction["metricoolRef"],
    });
    const talkHistory = message("talk-historial", "2026-11-30T14:00:00.000Z", {
      channel: "whatsapp",
      metricoolRef: { conversationId: "talk-h", whatsapp: { provider: "wiwo_talk", lineId: "c1", chatId: "x2", history: true } } as Interaction["metricoolRef"],
    });
    const humanReplied = message("persona", "2026-11-30T14:00:00.000Z", {
      audit: [{ id: "x", at: "2026-11-30T14:10:00.000Z", action: "reply_sent", actor: "agent", detail: "" }],
    });
    const candidates = agentCandidates(agent, [fresh, beforeEnabling, handedOff, comment, whatsapp, talk, talkHistory, humanReplied], now);
    expect(candidates.map((item) => item.id).sort()).toEqual(["nuevo", "talk"]);
    // Sin WhatsApp marcado en la marca, tampoco WiWO Talk.
    expect(agentCandidates({ ...agent, channels: ["instagram", "facebook"] }, [talk], now)).toEqual([]);
    expect(agentCandidates({ ...agent, enabled: false }, [fresh], now)).toEqual([]);
  });

  it("responde lo urgente al instante y lo demás después de 4 a 8 minutos", () => {
    const agent: BrandAiAgent = { ...defaultAgent({ id: "b" }), enabled: true, enabledAt: "2026-12-01T10:00:00.000Z" };
    const message = (id: string, text: string, extra: Partial<Interaction> = {}): Interaction => ({
      id,
      externalId: id,
      brandId: "b",
      accountId: "a",
      channel: "instagram",
      type: "dm",
      direction: "inbound",
      customerName: "Cliente",
      customerHandle: id,
      text,
      category: "",
      sentiment: "neutral",
      confidence: 0.5,
      status: "new",
      createdAt: "2026-12-01T11:00:00.000Z",
      updatedAt: "2026-12-01T11:00:00.000Z",
      version: 1,
      internalNotes: [],
      audit: [],
      metricoolRef: { conversationId: id, recipient: id, actorId: id },
      ...extra,
    } as Interaction);
    const product = message("producto", "Hola, ¿cuánto cuesta la zapatilla Speciali?");
    const refund = message("reembolso", "Quiero el reembolso, el pedido nunca llegó");
    const person = message("persona", "quiero hablar con un ejecutivo");
    const created = Date.parse(product.createdAt);

    expect(isUrgentForAgent(product, agent)).toBe(false);
    expect(isUrgentForAgent(refund, agent)).toBe(true);
    expect(isUrgentForAgent(person, agent)).toBe(true);
    // Al azar entre 4 y 8 minutos, pero siempre igual para el mismo mensaje.
    const delay = generalDelayMs(product.id, { generalMinMinutes: 4, generalMaxMinutes: 8, assignedFallbackMinutes: 0 });
    expect(delay).toBeGreaterThanOrEqual(4 * 60_000);
    expect(delay).toBeLessThanOrEqual(8 * 60_000);
    expect(generalDelayMs(product.id, { generalMinMinutes: 4, generalMaxMinutes: 8, assignedFallbackMinutes: 0 })).toBe(delay);
    expect(agentDueAt(refund, agent)).toBe(created);

    const at = (minutes: number) => created + minutes * 60_000;
    expect(agentCandidates(agent, [product, refund, person], at(1)).map((item) => item.id).sort()).toEqual(["persona", "reembolso"]);
    expect(agentCandidates(agent, [product], at(8.1)).map((item) => item.id)).toEqual(["producto"]);

    // Un caso tomado por una persona: la IA no se mete, salvo que la marca le dé un plazo y sea una consulta general.
    const assigned = { ...product, assignedTo: { userId: "u1", displayName: "Ana", assignedAt: product.createdAt } } as Interaction;
    expect(agentCandidates(agent, [assigned], at(30))).toEqual([]);
    const withFallback: BrandAiAgent = { ...agent, timing: { generalMinMinutes: 4, generalMaxMinutes: 8, assignedFallbackMinutes: 20 } };
    expect(agentCandidates(withFallback, [assigned], at(15))).toEqual([]);
    expect(agentCandidates(withFallback, [assigned], at(21)).map((item) => item.id)).toEqual(["producto"]);
    const assignedRefund = { ...refund, assignedTo: assigned.assignedTo } as Interaction;
    expect(agentCandidates(withFallback, [assignedRefund], at(60))).toEqual([]);
  });

  it("en lo delicado pide los datos con un texto fijo, con el trato de la marca", () => {
    const agent = defaultAgent({ id: "b" });
    expect(dataRequestText(agent)).toBe("Lamentamos lo ocurrido. Para revisar tu caso, ¿nos puedes enviar tu nombre completo, tu correo, tu teléfono, tu RUT y el número de pedido? Una persona del equipo lo revisará y te responderá a la brevedad.");
    const formal = { ...agent, persona: { ...agent.persona, formality: "usted" as const }, dataRequest: { enabled: true, fields: ["nombre" as const, "pedido" as const], message: "" } };
    expect(dataRequestText(formal)).toContain("¿nos puede enviar su nombre completo y el número de pedido?");
    expect(dataRequestText({ ...agent, dataRequest: { enabled: true, fields: [], message: "Envíanos tu RUT y pedido, por favor." } })).toBe("Envíanos tu RUT y pedido, por favor.");
    expect(dataRequestText({ ...agent, dataRequest: { enabled: false, fields: ["rut"], message: "" } })).toBe("");
    // Asistentes guardados antes de esta opción: pide todos los datos.
    const { dataRequest: _dataRequest, ...legacy } = agent;
    expect(dataRequestText(legacy)).toContain("tu RUT");
  });

  it("lo ajustan supervisores y admins, y sin envíos permitidos deja escrito lo que respondería", async () => {
    const { provider, calls } = agentProvider();
    const app = await makeApp(provider);

    const forbidden = await app.inject({ method: "PUT", url: "/api/brands/brand-01/ai-agent", headers: headers("viewer"), payload: agentBody({ enabled: true }) });
    expect(forbidden.statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/api/ai-agents", headers: headers("viewer") })).statusCode).toBe(403);
    // Los agentes usan Operación SAC (pedido del usuario, diciembre 2026).
    expect((await app.inject({ method: "GET", url: "/api/ai-agents", headers: headers("agent") })).statusCode).toBe(200);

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

    // Un caso delicado: no llama a la IA y deja escrito el pedido de datos.
    const before = calls.length;
    const refund = await addCustomerMessage(app, "El pedido nunca llegó y quiero el reembolso");
    expect((await app.sacFlow.aiAgent!.runOnce()).practiced).toBe(1);
    expect(calls.length).toBe(before);
    const asked = await app.sacFlow.repository.findInteraction(refund.id);
    expect(asked?.metricoolRef?.aiAgent).toMatchObject({ askedData: true, practiceText: expect.stringContaining("número de pedido") });

    // La prueba también lo muestra.
    const previewRefund = await app.inject({ method: "POST", url: "/api/brands/brand-01/ai-agent/preview", headers: headers("supervisor"), payload: { message: "Quiero mi reembolso", agent: agentBody() } });
    expect(previewRefund.json().data).toMatchObject({ action: "handoff", text: expect.stringContaining("tu RUT") });
  });

  it("guarda el plazo que promete al cliente y devuelve el caso al equipo", async () => {
    const { provider } = agentProvider("¡Hola! Una persona del equipo te contactará en 2 horas para ver tu pedido.");
    const app = await makeApp(provider);
    const saved = await app.inject({
      method: "PUT",
      url: "/api/brands/brand-01/ai-agent",
      headers: headers("supervisor"),
      payload: agentBody({ enabled: true, handoff: { ...defaultAgent({ id: "brand-01" }).handoff, message: "Te contactaremos en 30 minutos." } }),
    });
    expect(saved.statusCode).toBe(200);
    const sent: string[] = [];
    const runner = new AiAgentRunner({
      repository: app.sacFlow.repository,
      provider: () => provider,
      canSend: () => true,
      send: async (_interaction, text) => { sent.push(text); return true; },
    });
    const question = await addCustomerMessage(app, "Hola, ¿me ayudan con mi compra?");
    const human = await addCustomerMessage(app, "Quiero hablar con una persona real");
    await runner.runOnce();
    expect(sent).toEqual(expect.arrayContaining(["Te contactaremos en 30 minutos."]));

    const handedOff = await app.sacFlow.repository.findInteraction(human.id);
    expect(handedOff?.status).toBe("escalated");
    expect(handedOff?.metricoolRef?.aiAgent?.promise).toMatchObject({ label: "30 minutos" });

    const promised = await app.sacFlow.repository.findInteraction(question.id);
    expect(promised?.status).toBe("escalated");
    expect(promised?.statusReason?.code).toBe("ai_promised_contact");
    expect(promised?.metricoolRef?.aiAgent).toMatchObject({ repliedAt: expect.any(String), handoffAt: expect.any(String), promise: { label: "2 horas" } });
    const dueIn = Date.parse(promised!.metricoolRef!.aiAgent!.promise!.dueAt) - Date.now();
    expect(dueIn).toBeGreaterThan(110 * 60_000);
    expect(dueIn).toBeLessThanOrEqual(120 * 60_000);
  });

  it("guarda los tiempos y el pedido de datos, y rechaza un mínimo mayor que el máximo", async () => {
    const { provider } = agentProvider();
    const app = await makeApp(provider);
    const saved = await app.inject({
      method: "PUT",
      url: "/api/brands/brand-01/ai-agent",
      headers: headers("supervisor"),
      payload: agentBody({
        timing: { generalMinMinutes: 4, generalMaxMinutes: 8, assignedFallbackMinutes: 30 },
        dataRequest: { enabled: true, fields: ["nombre", "pedido"], message: "" },
      }),
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data.agent).toMatchObject({ timing: { assignedFallbackMinutes: 30 }, dataRequest: { fields: ["nombre", "pedido"] } });
    const invalid = await app.inject({
      method: "PUT",
      url: "/api/brands/brand-01/ai-agent",
      headers: headers("supervisor"),
      payload: agentBody({ timing: { generalMinMinutes: 9, generalMaxMinutes: 2, assignedFallbackMinutes: 0 } }),
    });
    expect(invalid.statusCode).toBe(400);
  });

  it("el aviso fijo solo lo envía el asistente y solo con sus propios textos", async () => {
    const { provider } = agentProvider();
    const app = await makeApp(provider);
    await app.inject({ method: "PUT", url: "/api/brands/brand-01/ai-agent", headers: headers("supervisor"), payload: agentBody({ enabled: true }) });
    const message = await addCustomerMessage(app, "Hola");
    const byPerson = await app.inject({
      method: "POST",
      url: `/api/interactions/${message.id}/reply`,
      headers: headers("supervisor"),
      payload: { text: "Hola", mode: "send", approvedByHuman: true, aiAgentNotice: true, expectedVersion: 1 },
    });
    expect(byPerson.statusCode).toBe(422);
    expect(byPerson.json().error.code).toBe("AI_AGENT_NOTICE_INVALID");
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

  it("automatizaciones: responden lo que calza aunque el asistente esté apagado, y nunca lo delicado", async () => {
    const { provider, calls } = agentProvider();
    const app = await makeApp(provider);
    const automation = { id: "auto-1", name: "Código promocional", active: true, surface: "dm", channels: ["instagram"], keywords: ["descuento"], action: "text", instruction: "", text: "¡Hola {nombre}! Tu código es PRUEBA10." };
    // Un lector no edita automatizaciones.
    const forbidden = await app.inject({ method: "PUT", url: "/api/brands/brand-01/automations", headers: headers("viewer"), payload: { automations: [automation] } });
    expect(forbidden.statusCode).toBe(403);
    const saved = await app.inject({ method: "PUT", url: "/api/brands/brand-01/automations", headers: headers("supervisor"), payload: { automations: [automation] } });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data.automations[0]).toMatchObject({ activeSince: expect.any(String), createdBy: "Usuario supervisor" });
    // Guardar el Asistente IA no borra las automatizaciones.
    await app.inject({ method: "PUT", url: "/api/brands/brand-01/ai-agent", headers: headers("supervisor"), payload: agentBody() });

    const sent: Array<{ text: string; automationId?: string }> = [];
    const runner = new AiAgentRunner({
      repository: app.sacFlow.repository,
      provider: () => provider,
      canSend: () => true,
      send: async (_interaction, text, options) => { sent.push({ text, automationId: options?.automationId }); return true; },
    });
    const match = await addCustomerMessage(app, "Hola, ¿tienen algún descuento?");
    const other = await addCustomerMessage(app, "¿A qué hora abren?");
    const delicate = await addCustomerMessage(app, "Quiero un descuento o hablo con una persona real");
    const result = await runner.runOnce();
    expect(result.automated).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ automationId: "auto-1", text: expect.stringContaining("PRUEBA10") });
    expect(calls).toHaveLength(0);
    expect((await app.sacFlow.repository.findInteraction(match.id))?.metricoolRef?.aiAgent).toMatchObject({ automationId: "auto-1", automationName: "Código promocional", repliedAt: expect.any(String) });
    expect((await app.sacFlow.repository.findInteraction(other.id))?.metricoolRef?.aiAgent).toBeUndefined();
    expect((await app.sacFlow.repository.findInteraction(delicate.id))?.metricoolRef?.aiAgent).toBeUndefined();

    const listed = await app.inject({ method: "GET", url: "/api/automations", headers: headers("supervisor") });
    const brand = listed.json().data.brands.find((item: { brandId: string }) => item.brandId === "brand-01");
    expect(brand.automations[0].stats).toMatchObject({ sent: 1 });

    // La ruta de respuesta acepta la automatización activa aunque el asistente esté apagado.
    const reply = await app.inject({
      method: "POST",
      url: `/api/interactions/${encodeURIComponent(other.id)}/reply`,
      headers: { ...headers("supervisor"), "idempotency-key": "auto-test" },
      payload: { text: "x", mode: "send", approvedByHuman: false, aiAgent: true, aiAutomationId: "auto-1", expectedVersion: 1 },
    });
    expect(reply.json().error.code).toBe("AI_AGENT_SERVICE_ONLY");
  });
});
