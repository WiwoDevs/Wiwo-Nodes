/**
 * Horario de atención por marca (pedido del usuario, diciembre 2026): etiqueta «Fuera de horario»,
 * aviso fijo del asistente una vez por conversación y por cierre, y tiempo de respuesta en horario.
 */
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type SacFlowApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { AiAgentRunner, agentNoticeTexts, defaultAgent } from "../../server/ai-agent.js";
import { BYTEPLUS_DEFAULT_MODEL, type AiProvider } from "../../server/ai-provider.js";
import {
  afterHoursText,
  businessMinutesBetween,
  hoursSummary,
  isOpenAt,
  setBrandHours,
} from "../../server/business-hours.js";
import { businessMedianMinutes } from "../../server/figures.js";
import { publicInboxInteraction } from "../../server/inbox-contacts.js";
import { detectConversationResponses } from "../../server/sac-automation.js";
import { brandAiAgentSchema } from "../../server/schemas.js";
import type { BrandAiAgent, BrandBusinessHours, Interaction } from "../../server/types.js";

const apps: SacFlowApp[] = [];
const directories: string[] = [];
const API_KEY = "test-api-key-for-business-hours-0123456789";

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
  setBrandHours([]);
});

const nineToSix = { open: "09:00", close: "18:00" };
/** Lunes a viernes de 9:00 a 18:00 en hora de Chile. */
const WEEKDAYS: BrandBusinessHours = {
  enabled: true,
  days: [nineToSix, nineToSix, nineToSix, nineToSix, nineToSix, null, null],
  afterHoursMessage: "",
  aiAnswersAfterHours: false,
};

/** Horario cerrado todo el día de hoy (en Chile) y abierto los demás días: «ahora» es fuera de horario. */
function closedToday(extra: Partial<BrandBusinessHours> = {}): BrandBusinessHours {
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "America/Santiago", weekday: "short" }).format(new Date());
  const today = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(weekday);
  return { ...WEEKDAYS, days: WEEKDAYS.days.map((_, index) => (index === today ? null : { open: "00:00", close: "24:00" })), ...extra };
}

function headers(role: "viewer" | "agent" | "supervisor") {
  return {
    "x-sac-user-id": `user-${role}`,
    "x-sac-user-name": `Usuario ${role}`,
    "x-sac-tenant-id": "tenant-test",
    "x-sac-role": role,
    "x-sac-brand-ids": "*",
  };
}

function agentProvider() {
  const calls: string[] = [];
  const provider: AiProvider = {
    name: "byteplus",
    model: BYTEPLUS_DEFAULT_MODEL,
    async completeJson(request) {
      calls.push(request.user);
      return {
        model: BYTEPLUS_DEFAULT_MODEL,
        usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0 },
        json: { texto: "¡Hola! Sí, tenemos la talla 42.", fuentesQa: [], usaConocimiento: true, sinRespuesta: false, requiereHumano: false, motivo: "Conocimiento." },
      };
    },
  };
  return { provider, calls };
}

async function makeApp(provider: AiProvider) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "sac-flow-hours-"));
  directories.push(directory);
  const config = loadConfig({
    METRICOOL_MODE: "demo",
    SAC_FLOW_DATA_FILE: path.join(directory, "store.json"),
    SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY: "test-automation-credentials-key-32-chars",
    SAC_FLOW_TRUST_ACTOR_HEADERS: "true",
    SAC_FLOW_AI_BRAND_IDS: "*",
    SAC_FLOW_API_KEY: API_KEY,
  }, directory);
  const app = await buildApp({ config, aiProvider: provider });
  apps.push(app);
  return app;
}

function agentBody(hours: BrandBusinessHours, overrides: Partial<BrandAiAgent> = {}) {
  const base = { ...defaultAgent({ id: "brand-01" }), timing: { generalMinMinutes: 0, generalMaxMinutes: 0, assignedFallbackMinutes: 0 } };
  const { brandId: _brandId, enabledAt: _enabledAt, ...rest } = { ...base, enabled: true, hours, ...overrides };
  return { ...rest, persona: { ...base.persona, name: "Sofi", knowledge: "Tallas 36 a 44." } };
}

async function addCustomerMessage(app: SacFlowApp, text: string, conversationId = `conv-${randomUUID()}`): Promise<Interaction> {
  const store = await app.sacFlow.repository.snapshot();
  const template = store.interactions.find((item) => item.brandId === "brand-01" && item.direction === "inbound" && item.type === "dm" && item.channel === "instagram")!;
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
    respondedAt: undefined,
    responseText: undefined,
    audit: [],
    metricoolRef: { conversationId, recipient: conversationId, actorId: conversationId },
  };
  await app.sacFlow.repository.insertInteractions([interaction]);
  return interaction;
}

/**
 * El asistente «envía» dejando el caso como lo deja la ruta de respuesta al confirmar la entrega
 * (respondido, con el texto, la hora y la auditoría `reply_sent` del flujo).
 */
