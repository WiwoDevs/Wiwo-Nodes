/**
 * Reportes por rango «desde–hasta» (pedido del usuario, diciembre 2026): días de Chile
 * inclusive, hasta un año, con el mes como atajo. Cifras, avisos y Excel corresponden
 * exactamente al rango.
 */
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type SacFlowApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { santiagoDayRange } from "../../server/figures.js";
import { buildSacReport, monthPeriod, rangePeriod, reportPeriod } from "../../server/sac-report.js";
import type { Brand, Interaction } from "../../server/types.js";
import { chileDayRange } from "../../src/lib/chile-day.js";
import { defaultReportRange, reportRangeError } from "../../src/lib/report-range.js";

const apps: SacFlowApp[] = [];
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function actor(role: "agent" | "supervisor", brandIds = "*") {
  return {
    "x-sac-user-id": `user-${role}`,
    "x-sac-user-name": `Usuario ${role}`,
    "x-sac-tenant-id": "tenant-test",
    "x-sac-role": role,
    "x-sac-brand-ids": brandIds,
  };
}

async function makeApp() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "sac-flow-report-range-"));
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

const brand = {
  id: "marca-a",
  name: "Marca A",
  active: true,
  account: { id: "marca-a-account", handle: "@marca_a", name: "Marca A", active: true },
} as Brand;

function mensaje(createdAt: string, extra: Partial<Interaction> = {}): Interaction {
  return {
    id: randomUUID(),
    brandId: "marca-a",
    accountId: "marca-a-account",
    direction: "inbound",
    channel: "instagram",
    type: "dm",
    status: "pending",
    sentiment: "neutral",
    category: "consulta_general",
    text: "hola, ¿tienen talla 40 en tienda?",
    createdAt,
    internalNotes: [],
    ...extra,
  } as Interaction;
}

describe("rangePeriod", () => {
  it("nombra el rango y compara con los mismos días inmediatamente anteriores", () => {
    expect(rangePeriod("2026-12-01", "2026-12-15")).toEqual({
      label: "1–15 dic 2026",
      from: "2026-12-01",
      to: "2026-12-15",
      previous: { from: "2026-11-16", to: "2026-11-30" },
      anterior: "los 15 días anteriores",
    });
    expect(rangePeriod("2026-11-20", "2026-12-05").label).toBe("20 nov – 5 dic 2026");
    expect(rangePeriod("2025-12-28", "2026-01-03")).toMatchObject({
      label: "28 dic 2025 – 3 ene 2026",
      previous: { from: "2025-12-21", to: "2025-12-27" },
    });
    expect(rangePeriod("2026-03-01", "2026-03-01")).toMatchObject({
      label: "1 mar 2026",
      previous: { from: "2026-02-28", to: "2026-02-28" },
      anterior: "el día anterior",
    });
  });

  it("un mes calendario completo pedido como rango es ese mes, con el mes anterior", () => {
    expect(rangePeriod("2026-02-01", "2026-02-28")).toEqual({ ...monthPeriod("2026-02"), anterior: "el mes anterior" });
    expect(rangePeriod("2026-02-01", "2026-02-27").month).toBeUndefined();
    expect(reportPeriod({ month: "2026-08" })).toMatchObject({ month: "2026-08", label: "Agosto 2026" });
    expect(reportPeriod({ from: "2026-08-05", to: "2026-08-20" }).month).toBeUndefined();
  });
});

describe("buildSacReport con un rango", () => {
  it("cuenta por día de Chile: las 23:30 del 28 de febrero en Chile son las 02:30 UTC del 1 de marzo", () => {
    // Chile está en UTC-3 en verano (hasta el primer domingo de abril).
    const borde = mensaje("2026-03-01T02:30:00.000Z");
    const dentroDelRango = mensaje("2026-03-10T15:00:00.000Z");
    const fuera = mensaje("2026-03-16T03:30:00.000Z"); // 16 de marzo 00:30 en Chile
    const interactions = [borde, dentroDelRango, fuera];

    const febrero28 = rangePeriod("2026-02-28", "2026-02-28");
    expect(buildSacReport(brand, interactions, febrero28).volumenBruto).toBe(1);

    const marzo = rangePeriod("2026-03-01", "2026-03-15");
    const cifras = buildSacReport(brand, interactions, marzo);
    expect(cifras.volumenBruto).toBe(1);
    expect(cifras.period).toBe("1–15 mar 2026");

    // El Excel del rango usa los mismos límites exactos, en la web y en el servidor.
    expect(chileDayRange("2026-02-28", "2026-02-28")).toEqual({ from: "2026-02-28T03:00:00.000Z", to: "2026-03-01T02:59:59.999Z" });
    expect(santiagoDayRange("2026-03-01", "2026-03-15")).toEqual(chileDayRange("2026-03-01", "2026-03-15"));
  });

  it("los avisos de variación nombran el período anterior del rango", () => {
    const anteriores = [mensaje("2026-03-02T15:00:00.000Z")];
    // Textos distintos: el mismo comentario repetido se apartaría como spam.
    const actuales = ["¿tienen talla 40 en tienda?", "¿cuánto demora el despacho a regiones?", "¿aceptan pago con tarjeta de débito?", "¿abren el domingo en la tarde?"]
      .map((text) => mensaje("2026-03-12T15:00:00.000Z", { type: "comment", text: `hola, ${text}` }));
    const periodo = rangePeriod("2026-03-11", "2026-03-20");
    const cifras = buildSacReport(brand, [...anteriores, ...actuales], periodo);
    expect(cifras.variacion).toMatchObject({ anterior: 1, deltaPct: 300, comparable: true, revisar: true });
    expect(cifras.advertencias.some((aviso) => aviso.includes("contra los 10 días anteriores"))).toBe(true);
    expect(cifras.advertencias.some((aviso) => aviso.includes("mes anterior"))).toBe(false);
  });
});

