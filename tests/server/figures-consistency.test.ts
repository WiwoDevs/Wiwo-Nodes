/**
 * Las mismas cifras tienen que coincidir en todas las secciones (pedido del usuario, diciembre 2026).
 * Fija las reglas únicas de server/figures.ts y src/lib/work-counts.ts: mensajes recibidos
 * (Dashboard, tablero y columna «30 días» de Clientes, Rendimiento por marca), abiertos y
 * respondidos, y lo pendiente en plazo (Inicio, menú, Bandeja, selector de cuentas, campana).
 * Datos ficticios.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type SacFlowApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { buildInteractionStats, isReceivedMessage, sacNetworkScope, santiagoDate, santiagoDayRange, santiagoDayStart } from "../../server/figures.js";
import { chileDate, chileDayRange, chileMonth } from "../../src/lib/chile-day.js";
import { messageVolumeRows } from "../../server/sac-usage.js";
import { groupInboxContacts } from "../../server/inbox-contacts.js";
import { buildSmartDisplay, openCriticalCases } from "../../server/smart-display.js";
import type { Brand, Interaction } from "../../server/types.js";
import { criticalCasesInScope } from "../../src/lib/critical-scope.js";
import { countWork, isPendingInWindow, workCountsByAccount } from "../../src/lib/work-counts.js";
import type { Interaction as WebInteraction } from "../../src/types.js";

const NOW = new Date("2026-11-30T15:00:00.000Z");

function brand(id: string, sacChannels?: Brand["account"]["sacChannels"]): Brand {
  return {
    id,
    name: `Marca ${id}`,
    color: "#000",
    active: true,
    account: {
      id: `acc-${id}`,
      brandId: id,
      name: id,
      handle: `@${id}`,
      channels: ["instagram", "facebook"],
      active: true,
      ...(sacChannels ? { sacChannels } : {}),
    },
  } as Brand;
}

let counter = 0;
function message(brandId: string, extra: Partial<Interaction> = {}): Interaction {
  counter += 1;
  const id = `f${counter}`;
  return {
    id,
    externalId: id,
    brandId,
    accountId: `acc-${brandId}`,
    channel: "instagram",
    type: "comment",
    direction: "inbound",
    customerName: "Cliente Ficticio",
    customerHandle: id,
    text: "¿Tienen talla 40?",
    category: "stock",
    sentiment: "neutral",
    confidence: 0.9,
    status: "new",
    source: "metricool",
    createdAt: "2026-11-30T12:00:00.000Z",
    updatedAt: "2026-11-30T12:00:00.000Z",
    version: 1,
    internalNotes: [],
    audit: [],
    metricoolRef: { conversationId: id, threadId: id },
    ...extra,
  } as Interaction;
}

/** Un día con de todo: lo que cuenta y lo que nunca debe contar como recibido. */
function sampleDay(): { brands: Brand[]; interactions: Interaction[] } {
  const brands = [brand("a", ["instagram"]), brand("b")];
  const interactions = [
    message("a"),
    message("a", { type: "dm", status: "replied" }),
    message("a", { channel: "facebook", status: "escalated" }),
    message("a", { type: "review", status: "drafted" }),
    message("b", { type: "dm" }),
    message("b", { status: "resolved" }),
    // Nunca son «recibidos»: lo que envió la cuenta, la planilla y el historial importado.
    message("a", { direction: "outbound", status: "replied" }),
    message("a", { source: "planilla", status: "resolved" }),
    message("b", { channel: "whatsapp", type: "dm", status: "resolved", metricoolRef: { whatsapp: { history: true } } as Interaction["metricoolRef"] }),
    // Otro día: fuera del período.
    message("a", { createdAt: "2026-11-28T12:00:00.000Z" }),
  ];
  return { brands, interactions };
}

