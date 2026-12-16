/**
 * Reportes → Menciones: quién mencionó a cada marca en una historia, cuántas veces y cuándo, con
 * la marca manual de influencer. Datos ficticios.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type SacFlowApp } from "../../server/app.js";
import { buildBrandMentions, isEmptyMentionProfile, mentionPersonKey } from "../../server/brand-mentions.js";
import { loadConfig } from "../../server/config.js";
import { buildMentionsWorkbook } from "../../server/excel-export.js";
import type { GoogleOAuthClient } from "../../server/google-auth.js";
import { JsonRepository } from "../../server/repository.js";
import type { Brand, Interaction } from "../../server/types.js";

function brand(id: string): Brand {
  return {
    id,
    name: `Marca ${id}`,
    color: "#000",
    active: true,
    account: { id: `acc-${id}`, brandId: id, name: id, handle: `@${id}`, channels: ["instagram"], active: true },
  } as Brand;
}

let counter = 0;
function mention(brandId: string, handle: string, createdAt: string, extra: Partial<Interaction> = {}): Interaction {
  counter += 1;
  const id = `mention-${counter}`;
  return {
    id,
    externalId: id,
    brandId,
    accountId: `acc-${brandId}`,
    channel: "instagram",
    type: "dm",
    direction: "inbound",
    customerName: `Persona ${handle}`,
    customerHandle: `@${handle}`,
    text: "Mención en una historia",
    category: "sin_clasificar",
    sentiment: "neutral",
    confidence: 0.55,
    status: "resolved",
    source: "metricool",
    createdAt,
    updatedAt: createdAt,
    version: 1,
    internalNotes: [],
    audit: [],
    metricoolRef: {
      conversationId: `${brandId}-${handle}`,
      contentContext: { kind: "story_mention", mediaUrls: ["https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1"] },
    },
    ...extra,
  } as Interaction;
}

const BRANDS = [brand("a"), brand("b")];

describe("buildBrandMentions", () => {
  it("cuenta por persona y día de Chile, une marcas y deja fuera lo que no es mención", () => {
    const items = [
      mention("a", "creadora_uno", "2026-11-05T15:00:00.000Z"),
      mention("a", "Creadora_Uno", "2026-11-20T15:00:00.000Z"),
      mention("b", "creadora_uno", "2026-11-21T15:00:00.000Z"),
      // 1 dic 01:00 UTC = 30 nov 22:00 en Chile: cuenta en noviembre.
      mention("a", "creador_dos", "2026-12-01T01:00:00.000Z"),
      // Del mes anterior: no cuenta en el periodo, sí en el total histórico.
      mention("a", "creadora_uno", "2026-10-10T15:00:00.000Z"),
      // Nada de esto es una mención en una historia recibida.
      mention("a", "otra", "2026-11-06T15:00:00.000Z", { metricoolRef: { contentContext: { kind: "text" } } }),
      mention("a", "saliente", "2026-11-06T15:00:00.000Z", { direction: "outbound" }),
      mention("a", "planilla", "2026-11-06T15:00:00.000Z", { source: "planilla" }),
      // Marca que no está en el alcance.
      mention("z", "fuera", "2026-11-06T15:00:00.000Z"),
    ];
    const report = buildBrandMentions(BRANDS, items, { from: "2026-11-01", to: "2026-11-30" });
    expect(report.totals).toEqual({ mentions: 4, people: 2, influencers: 0, recurring: 1 });
    const [first, second] = report.people;
    expect(first).toMatchObject({
      handle: "creadora_uno",
      count: 3,
      historicCount: 4,
      historicFirstAt: "2026-10-10T15:00:00.000Z",
      firstAt: "2026-11-05T15:00:00.000Z",
      lastAt: "2026-11-21T15:00:00.000Z",
      brands: [{ brandId: "a", brandName: "Marca a", count: 2 }, { brandId: "b", brandName: "Marca b", count: 1 }],
    });
    expect(first!.mentions[0]).toMatchObject({ brandId: "b", storyUrl: expect.stringMatching(/^https:\/\//) });
    expect(second).toMatchObject({ handle: "creador_dos", count: 1 });
    expect(report.byBrand).toEqual([
      { brandId: "a", brandName: "Marca a", mentions: 3, people: 2 },
      { brandId: "b", brandName: "Marca b", mentions: 1, people: 1 },
    ]);
  });

  it("pone primero a los influencers marcados y no guarda usuarios en la clave", () => {
    const items = [
      mention("a", "frecuente", "2026-11-02T15:00:00.000Z"),
      mention("a", "frecuente", "2026-11-03T15:00:00.000Z"),
      mention("a", "influencer", "2026-11-04T15:00:00.000Z"),
    ];
    const key = mentionPersonKey(items[2]!);
    expect(key).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(key).not.toContain("influencer");
    // Mismo usuario en otra marca = misma persona.
    expect(mentionPersonKey(mention("b", "INFLUENCER", "2026-11-05T15:00:00.000Z"))).toBe(key);
    const report = buildBrandMentions(BRANDS, items, {
      from: "2026-11-01",
      to: "2026-11-30",
      profiles: [{ personKey: key, influencer: true, followers: 12000, note: "Campaña", updatedAt: "2026-11-10T00:00:00.000Z", updatedBy: "x" }],
    });
    expect(report.people.map((person) => person.handle)).toEqual(["influencer", "frecuente"]);
    expect(report.people[0]).toMatchObject({ influencer: true, followers: 12000, note: "Campaña" });
    expect(report.people[1]).toMatchObject({ influencer: false });
    expect(report.people[1]!.followers).toBeUndefined();
    expect(report.totals.influencers).toBe(1);
  });

  it("una marca vacía no se guarda", () => {
    expect(isEmptyMentionProfile({ personKey: "k", influencer: false, updatedAt: "", updatedBy: "" })).toBe(true);
    expect(isEmptyMentionProfile({ personKey: "k", influencer: false, followers: 0, updatedAt: "", updatedBy: "" })).toBe(false);
  });

  it("el Excel trae personas, cada mención y el resumen, sin fórmulas inyectadas", async () => {
    const items = [
      mention("a", "uno", "2026-11-02T15:00:00.000Z"),
      // El nombre más reciente es el que se muestra.
      mention("b", "uno", "2026-11-03T15:00:00.000Z", { customerName: "=HYPERLINK(\"x\")" }),
    ];
    const report = buildBrandMentions(BRANDS, items, { from: "2026-11-01", to: "2026-11-30", itemsPerPerson: Number.POSITIVE_INFINITY });
    const buffer = await buildMentionsWorkbook(report, "Noviembre 2026", new Map(BRANDS.map((item) => [item.id, item.name])));
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const people = workbook.getWorksheet("Personas")!;
    expect(people.rowCount).toBe(2);
    expect(String(people.getRow(2).getCell(1).value)).toMatch(/^'=/);
    expect(people.getRow(2).getCell(11).value).toBe("Sin dato");
    expect(workbook.getWorksheet("Menciones")!.rowCount).toBe(3);
    expect(workbook.getWorksheet("Resumen")!.getRow(2).getCell(1).value).toBe("Marca a");
  });
});

describe("repositorio JSON", () => {
  const directories: string[] = [];
  afterEach(async () => {
    await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
  });

  it("guarda, reemplaza y borra la marca de una persona", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "sac-flow-mentions-"));
    directories.push(directory);
    const repository = new JsonRepository(path.join(directory, "store.json"));
    await repository.initialize();
    const base = { personKey: "clave-de-prueba-0001", updatedAt: "2026-11-01T00:00:00.000Z", updatedBy: "x" };
    await repository.saveMentionProfile({ ...base, influencer: true });
    await repository.saveMentionProfile({ ...base, influencer: true, followers: 500 });
    expect(await repository.listMentionProfiles()).toEqual([{ ...base, influencer: true, followers: 500 }]);
    await repository.saveMentionProfile({ ...base, influencer: false });
    expect(await repository.listMentionProfiles()).toEqual([]);
  });
});

describe("API de menciones", () => {
  const apps: SacFlowApp[] = [];
  const directories: string[] = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
  });

  async function makeApp() {
    const directory = await mkdtemp(path.join(os.tmpdir(), "sac-flow-mentions-api-"));
    directories.push(directory);
    const allowlist = path.join(directory, "allowed-users.json");
    await writeFile(allowlist, JSON.stringify({ users: [] }));
    const config = loadConfig({
      METRICOOL_MODE: "demo",
      SAC_FLOW_DATA_FILE: path.join(directory, "store.json"),
      SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY: "test-automation-credentials-key-32-chars",
      SAC_FLOW_AUTH_MODE: "google",
      GOOGLE_OAUTH_CLIENT_ID: "cliente.apps.googleusercontent.com",
      GOOGLE_OAUTH_CLIENT_SECRET: "secreto",
      SAC_FLOW_AUTH_ALLOWED_USERS_FILE: allowlist,
      SAC_FLOW_AUTH_ADMIN_EMAILS: "jefa@demo.test",
      SAC_FLOW_AUTH_SUPERVISOR_EMAILS: "super@demo.test",
      SAC_FLOW_AUTH_ALLOWED_DOMAINS: "demo.test",
    }, directory);
    const current = { email: "", name: "" };
    let nonce = "";
    const googleClient: GoogleOAuthClient = {
      async generateCodeVerifierAsync() { return { codeVerifier: "verificador", codeChallenge: "desafio" }; },
      generateAuthUrl(options) {
        nonce = String(options.nonce);
        const url = new URL("https://accounts.google.test/o/oauth2/v2/auth");
        url.searchParams.set("state", String(options.state));
        return url.toString();
      },
      async getToken() { return { tokens: { id_token: "id-token" } }; },
      async verifyIdToken() {
        return { getPayload: () => ({ sub: current.email, nonce, email: current.email, email_verified: true, name: current.name }) };
      },
    };
    const app = await buildApp({ config, googleClient });
    apps.push(app);
    const signIn = async (email: string, name: string) => {
      current.email = email;
      current.name = name;
      const start = await app.inject({ method: "GET", url: "/api/auth/google/start" });
      const state = new URL(String(start.headers.location)).searchParams.get("state") ?? "";
      const cookies = (value: string | string[] | undefined) => (Array.isArray(value) ? value : value ? [value] : []);
      const flow = cookies(start.headers["set-cookie"]).find((value) => value.startsWith("wiwo_nodes_session_oauth="))?.split(";", 1)[0];
      const callback = await app.inject({ method: "GET", url: `/api/auth/google/callback?code=c&state=${state}`, headers: flow ? { cookie: flow } : {} });
      const session = cookies(callback.headers["set-cookie"])
        .find((value) => value.startsWith("wiwo_nodes_session=") && !value.includes("Max-Age=0"))?.split(";", 1)[0];
      if (!session) throw new Error(`No se pudo iniciar sesión como ${email}`);
      return session;
    };
    return { app, signIn };
  }

  function chileMonth(offset = 0): string {
    const now = new Date(Date.now() - offset * 31 * 86_400_000);
    return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit" }).format(now).slice(0, 7);
  }

  it("lista las menciones de la demo, marca un influencer y exporta el Excel", async () => {
    const { app, signIn } = await makeApp();
    const supervisor = await signIn("super@demo.test", "Super Visora");
    // Las menciones de la demo van de 1 a 40 días atrás: se suman este mes y el anterior.
    const load = async (month: string) => (await app.inject({ method: "GET", url: `/api/reports/mentions?month=${month}`, headers: { cookie: supervisor } })).json().data;
    const months = [await load(chileMonth()), await load(chileMonth(1))];
    expect(months.reduce((sum, data) => sum + data.totals.mentions, 0)).toBeGreaterThanOrEqual(11);
    const data = months.find((item) => item.people.length)!;
    const person = data.people[0];
    expect(person.handle).toMatch(/^creadora_demo_\d$/);

    const saved = await app.inject({
      method: "PUT",
      url: "/api/reports/mentions/profiles",
      headers: { cookie: supervisor },
      payload: { personKey: person.personKey, influencer: true, followers: 25000, note: "Embajadora" },
    });
    expect(saved.statusCode).toBe(200);
    const again = await load(data.month);
    expect(again.people[0]).toMatchObject({ personKey: person.personKey, influencer: true, followers: 25000, note: "Embajadora" });
    expect(again.totals.influencers).toBe(1);

    const unknown = await app.inject({
      method: "PUT", url: "/api/reports/mentions/profiles", headers: { cookie: supervisor },
      payload: { personKey: "clave-que-no-existe-0001", influencer: true },
    });
    expect(unknown.statusCode).toBe(404);

    const excel = await app.inject({ method: "GET", url: `/api/reports/mentions/export?month=${data.month}`, headers: { cookie: supervisor } });
    expect(excel.statusCode).toBe(200);
    expect(excel.headers["content-disposition"]).toContain(`menciones-${data.month}.xlsx`);

    // Elegir cuentas recorta el reporte a esas cuentas.
    const brandId = again.byBrand[0].brandId as string;
    const only = (await app.inject({ method: "GET", url: `/api/reports/mentions?month=${data.month}&brandIds=${brandId}`, headers: { cookie: supervisor } })).json().data;
    expect(only.byBrand.map((item: { brandId: string }) => item.brandId)).toEqual([brandId]);
  });

  it("un agente no puede marcar influencers", async () => {
    const { app, signIn } = await makeApp();
    const jefa = await signIn("jefa@demo.test", "Jefa");
    await app.inject({ method: "PUT", url: "/api/admin/users/role", headers: { cookie: jefa }, payload: { email: "agente@demo.test", role: "agent" } });
    const agente = await signIn("agente@demo.test", "Agente");
    const response = await app.inject({
      method: "PUT", url: "/api/reports/mentions/profiles", headers: { cookie: agente },
      payload: { personKey: "clave-de-prueba-0001", influencer: true },
    });
    expect(response.statusCode).toBe(403);
  });
});