describe("Rango en la web", () => {
  it("valida antes de pedir y abre del 1 del mes de Chile a hoy", () => {
    expect(reportRangeError("2026-12-01", "2026-12-15")).toBeNull();
    expect(reportRangeError("2026-12-15", "2026-12-01")).toMatch(/posterior/);
    expect(reportRangeError("2025-11-30", "2026-12-01")).toMatch(/un año/);
    expect(reportRangeError("2025-12-01", "2026-12-01")).toBeNull();
    expect(reportRangeError("2026-02-30", "2026-03-02")).toMatch(/válidas/);
    expect(reportRangeError("", "2026-03-02")).toMatch(/inicial y la final/);
    // 1 de diciembre 01:00 UTC todavía es 30 de noviembre en Chile.
    expect(defaultReportRange(Date.parse("2026-12-01T01:00:00.000Z"))).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });
});

describe("GET /api/reports/sac con from y to", () => {
  it("entrega el rango pedido sin mes, y el mismo mes cuando el rango es un mes completo", async () => {
    const app = await makeApp();
    const range = await app.inject({ method: "GET", url: "/api/reports/sac?from=2026-12-01&to=2026-12-15", headers: actor("supervisor") });
    expect(range.statusCode).toBe(200);
    const data = range.json().data;
    expect(data).toMatchObject({ from: "2026-12-01", to: "2026-12-15", label: "1–15 dic 2026", previous: { from: "2026-11-16", to: "2026-11-30" } });
    expect(data.month).toBeUndefined();
    expect(data.anterior).toBeUndefined();

    const month = (await app.inject({ method: "GET", url: "/api/reports/sac?month=2026-11", headers: actor("supervisor") })).json().data;
    const asRange = (await app.inject({ method: "GET", url: "/api/reports/sac?from=2026-11-01&to=2026-11-30", headers: actor("supervisor") })).json().data;
    expect(asRange.month).toBe("2026-11");
    expect(asRange.brands.map((item: { figures: unknown }) => item.figures)).toEqual(month.brands.map((item: { figures: unknown }) => item.figures));
  });

  it("cuenta el borde de día en hora de Chile y respeta el alcance de marcas", async () => {
    const app = await makeApp();
    const store = await app.sacFlow.repository.snapshot();
    const template = store.interactions.find((item) => item.direction === "inbound" && item.type === "dm")!;
    const url = (from: string, to: string) => `/api/reports/sac?from=${from}&to=${to}&volumen=bruto`;
    const count = async (from: string, to: string, brandIds = "*") => {
      const brands = (await app.inject({ method: "GET", url: url(from, to), headers: actor("supervisor", brandIds) })).json().data.brands;
      return brands.find((item: { brandId: string }) => item.brandId === template.brandId)?.figures.volumenBruto ?? 0;
    };
    const before = { feb: await count("2026-02-28", "2026-02-28"), mar: await count("2026-03-01", "2026-03-01") };
    await app.sacFlow.repository.insertInteractions([{
      ...structuredClone(template),
      id: randomUUID(),
      externalId: `test-${randomUUID()}`,
      text: "¿Hasta qué hora atienden hoy en la tienda del centro?",
      status: "new",
      createdAt: "2026-03-01T02:30:00.000Z",
      updatedAt: "2026-03-01T02:30:00.000Z",
      version: 1,
      sacTriage: undefined,
      aiTriage: undefined,
      audit: [],
      metricoolRef: { conversationId: "conv-borde", recipient: "conv-borde", actorId: "conv-borde" },
    } as Interaction]);
    expect(await count("2026-02-28", "2026-02-28")).toBe(before.feb + 1);
    expect(await count("2026-03-01", "2026-03-01")).toBe(before.mar);

    // Otra marca en el alcance: la del mensaje no aparece.
    const other = store.brands.find((item) => item.id !== template.brandId)!.id;
    const scoped = (await app.inject({ method: "GET", url: url("2026-02-28", "2026-02-28"), headers: actor("supervisor", other) })).json().data.brands;
    expect(scoped.map((item: { brandId: string }) => item.brandId)).toEqual([other]);
  });

  it("valida el rango: fechas reales, en orden, hasta un año, y mes o rango pero no ambos", async () => {
    const app = await makeApp();
    const status = async (query: string, headers = actor("supervisor")) =>
      (await app.inject({ method: "GET", url: `/api/reports/sac?${query}`, headers })).statusCode;
    expect(await status("from=2025-12-01&to=2026-12-01")).toBe(200);
    expect(await status("from=2025-11-30&to=2026-12-01")).toBe(400);
    expect(await status("from=2026-12-15&to=2026-12-01")).toBe(400);
    expect(await status("from=2026-02-30&to=2026-03-02")).toBe(400);
    expect(await status("from=2026-12-01")).toBe(400);
    expect(await status("month=2026-12&from=2026-12-01&to=2026-12-15")).toBe(400);
    // Mismo permiso que el mes: sin «Ver métricas» ni Operación SAC, 403.
    expect(await status("from=2026-12-01&to=2026-12-15", { ...actor("agent"), "x-sac-role": "viewer" })).toBe(403);
  });
});