describe("Regla única de «recibido»", () => {
  it("solo cuenta entrantes de clientes, sin planilla ni historial importado", () => {
    const { interactions } = sampleDay();
    expect(interactions.filter(isReceivedMessage)).toHaveLength(7);
  });

  it("el Dashboard, el tablero de Clientes y el resumen dan el mismo número para el mismo período", () => {
    const { brands, interactions } = sampleDay();
    const visible = new Set(brands.map((item) => item.id));
    const from = new Date("2026-11-30T00:00:00.000Z");
    const to = new Date("2026-11-30T23:59:59.999Z");

    const volume = messageVolumeRows(interactions, visible, "2026-11-30", "2026-11-30");
    const volumeTotal = volume.reduce((sum, row) => sum + row.total, 0);
    const smart = buildSmartDisplay({ brands, allBrands: brands, interactions, from, to, now: NOW });
    const inDay = interactions.filter((item) => item.createdAt.startsWith("2026-11-30"));
    const stats = buildInteractionStats(brands, inDay);

    expect(volumeTotal).toBe(6);
    expect(smart.totals.messages).toBe(volumeTotal);
    expect(stats.received).toBe(volumeTotal);
    expect(stats.byBrand.reduce((sum, row) => sum + row.received, 0)).toBe(volumeTotal);
    // DMs, comentarios y reseñas suman lo mismo en los tres.
    expect(smart.totals.dms).toBe(volume.reduce((sum, row) => sum + row.dms, 0));
    expect(smart.totals.reviews).toBe(volume.reduce((sum, row) => sum + row.reviews, 0));
    expect(stats.dms + stats.comments + stats.reviews).toBe(stats.received);
    // El total de la tabla incluye lo que envió la cuenta; «recibidos» no.
    expect(stats.total).toBeGreaterThan(stats.received);
  });

  it("con «En SAC» el Dashboard suma solo las redes marcadas, igual que el tablero de Clientes", () => {
    const { brands, interactions } = sampleDay();
    const marked = brands.filter((item) => item.account.sacChannels?.length);
    const scope = sacNetworkScope(marked)!;
    const smart = buildSmartDisplay({
      brands: marked,
      allBrands: brands,
      interactions,
      networkScope: scope,
      from: new Date("2026-11-30T00:00:00.000Z"),
      to: new Date("2026-11-30T23:59:59.999Z"),
      now: NOW,
    });
    // Lo que hace ClientsDashboard: filas de las cuentas marcadas y sus redes marcadas.
    const dashboard = messageVolumeRows(interactions, new Set(marked.map((item) => item.id)), "2026-11-30", "2026-11-30")
      .filter((row) => marked.find((item) => item.id === row.brandId)?.account.sacChannels?.includes(row.channel))
      .reduce((sum, row) => sum + row.total, 0);
    expect(smart.totals.messages).toBe(3);
    expect(smart.totals.messages).toBe(dashboard);
  });

  it("respondidos y abiertos usan los recibidos: el porcentaje no se diluye con lo enviado", () => {
    const { brands, interactions } = sampleDay();
    const inDay = interactions.filter((item) => item.createdAt.startsWith("2026-11-30"));
    const stats = buildInteractionStats(brands, inDay);
    const smart = buildSmartDisplay({
      brands,
      allBrands: brands,
      interactions,
      from: new Date("2026-11-30T00:00:00.000Z"),
      to: new Date("2026-11-30T23:59:59.999Z"),
      now: NOW,
    });
    expect(stats.replied).toBe(1);
    expect(smart.answered.total).toBe(stats.replied);
    // Abiertos: new, pending, drafted y también escalated (revisión humana).
    expect(stats.pending).toBe(4);
    expect(stats.byBrand.find((row) => row.brandId === "a")).toMatchObject({ received: 4, pending: 3, replied: 1 });
    expect(stats.responseRate).toBe(Math.round((1 / 6) * 1000) / 10);
  });

  it("la alerta de críticos cuenta lo mismo que el Dashboard en «En SAC» y en «Todas»", () => {
    const brands = [brand("sac", ["instagram"]), brand("otra")];
    const critical = (id: string, brandId: string) => ({
      id, brandId, accountId: `acc-${brandId}`, externalId: id, channel: "instagram", type: "comment", direction: "inbound",
      customerName: id, customerHandle: id, text: "Voy a poner una demanda", status: "pending", createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(), audit: [], version: 1, source: "metricool",
    }) as unknown as Interaction;
    const interactions = [critical("uno", "sac"), critical("dos", "otra"), critical("tres", "otra")];
    const alert = openCriticalCases({ brands, contacts: groupInboxContacts(interactions) });
    const dashboard = (scoped: Brand[]) => buildSmartDisplay({
      brands: scoped, allBrands: brands, interactions, criticalCases: alert, from: santiagoDayStart(NOW), to: NOW, now: NOW,
    }).critical.total;
    expect(criticalCasesInScope(alert, null)).toHaveLength(3);
    expect(dashboard(brands)).toBe(3);
    expect(criticalCasesInScope(alert, new Set(["acc-sac"]))).toHaveLength(1);
    expect(dashboard([brands[0]!])).toBe(1);
  });

  it("«Hoy» del Dashboard empieza a la medianoche de Chile", () => {
    // 30/11/2026 es horario de verano en Chile (UTC−3).
    expect(santiagoDayStart(NOW).toISOString()).toBe("2026-11-30T03:00:00.000Z");
    expect(santiagoDayStart(new Date("2026-11-30T02:30:00.000Z")).toISOString()).toBe("2026-11-29T03:00:00.000Z");
  });

  it("el tablero de Clientes y Reportes cuentan por día de Chile, también al cambiar la hora", () => {
    // Un mensaje de las 22:30 de Chile es de ese día, no del siguiente (en UTC ya es el otro día).
    expect(santiagoDate("2026-12-01T01:30:00.000Z")).toBe("2026-11-30");
    expect(santiagoDayRange("2026-11-01", "2026-11-30")).toEqual({ from: "2026-11-01T03:00:00.000Z", to: "2026-12-01T02:59:59.999Z" });
    // Inicio del horario de verano (6/9/2026): la medianoche no existe y el día empieza a la 01:00.
    expect(santiagoDayRange("2026-09-06", "2026-09-06")).toEqual({ from: "2026-09-06T04:00:00.000Z", to: "2026-09-07T02:59:59.999Z" });
    // Fin del horario de verano (5/4/2026): el 4 de abril dura 25 horas.
    expect(santiagoDayRange("2026-04-04", "2026-04-04")).toEqual({ from: "2026-04-04T03:00:00.000Z", to: "2026-04-05T03:59:59.999Z" });
    // La web usa los mismos días (selector de meses de Reportes, «hoy» del tablero, Excel del mes).
    expect(chileDate(Date.parse("2026-12-01T01:30:00.000Z"))).toBe("2026-11-30");
    expect(chileMonth(Date.parse("2026-12-01T01:30:00.000Z"))).toBe("2026-11");
    expect(chileDayRange("2026-09-06", "2026-09-06")).toEqual(santiagoDayRange("2026-09-06", "2026-09-06"));
  });
});