function runnerFor(app: SacFlowApp, provider: AiProvider, sent: string[]) {
  return new AiAgentRunner({
    repository: app.sacFlow.repository,
    provider: () => provider,
    canSend: () => true,
    send: async (interaction, text) => {
      sent.push(text);
      const at = new Date().toISOString();
      await app.sacFlow.repository.updateInteraction(interaction.id, (item) => {
        item.status = "replied";
        item.responseText = text;
        item.respondedAt = at;
        item.audit.push({ id: randomUUID(), at, action: "reply_sent", actor: "workflow", detail: "Respuesta enviada mediante Metricool.", metadata: { approvedByHuman: false } });
      });
      return true;
    },
  });
}

describe("horario de atención por marca", () => {
  it("sabe si la marca atiende, en hora de Chile", () => {
    // Lunes 14/12/2026: Chile está en UTC-3 (horario de verano).
    expect(isOpenAt(WEEKDAYS, "2026-12-14T12:00:00.000Z")).toBe(true); // 9:00
    expect(isOpenAt(WEEKDAYS, "2026-12-14T11:59:00.000Z")).toBe(false); // 8:59
    expect(isOpenAt(WEEKDAYS, "2026-12-14T21:00:00.000Z")).toBe(false); // 18:00 ya cerró
    expect(isOpenAt(WEEKDAYS, "2026-12-19T15:00:00.000Z")).toBe(false); // sábado
    // Invierno (UTC-4): lunes 15/6/2026 a las 9:30.
    expect(isOpenAt(WEEKDAYS, "2026-06-15T13:30:00.000Z")).toBe(true);
    // Sin horario encendido, siempre abierto.
    expect(isOpenAt({ ...WEEKDAYS, enabled: false }, "2026-12-19T15:00:00.000Z")).toBe(true);
  });

  it("cuenta solo los minutos en horario entre el mensaje y la respuesta", () => {
    // Viernes 17:00 → lunes 10:00: una hora el viernes y una el lunes.
    expect(businessMinutesBetween(WEEKDAYS, "2026-12-18T20:00:00.000Z", "2026-12-21T13:00:00.000Z")).toBe(120);
    // Dentro del mismo día.
    expect(businessMinutesBetween(WEEKDAYS, "2026-12-14T13:00:00.000Z", "2026-12-14T13:45:00.000Z")).toBe(45);
    // Todo fuera de horario: cero.
    expect(businessMinutesBetween(WEEKDAYS, "2026-12-19T13:00:00.000Z", "2026-12-20T13:00:00.000Z")).toBe(0);
    // Sin horario: los minutos reales.
    expect(businessMinutesBetween(undefined, "2026-12-19T13:00:00.000Z", "2026-12-19T14:00:00.000Z")).toBe(60);
  });

  it("resume el horario en palabras y arma el aviso con el trato de la marca", () => {
    const saturday = { ...WEEKDAYS, days: [...WEEKDAYS.days.slice(0, 5), { open: "10:00", close: "14:00" }, null] };
    expect(hoursSummary(saturday)).toBe("lunes a viernes de 9:00 a 18:00 y sábado de 10:00 a 14:00");
    const agent = { ...defaultAgent({ id: "b" }), hours: WEEKDAYS };
    expect(afterHoursText(agent)).toContain("Te responderemos apenas volvamos");
    expect(afterHoursText({ ...agent, persona: { ...agent.persona, formality: "usted" } })).toContain("Le responderemos");
    expect(afterHoursText({ ...agent, hours: { ...WEEKDAYS, afterHoursMessage: "Volvemos el lunes 💙" } })).toBe("Volvemos el lunes 💙");
    expect(afterHoursText({ ...agent, hours: { ...WEEKDAYS, enabled: false } })).toBe("");
    // El aviso es uno de los textos fijos que la ruta de respuesta acepta del asistente.
    expect(agentNoticeTexts(agent)).toContain(afterHoursText(agent));
  });

  it("rechaza un cierre antes de la apertura o sin los siete días", () => {
    const body = agentBody(WEEKDAYS);
    expect(brandAiAgentSchema.safeParse(body).success).toBe(true);
    expect(brandAiAgentSchema.safeParse({ ...body, hours: { ...WEEKDAYS, days: [{ open: "18:00", close: "09:00" }, ...WEEKDAYS.days.slice(1)] } }).success).toBe(false);
    expect(brandAiAgentSchema.safeParse({ ...body, hours: { ...WEEKDAYS, days: WEEKDAYS.days.slice(1) } }).success).toBe(false);
    expect(brandAiAgentSchema.safeParse({ ...body, hours: { ...WEEKDAYS, days: [{ open: "9:00", close: "18:00" }, ...WEEKDAYS.days.slice(1)] } }).success).toBe(false);
  });

  it("marca «Fuera de horario» los casos abiertos y da el tiempo de respuesta en horario", async () => {
    setBrandHours([{ brandId: "b", hours: WEEKDAYS }]);
    const message = {
      id: "m1",
      brandId: "b",
      direction: "inbound",
      status: "new",
      createdAt: "2026-12-19T15:00:00.000Z", // sábado
      text: "Hola",
      audit: [],
      internalNotes: [],
      metricoolRef: {},
    } as unknown as Interaction;
    expect(publicInboxInteraction(message).afterHours).toEqual({});
    expect(publicInboxInteraction({ ...message, createdAt: "2026-12-14T15:00:00.000Z" }).afterHours).toBeUndefined();
    expect(publicInboxInteraction({ ...message, status: "replied" }).afterHours).toBeUndefined();
    expect(publicInboxInteraction({ ...message, brandId: "otra" }).afterHours).toBeUndefined();

    // Viernes 17:00 respondido el lunes 10:00: 2 h en horario (63 h reales).
    const answered = { ...message, createdAt: "2026-12-18T20:00:00.000Z", respondedAt: "2026-12-21T13:00:00.000Z", status: "replied" } as Interaction;
    expect(businessMedianMinutes("b", [answered])).toBe(120);
    expect(businessMedianMinutes("otra", [answered])).toBeNull();
  });

  it("fuera de horario el asistente envía el aviso una vez por cierre y el caso sigue pendiente", async () => {
    const { provider, calls } = agentProvider();
    const app = await makeApp(provider);
    const saved = await app.inject({ method: "PUT", url: "/api/brands/brand-01/ai-agent", headers: headers("supervisor"), payload: agentBody(closedToday()) });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data.agent.hours.enabled).toBe(true);

    const sent: string[] = [];
    const runner = runnerFor(app, provider, sent);
    const first = await addCustomerMessage(app, "Hola, ¿tienen la talla 42?");
    expect((await runner.runOnce()).afterHours).toBe(1);
    expect(calls).toHaveLength(0);
    expect(sent).toEqual([expect.stringContaining("fuera de nuestro horario de atención")]);

    const noticed = await app.sacFlow.repository.findInteraction(first.id);
    expect(noticed?.status).toBe("pending");
    expect(noticed?.respondedAt).toBeUndefined();
    expect(noticed?.statusReason?.code).toBe("after_hours_notice");
    expect(noticed?.metricoolRef?.afterHours).toMatchObject({ sent: true });
    expect(noticed?.metricoolRef?.aiAgent).toBeUndefined();
    expect(noticed?.audit.some((entry) => entry.action === "reply_sent")).toBe(true);
    expect(publicInboxInteraction(noticed!).afterHours).toMatchObject({ noticeAt: expect.any(String) });

    // El cliente vuelve a escribir en la misma conversación: no se repite el aviso.
    const conversationId = first.metricoolRef!.conversationId!;
    await addCustomerMessage(app, "¿Hola?", conversationId);
    expect((await runner.runOnce()).afterHours).toBe(0);
    expect(sent).toHaveLength(1);

    // El eco del aviso que vuelve de Metricool no cierra el caso como respondido por el equipo.
    const echo = { ...structuredClone(noticed!), id: "echo", direction: "outbound", text: sent[0]!, createdAt: new Date().toISOString(), audit: [] } as Interaction;
    expect(detectConversationResponses([noticed!, echo]).map((item) => item.interactionId)).not.toContain(first.id);
  });

  it("si la marca lo permite, fuera de horario la IA responde como siempre", async () => {
    const { provider, calls } = agentProvider();
    const app = await makeApp(provider);
    await app.inject({ method: "PUT", url: "/api/brands/brand-01/ai-agent", headers: headers("supervisor"), payload: agentBody(closedToday({ aiAnswersAfterHours: true })) });
    const sent: string[] = [];
    const message = await addCustomerMessage(app, "Hola, ¿tienen la talla 42?");
    const result = await runnerFor(app, provider, sent).runOnce();
    expect(result).toMatchObject({ replied: 1, afterHours: 0 });
    expect(sent).toEqual(["¡Hola! Sí, tenemos la talla 42."]);
    // La IA conoce el horario para decir cuándo atiende el equipo.
    expect(calls.at(-1)).toContain("horario_de_atencion_del_equipo");
    expect((await app.sacFlow.repository.findInteraction(message.id))?.status).toBe("replied");
  });

  it("en modo práctica solo deja escrito el aviso", async () => {
    const { provider } = agentProvider();
    const app = await makeApp(provider);
    await app.inject({ method: "PUT", url: "/api/brands/brand-01/ai-agent", headers: headers("supervisor"), payload: agentBody(closedToday({ afterHoursMessage: "Volvemos el lunes a las 9:00." })) });
    const message = await addCustomerMessage(app, "Hola");
    // El runner de la app: en demo el servidor no permite envíos automáticos.
    expect((await app.sacFlow.aiAgent!.runOnce()).practiced).toBe(1);
    const practiced = await app.sacFlow.repository.findInteraction(message.id);
    expect(practiced?.status).toBe("new");
    expect(practiced?.metricoolRef?.afterHours).toMatchObject({ practiceText: "Volvemos el lunes a las 9:00." });
    expect((await app.sacFlow.aiAgent!.runOnce()).practiced).toBe(0);
  });
});
