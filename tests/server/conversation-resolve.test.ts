/**
 * «Resolver» cierra la conversación entera y un agradecimiento poco después no abre trabajo
 * (server/conversation-resolve.ts). Todos los datos son ficticios.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type SacFlowApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import {
  applyCourtesyClosures,
  conversationSiblings,
  COURTESY_CLOSE_REASON,
  courtesyClosures,
  isCourtesyOnly,
} from "../../server/conversation-resolve.js";
import type { Interaction } from "../../server/types.js";

const apps: SacFlowApp[] = [];
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const BASE = Date.parse("2026-12-10T12:00:00.000Z");
const at = (minutes: number) => new Date(BASE + minutes * 60_000).toISOString();

let sequence = 0;
function message(overrides: Partial<Interaction> & { actorId?: string; postId?: string } = {}): Interaction {
  sequence += 1;
  const { actorId = "actor-a", postId, ...rest } = overrides;
  const type = rest.type ?? "dm";
  return {
    id: `cr-${sequence}`,
    externalId: `ext-cr-${sequence}`,
    brandId: "brand-01",
    accountId: "account-01",
    channel: "instagram",
    type,
    direction: "inbound",
    customerName: "Persona ficticia",
    customerHandle: "@persona_ficticia",
    text: "¿Tienen stock del modelo azul?",
    category: "sin_clasificar",
    sentiment: "neutral",
    confidence: 0,
    status: "pending",
    source: "metricool",
    version: 1,
    createdAt: at(0),
    updatedAt: at(0),
    internalNotes: [],
    audit: [],
    metricoolRef: {
      actorId,
      ...(type === "dm" ? { conversationId: `conv-${actorId}` } : {}),
      ...(postId ? { postId, threadId: `thread-${sequence}` } : {}),
    },
    ...rest,
  } as Interaction;
}

function resolvedByPerson(item: Interaction, minutes: number, code = "answered"): Interaction {
  item.status = "resolved";
  item.statusReason = {
    code,
    label: "Consulta respondida",
    changedAt: at(minutes),
    changedBy: { userId: "agente-1", displayName: "Agente ficticio" },
  };
  return item;
}

describe("Cortesía", () => {
  it("reconoce agradecimientos y confirmaciones cortas", () => {
    for (const text of ["gracias", "Muchas gracias!!", "ok", "Okkk", "👍", "🙏🏽", "Perfecto, muchas gracias por la ayuda 😊", "Listo, gracias", "Graciaaas ❤️", "dale", "Thanks!"]) {
      expect(isCourtesyOnly(text), text).toBe(true);
    }
  });

  it("no confunde preguntas, reclamos ni palabras gatillo con cortesía", () => {
    for (const text of [
      "", "Hola", "gracias pero aún no llega mi pedido", "ok y el envío?", "¿gracias?", "Gracias por nada, voy al Sernac",
      "ok, los voy a funar", "😡", "no", "Necesito ayuda", "gracias, quiero hablar con una persona",
    ]) {
      expect(isCourtesyOnly(text), text).toBe(false);
    }
  });
});

describe("Alcance de «Resolver»", () => {
  it("en mensajes directos toma todo lo abierto de esa persona en esa cuenta y red", () => {
    const target = message({ createdAt: at(10) });
    const older = message({ createdAt: at(0) });
    const answered = message({ createdAt: at(5), status: "replied" });
    const otherPerson = message({ actorId: "actor-b", createdAt: at(2) });
    const otherAccount = message({ accountId: "account-02", createdAt: at(3) });
    const otherNetwork = message({ channel: "facebook", createdAt: at(3) });
    const comment = message({ type: "comment", postId: "post-1", createdAt: at(4) });
    const planilla = message({ source: "planilla", createdAt: at(4) });
    const siblings = conversationSiblings(
      [target, older, answered, otherPerson, otherAccount, otherNetwork, comment, planilla],
      target,
      at(10),
    );
    expect(siblings.map((item) => item.id)).toEqual([older.id]);
  });

  it("no cierra a ciegas lo que llegó después de lo que la persona veía", () => {
    const target = message({ createdAt: at(0) });
    const seen = message({ createdAt: at(5) });
    const arrivedLater = message({ createdAt: at(20) });
    expect(conversationSiblings([target, seen, arrivedLater], target, at(5)).map((item) => item.id)).toEqual([seen.id]);
  });

  it("en comentarios toma los de esa persona en la misma publicación, no la publicación entera", () => {
    const target = message({ type: "comment", postId: "post-1", createdAt: at(10) });
    const samePostSamePerson = message({ type: "comment", postId: "post-1", createdAt: at(1) });
    const samePostOtherPerson = message({ type: "comment", postId: "post-1", actorId: "actor-b", createdAt: at(2) });
    const otherPostSamePerson = message({ type: "comment", postId: "post-2", createdAt: at(3) });
    const siblings = conversationSiblings([target, samePostSamePerson, samePostOtherPerson, otherPostSamePerson], target, at(10));
    expect(siblings.map((item) => item.id)).toEqual([samePostSamePerson.id]);
  });
});

describe("Cierre de cortesía tras resolver", () => {
  it("resuelve solo un «gracias» que llega poco después de que una persona resolvió", () => {
    const resolved = resolvedByPerson(message({ createdAt: at(0) }), 10);
    const thanks = message({ text: "¡Muchas gracias! 🙏", createdAt: at(30) });
    const store = { interactions: [resolved, thanks] };
    expect(applyCourtesyClosures(store, [thanks.id], new Date(at(31)))).toEqual([thanks.id]);
    expect(thanks.status).toBe("resolved");
    expect(thanks.statusReason?.code).toBe(COURTESY_CLOSE_REASON.code);
    expect(thanks.version).toBe(2);
    expect(thanks.audit.at(-1)).toMatchObject({
      action: "status_changed",
      actor: "system",
      metadata: { reasonCode: COURTESY_CLOSE_REASON.code, resolvedInteractionId: resolved.id },
    });
    // Un segundo «👍» dentro de la misma ventana tampoco abre trabajo (cuenta el cierre de la persona).
    const thumbs = message({ text: "👍", createdAt: at(60) });
    store.interactions.push(thumbs);
    expect(applyCourtesyClosures(store, [thumbs.id])).toEqual([thumbs.id]);
  });

  it("una pregunta o un reclamo nuevo abren un caso como siempre", () => {
    const resolved = resolvedByPerson(message({ createdAt: at(0) }), 10);
    const question = message({ text: "Gracias, ¿y cuándo llega?", createdAt: at(30) });
    const complaint = message({ text: "ok pero el producto vino roto", createdAt: at(31) });
    expect(courtesyClosures([resolved, question, complaint], [question.id, complaint.id])).toEqual([]);
  });

  it("fuera de la ventana corta, el agradecimiento queda abierto", () => {
    const resolved = resolvedByPerson(message({ createdAt: at(0) }), 10);
    const thanks = message({ text: "gracias", createdAt: at(10 + 13 * 60) });
    expect(courtesyClosures([resolved, thanks], [thanks.id])).toEqual([]);
  });

  it("nunca cierra solo un caso sensible, crítico o con nivel puesto a mano", () => {
    const resolved = resolvedByPerson(message({ createdAt: at(0) }), 10);
    const negative = message({ text: "ok", sentiment: "negative", createdAt: at(20) });
    const sensitive = message({ text: "gracias", createdAt: at(21) });
    sensitive.aiTriage = { sensible: true } as Interaction["aiTriage"];
    const manual = message({ text: "gracias", createdAt: at(22) });
    manual.metricoolRef = { ...manual.metricoolRef, levelOverride: { level: "critical", at: at(22), byId: "x", by: "X" } };
    for (const item of [negative, sensitive, manual]) {
      expect(courtesyClosures([resolved, item], [item.id]), item.id).toEqual([]);
    }
  });

  it("solo cuenta un cierre hecho por una persona con un motivo de resolución", () => {
    const spam = resolvedByPerson(message({ createdAt: at(0) }), 10, "spam");
    const thanks = message({ text: "gracias", createdAt: at(20) });
    expect(courtesyClosures([spam, thanks], [thanks.id])).toEqual([]);
    const replied = message({ createdAt: at(0), status: "replied" });
    const thanks2 = message({ actorId: "actor-c", text: "gracias", createdAt: at(20) });
    replied.metricoolRef = { actorId: "actor-c", conversationId: "conv-actor-c" };
    expect(courtesyClosures([replied, thanks2], [thanks2.id])).toEqual([]);
  });

  it("si la conversación todavía tiene otro mensaje abierto, no cierra nada", () => {
    const resolved = resolvedByPerson(message({ createdAt: at(0) }), 10);
    const stillOpen = message({ createdAt: at(15) });
    const thanks = message({ text: "gracias", createdAt: at(20) });
    expect(courtesyClosures([resolved, stillOpen, thanks], [thanks.id])).toEqual([]);
  });
});

function headers(role: "agent" | "admin" = "agent") {
  return {
    "x-sac-user-id": `user-${role}`,
    "x-sac-user-name": `Usuario ${role}`,
    "x-sac-tenant-id": "tenant-test",
    "x-sac-role": role,
    "x-sac-brand-ids": "*",
  };
}

async function makeApp() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "sac-flow-conversation-resolve-"));
  directories.push(directory);
  const config = loadConfig({
    METRICOOL_MODE: "demo",
    SAC_FLOW_DATA_FILE: path.join(directory, "store.json"),
    SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY: "test-automation-credentials-key-32-chars",
    SAC_FLOW_TRUST_ACTOR_HEADERS: "true",
  }, directory);
  const app = await buildApp({ config });
  apps.push(app);
  return app;
}

describe("PATCH /api/interactions/:id/status con wholeConversation", () => {
  it("resuelve de una vez los mensajes abiertos de la conversación, auditados y con versión", async () => {
    const app = await makeApp();
    const brand = (await app.sacFlow.repository.snapshot()).brands[0]!;
    const recent = Date.now();
    const iso = (minutesAgo: number) => new Date(recent - minutesAgo * 60_000).toISOString();
    const dms = [30, 20, 10].map((minutesAgo) => message({
      brandId: brand.id,
      accountId: brand.account.id,
      actorId: "actor-resolver",
      createdAt: iso(minutesAgo),
      updatedAt: iso(minutesAgo),
    }));
    const otherPerson = message({ brandId: brand.id, accountId: brand.account.id, actorId: "actor-otra", createdAt: iso(5) });
    await app.sacFlow.repository.insertInteractions([...dms, otherPerson]);
    const [first, second, last] = await Promise.all(dms.map((item) => app.sacFlow.repository.findInteraction(item.id)));

    const conflict = await app.inject({
      method: "PATCH",
      url: `/api/interactions/${last!.id}/status`,
      headers: headers(),
      payload: { status: "resolved", reasonCode: "answered", expectedVersion: last!.version + 5, wholeConversation: true },
    });
    expect(conflict.statusCode).toBe(409);
    expect((await app.sacFlow.repository.findInteraction(first!.id))!.status).toBe(first!.status);

    const response = await app.inject({
      method: "PATCH",
      url: `/api/interactions/${last!.id}/status`,
      headers: headers(),
      payload: {
        status: "resolved",
        reasonCode: "answered",
        expectedVersion: last!.version,
        wholeConversation: true,
        throughAt: new Date(recent).toISOString(),
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().meta).toMatchObject({ statusChanged: true, resolvedTogether: 2 });
    expect(response.json().data).toMatchObject({ id: last!.id, status: "resolved", version: last!.version + 1 });

    for (const original of [first!, second!]) {
      const stored = (await app.sacFlow.repository.findInteraction(original.id))!;
      expect(stored.status).toBe("resolved");
      expect(stored.version).toBe(original.version + 1);
      expect(stored.statusReason).toMatchObject({ code: "answered", changedBy: { userId: "user-agent" } });
      expect(stored.audit.at(-1)).toMatchObject({
        action: "status_changed",
        actor: "agent",
        metadata: { reasonCode: "answered", conversation: true, resolvedWith: last!.id },
      });
    }
    expect((await app.sacFlow.repository.findInteraction(otherPerson.id))!.status).not.toBe("resolved");

    // Repetir la misma petición no vuelve a cerrar nada: la versión ya cambió.
    const replay = await app.inject({
      method: "PATCH",
      url: `/api/interactions/${last!.id}/status`,
      headers: headers(),
      payload: { status: "resolved", reasonCode: "answered", expectedVersion: last!.version, wholeConversation: true },
    });
    expect(replay.statusCode).toBe(409);
  });

  it("sin wholeConversation sigue cerrando un solo mensaje", async () => {
    const app = await makeApp();
    const brand = (await app.sacFlow.repository.snapshot()).brands[0]!;
    const now = Date.now();
    const pair = [20, 10].map((minutesAgo) => message({
      brandId: brand.id,
      accountId: brand.account.id,
      actorId: "actor-uno-solo",
      createdAt: new Date(now - minutesAgo * 60_000).toISOString(),
    }));
    await app.sacFlow.repository.insertInteractions(pair);
    const target = (await app.sacFlow.repository.findInteraction(pair[1]!.id))!;
    const response = await app.inject({
      method: "PATCH",
      url: `/api/interactions/${target.id}/status`,
      headers: headers(),
      payload: { status: "resolved", reasonCode: "answered", expectedVersion: target.version },
    });
    expect(response.json().meta.resolvedTogether).toBe(0);
    expect((await app.sacFlow.repository.findInteraction(pair[0]!.id))!.status).not.toBe("resolved");
  });

  it("tras resolver, un «gracias» por WhatsApp queda resuelto solo y una pregunta abre un caso nuevo", async () => {
    const app = await makeApp();
    const admin = headers("admin");
    const created = await app.inject({
      method: "POST",
      url: "/api/wiwo-talk/connections",
      headers: admin,
      payload: { label: "Cliente demo cortesía", locationId: "LOCficticiaCortesia01", token: "pit-00000000-demo-0000-0000-ficticio000009" },
    });
    expect(created.statusCode).toBeLessThan(300);
    const connection = created.json().data.connections.find((item: { label: string }) => item.label === "Cliente demo cortesía");
    const simulate = (text: string) => app.inject({
      method: "POST",
      url: `/api/wiwo-talk/connections/${connection.id}/demo-message`,
      headers: admin,
      payload: { text },
    });
    const chat = async () => (await app.sacFlow.repository.snapshot()).interactions
      .filter((item) => item.brandId === connection.brandId && item.direction === "inbound")
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));

    await simulate("Hola, ¿tienen hora para mañana?");
    await simulate("Es para dos personas");
    const open = await chat();
    expect(open).toHaveLength(2);
    const last = open.at(-1)!;
    const resolved = await app.inject({
      method: "PATCH",
      url: `/api/interactions/${last.id}/status`,
      headers: admin,
      payload: { status: "resolved", reasonCode: "answered", expectedVersion: last.version, wholeConversation: true },
    });
    expect(resolved.json().meta.resolvedTogether).toBe(1);

    await simulate("Muchas gracias 🙏");
    const thanks = (await chat()).at(-1)!;
    expect(thanks.text).toContain("gracias");
    expect(thanks.status).toBe("resolved");
    expect(thanks.statusReason?.code).toBe(COURTESY_CLOSE_REASON.code);

    await simulate("¿Y tienen estacionamiento?");
    const question = (await chat()).at(-1)!;
    expect(question.status).not.toBe("resolved");
  });
});