function row(id: string, extra: Partial<WebInteraction> = {}): WebInteraction {
  return {
    id,
    accountId: "acc-a",
    brandId: "a",
    platform: "instagram",
    kind: "dm",
    status: "pending",
    receivedAt: "2026-11-30T12:00:00.000Z",
    priority: "normal",
    ...extra,
  } as WebInteraction;
}

describe("Regla única de lo pendiente en plazo", () => {
  const now = Date.parse("2026-11-30T15:00:00.000Z");
  const rows = [
    row("1"),
    row("2", { status: "needs_review", assignedTo: { userId: "u1", displayName: "Ana" } }),
    row("3", { kind: "comment", receivedAt: "2026-11-30T14:30:00.000Z" }),
    // Comentario de hace dos días: vencido (24 h).
    row("4", { kind: "comment", receivedAt: "2026-11-28T12:00:00.000Z" }),
    // Spam detectado por reglas: no es trabajo en ningún lado.
    row("5", { noise: { origen: "reglas" } as WebInteraction["noise"] }),
    // La sugerencia de la IA no lo saca.
    row("6", { noise: { origen: "ia" } as WebInteraction["noise"], accountId: "acc-b" }),
    row("7", { status: "answered_by_team" }),
  ];

  it("Inicio, menú, campana y selector de cuentas dan el mismo número", () => {
    const counts = countWork(rows, { now, userId: "u1" });
    expect(counts).toMatchObject({ inWindow: 4, expired: 1, mine: 1, unassigned: 3 });
    // El menú y la campana: los mismos en plazo.
    expect(rows.filter((item) => isPendingInWindow(item, now))).toHaveLength(counts.inWindow);
    // Selector de cuentas y columna de Clientes: la suma por cuenta es la misma.
    const byAccount = workCountsByAccount(rows, now);
    expect([...byAccount.values()].reduce((sum, value) => sum + value.inWindow, 0)).toBe(counts.inWindow);
    expect([...byAccount.values()].reduce((sum, value) => sum + value.expired, 0)).toBe(counts.expired);
  });

  it("vence en menos de 24 h", () => {
    // El comentario de las 14:30 vence a las 14:30 del día siguiente.
    expect(countWork(rows, { now }).dueSoon).toBe(1);
  });
});

