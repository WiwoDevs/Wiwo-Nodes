/**
 * Etiquetas libres en los casos (pedido del usuario, diciembre 2026): las pone quien puede
 * clasificar, no suben la versión, quedan auditadas, se sugieren por marca y se cuentan y filtran
 * en Reportes y el Excel del mes.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type SacFlowApp } from "../../server/app.js";
import { countTags, normalizeTag, normalizeTags, sumTagCounts, tagsOf } from "../../server/case-tags.js";
import { loadConfig } from "../../server/config.js";
import { buildSacReport } from "../../server/sac-report.js";
import type { Brand, Interaction } from "../../server/types.js";

const directories: string[] = [];
const apps: SacFlowApp[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function inbound(id: string, text: string, extra: Partial<Interaction> = {}): Interaction {
  return {
    id, brandId: "b1", channel: "instagram", type: "dm", direction: "inbound", status: "pending",
    text, customerName: "Cliente", customerHandle: "cliente", createdAt: "2026-12-10T15:00:00.000Z",
    category: "otro", sentiment: "neutral", confidence: 0.5, version: 1, source: "metricool", audit: [],
    ...extra,
  } as Interaction;
}
const tagged = (...values: string[]) => ({ tags: { values, at: "2026-12-10T16:00:00.000Z", byId: "u1", by: "Agente" } });

describe("normalización de etiquetas", () => {
  it("une mayúsculas, espacios y el # inicial, y quita repetidas", () => {
    expect(normalizeTag("  #Cambio   de Talla ")).toBe("cambio de talla");
    expect(normalizeTag("   ")).toBe("");
    expect(normalizeTag("x".repeat(80))).toHaveLength(40);
    expect(normalizeTags(["Influencer", "influencer ", "", "Pedido atrasado"])).toEqual(["influencer", "pedido atrasado"]);
  });

  it("solo cuentan en mensajes del cliente", () => {
    expect(tagsOf(inbound("a", "Hola", { metricoolRef: tagged("influencer") }))).toEqual(["influencer"]);
    expect(tagsOf(inbound("b", "Hola", { direction: "outbound", metricoolRef: tagged("influencer") }))).toEqual([]);
    expect(countTags([
      inbound("a", "x", { metricoolRef: tagged("influencer", "cambio de talla") }),
      inbound("b", "x", { metricoolRef: tagged("cambio de talla") }),
    ])).toEqual([{ tag: "cambio de talla", count: 2 }, { tag: "influencer", count: 1 }]);
    expect(sumTagCounts([[{ etiqueta: "a", mensajes: 1, casosSac: 1 }], [{ etiqueta: "a", mensajes: 2, casosSac: 0 }]]))
      .toEqual([{ etiqueta: "a", mensajes: 3, casosSac: 1 }]);
  });
});

describe("etiquetas en el reporte SAC", () => {
  const brand = { id: "b1", name: "Marca", account: { channels: ["instagram"] } } as unknown as Brand;
  const items = [
    inbound("m1", "Quiero cambiar la talla de mi polera", { metricoolRef: tagged("cambio de talla") }),
    inbound("m2", "Mi pedido no ha llegado y ya pasaron 10 días", { metricoolRef: tagged("pedido atrasado", "cambio de talla") }),
    inbound("m3", "¿Tienen stock de la chaqueta azul?"),
    inbound("m4", "Fuera del mes", { createdAt: "2026-11-10T15:00:00.000Z", metricoolRef: tagged("cambio de talla") }),
  ];
  const options = { from: "2026-12-01", to: "2026-12-31", label: "Diciembre 2026" };

  it("cuenta mensajes por etiqueta en el mes", () => {
    const figures = buildSacReport(brand, items, options);
    expect(figures.volumenBruto).toBe(3);
    expect(figures.etiquetas.map(({ etiqueta, mensajes }) => [etiqueta, mensajes]))
      .toEqual([["cambio de talla", 2], ["pedido atrasado", 1]]);
  });

  it("el filtro deja solo los mensajes con la etiqueta, sin achicar la tabla", () => {
    const figures = buildSacReport(brand, items, { ...options, etiqueta: "Cambio de Talla" });
    expect(figures.volumenBruto).toBe(2);
    expect(figures.etiquetas).toHaveLength(2);
    expect(buildSacReport(brand, items, { ...options, etiqueta: "no existe" }).volumenBruto).toBe(0);
  });
});

describe("rutas de etiquetas", () => {
  it("guardan sin subir la versión, auditan, sugieren y llegan a Reportes y al Excel", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "sac-tags-"));
    directories.push(directory);
    const config = loadConfig({
      METRICOOL_MODE: "demo",
      SAC_FLOW_DATA_FILE: path.join(directory, "store.json"),
      SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY: "test-automation-credentials-key-32-chars",
      SAC_FLOW_TRUST_ACTOR_HEADERS: "true",
    }, directory);
    const app = await buildApp({ config });
    apps.push(app);
    const repository = app.sacFlow.repository;
    const brand = (await repository.snapshot()).brands[0]!;
    const now = new Date().toISOString();
    await repository.insertInteractions([
      inbound("tag-1", "Quiero cambiar la talla", {
        externalId: "ext-tag-1", brandId: brand.id, accountId: brand.account.id, source: "demo",
        createdAt: now, updatedAt: now, internalNotes: [],
      } as Partial<Interaction>),
      inbound("tag-out", "Respuesta del equipo", {
        externalId: "ext-tag-out", brandId: brand.id, accountId: brand.account.id, source: "demo", direction: "outbound",
        createdAt: now, updatedAt: now, internalNotes: [],
      } as Partial<Interaction>),
    ]);
    const headers = (role: "viewer" | "agent" | "supervisor") => ({
      "x-sac-user-id": `user-${role}`, "x-sac-user-name": `Usuario ${role}`, "x-sac-tenant-id": "tenant-test",
      "x-sac-role": role, "x-sac-brand-ids": "*",
    });
    const put = (tags: unknown, role: "viewer" | "agent" = "agent", id = "tag-1") => app.inject({
      method: "PUT", url: `/api/interactions/${id}/tags`, headers: headers(role), payload: { tags },
    });

    const before = await repository.findInteraction("tag-1");
    expect((await put(["influencer"], "viewer")).statusCode).toBe(403);
    expect((await put(["influencer"], "agent", "tag-out")).statusCode).toBe(422);
    expect((await put(Array.from({ length: 9 }, (_, index) => `t${index}`))).statusCode).toBe(422);

    const set = await put(["Cambio de talla", " cambio de TALLA", "Influencer"]);
    expect(set.statusCode).toBe(200);
    expect(set.json().data.tags).toEqual(["cambio de talla", "influencer"]);
    const stored = await repository.findInteraction("tag-1");
    expect(stored!.version).toBe(before!.version);
    expect(stored!.status).toBe(before!.status);
    expect(stored!.audit.at(-1)?.detail).toBe("Etiquetas: agregó «cambio de talla», «influencer».");

    // La misma lista no vuelve a auditar.
    await put(["cambio de talla", "influencer"]);
    expect((await repository.findInteraction("tag-1"))!.audit).toHaveLength(stored!.audit.length);

    const suggestions = await app.inject({ method: "GET", url: `/api/brands/${brand.id}/tags`, headers: headers("agent") });
    expect(suggestions.json().data).toEqual(expect.arrayContaining([{ tag: "cambio de talla", count: 1 }, { tag: "influencer", count: 1 }]));

    const month = now.slice(0, 7);
    const report = await app.inject({ method: "GET", url: `/api/reports/sac?month=${month}&etiqueta=Influencer`, headers: headers("supervisor") });
    expect(report.statusCode).toBe(200);
    expect(report.json().data.etiqueta).toBe("influencer");
    expect(report.json().data.etiquetas).toEqual(expect.arrayContaining([expect.objectContaining({ etiqueta: "influencer", mensajes: 1 })]));
    const tagged = report.json().data.brands.filter((item: { figures: { volumenBruto: number } }) => item.figures.volumenBruto > 0);
    expect(tagged).toHaveLength(1);
    expect(tagged[0].brandId).toBe(brand.id);
    expect(tagged[0].figures.volumenBruto).toBe(1);

    const exported = await app.inject({ method: "GET", url: "/api/export/xlsx", headers: headers("supervisor") });
    expect(exported.statusCode).toBe(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(exported.rawPayload as unknown as ArrayBuffer);
    const sheet = workbook.getWorksheet("Etiquetas")!;
    const rows = sheet.getSheetValues().slice(2).map((row) => (row as unknown[]).slice(1));
    expect(rows).toEqual(expect.arrayContaining([[brand.name, "influencer", 1], [brand.name, "cambio de talla", 1]]));

    const cleared = await put([]);
    expect(cleared.json().data.tags).toBeUndefined();
    expect((await repository.findInteraction("tag-1"))!.audit.at(-1)?.detail).toBe("Etiquetas: quitó «cambio de talla», «influencer».");
  });
});