describe("API: cifras de recibidos en el mismo período", () => {
  const apps: SacFlowApp[] = [];
  const directories: string[] = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
  });

  it("archivar críticos antiguos se limita a las cuentas que cuenta la alerta", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "sac-flow-criticos-"));
    directories.push(directory);
    const app = await buildApp({ config: loadConfig({
      METRICOOL_MODE: "demo",
      SAC_FLOW_DATA_FILE: path.join(directory, "store.json"),
      SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY: "test-automation-credentials-key-32-chars",
    }, directory) });
    apps.push(app);
    const headers = {
      "x-sac-user-id": "user-admin", "x-sac-user-name": "Usuario admin", "x-sac-tenant-id": "tenant-test", "x-sac-role": "admin", "x-sac-brand-ids": "*",
    };
    const inbound = (await app.sacFlow.repository.listInteractions({})).filter((item) => item.direction === "inbound");
    const first = inbound[0]!;
    const second = inbound.find((item) => item.accountId !== first.accountId)!;
    const ids = [first.id, second.id];
    await app.sacFlow.repository.mutateInteractions(ids, (store) => {
      for (const item of store.interactions.filter((candidate) => ids.includes(candidate.id))) {
        item.text = "Voy a poner una demanda";
        item.status = "pending";
        item.createdAt = new Date(Date.now() - 10 * 86_400_000).toISOString();
      }
    });
    const archive = async (payload: Record<string, unknown>) =>
      (await app.inject({ method: "POST", url: "/api/inbox/critical/archive", headers, payload })).json().data;
    const total = (await archive({ dryRun: true })).eligible as number;
    expect(total).toBeGreaterThanOrEqual(2);
    const scoped = (await archive({ dryRun: true, accountIds: [first.accountId] })).eligible as number;
    expect(scoped).toBeGreaterThanOrEqual(1);
    expect(scoped).toBeLessThan(total);
    expect((await archive({ dryRun: false, accountIds: [first.accountId] })).archived).toBe(scoped);
    expect((await archive({ dryRun: true })).eligible).toBe(total - scoped);
  });

  it("stats/summary y stats/messages cuentan los mismos recibidos", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "sac-flow-figures-"));
    directories.push(directory);
    const config = loadConfig({
      METRICOOL_MODE: "demo",
      SAC_FLOW_DATA_FILE: path.join(directory, "store.json"),
      SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY: "test-automation-credentials-key-32-chars",
    }, directory);
    const app = await buildApp({ config });
    apps.push(app);
    const headers = {
      "x-sac-user-id": "user-admin",
      "x-sac-user-name": "Usuario admin",
      "x-sac-tenant-id": "tenant-test",
      "x-sac-role": "admin",
      "x-sac-brand-ids": "*",
    };
    const today = santiagoDate(Date.now());
    const yearAgo = santiagoDate(Date.now() - 360 * 86_400_000);
    const range = santiagoDayRange(yearAgo, today);
    const summary = await app.inject({ method: "GET", url: `/api/stats/summary?from=${range.from}&to=${range.to}`, headers });
    const volume = await app.inject({ method: "GET", url: `/api/stats/messages?from=${yearAgo}&to=${today}`, headers });
    expect(summary.statusCode).toBe(200);
    expect(volume.statusCode).toBe(200);
    const rows = volume.json().data.rows as Array<{ brandId: string; total: number }>;
    const byBrand = summary.json().data.byBrand as Array<{ brandId: string; received: number }>;
    expect(summary.json().data.received).toBeGreaterThan(0);
    expect(rows.reduce((sum, item) => sum + item.total, 0)).toBe(summary.json().data.received);
    for (const item of byBrand) {
      expect(rows.filter((volumeRow) => volumeRow.brandId === item.brandId).reduce((sum, volumeRow) => sum + volumeRow.total, 0)).toBe(item.received);
    }
  });

  it("«Resolver» la conversación baja lo pendiente igual en la Bandeja y en el resumen, sin tocar recibidos", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "sac-flow-figures-resolve-"));
    directories.push(directory);
    const config = loadConfig({
      METRICOOL_MODE: "demo",
      SAC_FLOW_DATA_FILE: path.join(directory, "store.json"),
      SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY: "test-automation-credentials-key-32-chars",
    }, directory);
    const app = await buildApp({ config });
    apps.push(app);
    const headers = {
      "x-sac-user-id": "user-admin",
      "x-sac-user-name": "Usuario admin",
      "x-sac-tenant-id": "tenant-test",
      "x-sac-role": "admin",
      "x-sac-brand-ids": "*",
    };
    const target = (await app.sacFlow.repository.snapshot()).brands[0]!;
    const recent = Date.now();
    const chat = [30, 20, 10].map((minutesAgo) => message(target.id, {
      accountId: target.account.id,
      type: "dm",
      customerHandle: "@persona_resolver_ficticia",
      createdAt: new Date(recent - minutesAgo * 60_000).toISOString(),
      updatedAt: new Date(recent - minutesAgo * 60_000).toISOString(),
      metricoolRef: { actorId: "actor-resolver-ficticio", conversationId: "conv-resolver-ficticia" },
    }));
    await app.sacFlow.repository.insertInteractions(chat);
    const read = async () => {
      const summary = (await app.inject({ method: "GET", url: `/api/stats/summary?brandId=${target.id}`, headers })).json().data;
      const contacts = (await app.inject({ method: "GET", url: `/api/inbox/contacts?brandId=${target.id}&pageSize=1000`, headers })).json().data as Array<{ customerHandle: string; pendingCount: number }>;
      const row = contacts.find((item) => item.customerHandle === "@persona_resolver_ficticia");
      return { pending: summary.pending as number, received: summary.received as number, rowPending: row?.pendingCount ?? 0 };
    };
    const before = await read();
    expect(before.rowPending).toBe(3);
    const last = (await app.sacFlow.repository.findInteraction(chat[2]!.id))!;
    const resolved = await app.inject({
      method: "PATCH",
      url: `/api/interactions/${last.id}/status`,
      headers,
      payload: { status: "resolved", reasonCode: "answered", expectedVersion: last.version, wholeConversation: true },
    });
    expect(resolved.json().meta.resolvedTogether).toBe(2);
    const after = await read();
    expect(after.rowPending).toBe(0);
    expect(before.pending - after.pending).toBe(before.rowPending);
    expect(after.received).toBe(before.received);
  });
});
