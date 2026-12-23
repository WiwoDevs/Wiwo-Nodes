/**
 * Reporte a Live de wiwo.me: conteo de mensajes respondidos por día (Santiago), actividad por
 * persona, idempotencia por external_id y nada de datos de clientes en lo que sale.
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type SacFlowApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { CredentialVault } from "../../server/credential-vault.js";
import type { Interaction, UserAccessRecord, WiwoMeConnection, WiwoMeLastResult } from "../../server/types.js";
import { buildDayReports, closedDays, WiwoMeLiveReporter } from "../../server/wiwo-me-live.js";

const KEY = "wmcp_llave-ficticia-0001";
const vault = new CredentialVault("clave-de-cifrado-ficticia-para-pruebas");

const users: UserAccessRecord[] = [
  { email: "ana@wiwo.test", name: "Ana Equipo" },
  { email: "beto@wiwo.test", name: "Beto Equipo" },
];

let seq = 0;
function inbound(over: Partial<Interaction> & { respondedAt?: string; by?: string }): Interaction {
  seq += 1;
  const { by, ...rest } = over;
  return {
    id: `i-${seq}`,
    brandId: "marca-1",
    direction: "inbound",
    source: "metricool",
    status: "replied",
    text: "Texto privado del cliente que nunca debe salir",
    audit: by
      ? [{ id: `a-${seq}`, at: over.respondedAt ?? "", action: "reply_sent", actor: "agent", detail: "", metadata: { respondedBy: by } }]
      : [],
    ...rest,
  } as unknown as Interaction;
}

/** Repositorio mínimo con una conexión guardada, como la deja Configuración. */
function memoryRepository(items: () => Interaction[]) {
  let connection: WiwoMeConnection | null = { encryptedKey: vault.encrypt({ key: KEY }), keyHint: "0001", connectedBy: "ana@wiwo.test", connectedAt: "2026-12-01T00:00:00.000Z", lastResult: {} };
  return {
    snapshot: async () => ({ interactions: items(), brands }),
    listUserAccess: async () => users,
    getWiwoMeConnection: async () => connection,
    saveWiwoMeConnection: async (next: WiwoMeConnection | null) => { connection = next; },
    saveWiwoMeResult: async (at: string, lastResult: WiwoMeLastResult) => { if (connection?.connectedAt === at) connection = { ...connection, lastResult }; },
  };
}

const respond = (id: unknown, structuredContent: Record<string, unknown>) =>
  new Response(JSON.stringify({ jsonrpc: "2.0", id, result: { content: [], structuredContent } }), { status: 200 });

const directories: string[] = [];
const apps: SacFlowApp[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const brands = [{ id: "marca-1", active: true }, { id: "oculta", active: false }];

describe("wiwo.me Live", () => {
  it("usa días de Santiago y espera a las 02:00 para cerrar ayer", () => {
    // 01:00 en Santiago (UTC-3): ayer todavía no se reporta.
    expect(closedDays(Date.parse("2026-12-09T04:00:00Z"), 3)).toEqual(["2026-12-06", "2026-12-07"]);
    // 09:00 en Santiago: ya se reporta ayer.
    expect(closedDays(Date.parse("2026-12-09T12:00:00Z"), 3)).toEqual(["2026-12-06", "2026-12-07", "2026-12-08"]);
  });

  it("cuenta respondidos por día y por persona, sin planilla, historial ni clientes ocultos", () => {
    const items = [
      inbound({ respondedAt: "2026-12-08T13:00:00Z", by: "Ana Equipo" }),
      inbound({ respondedAt: "2026-12-08T15:00:00Z", by: "Ana Equipo" }),
      inbound({ respondedAt: "2026-12-08T16:00:00Z" }),
      inbound({ respondedAt: "2026-12-08T17:00:00Z", by: "Alguien Sin Cuenta" }),
      inbound({ respondedAt: "2026-12-08T18:00:00Z", source: "planilla" }),
      inbound({ respondedAt: "2026-12-08T18:00:00Z", brandId: "oculta" }),
      inbound({ respondedAt: "2026-12-08T18:00:00Z", metricoolRef: { whatsapp: { history: true } } as Interaction["metricoolRef"] }),
      inbound({ respondedAt: "2026-12-09T02:00:00Z", by: "Beto Equipo" }), // 23:00 del 8 en Santiago
      inbound({ respondedAt: "2026-12-09T13:00:00Z", by: "Beto Equipo" }),
      inbound({}),
      { ...inbound({ respondedAt: "2026-12-08T13:00:00Z" }), direction: "outbound" } as Interaction,
    ];
    const [report] = buildDayReports(items, brands, users, ["2026-12-08"]);
    expect(report).toEqual({
      day: "2026-12-08",
      replied: 5,
      people: [
        { email: "ana@wiwo.test", replies: 2, lastAt: "2026-12-08T15:00:00Z" },
        { email: "beto@wiwo.test", replies: 1, lastAt: "2026-12-09T02:00:00Z" },
      ],
    });
  });

  it("manda cada día una vez, con fecha y external_id, y sin texto de clientes", async () => {
    const calls: Array<{ name: string; args: Record<string, unknown>; auth: string | null }> = [];
    let goals: unknown[] = [];
    const fetchStub = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      calls.push({ name: body.params.name, args: body.params.arguments, auth: new Headers(init.headers).get("authorization") });
      return respond(body.id, body.params.name === "live_report_progress" ? { aplicadas: goals.length, metas: goals } : { registrada: true });
    }) as unknown as typeof fetch;
    const repository = memoryRepository(() => [inbound({ respondedAt: "2026-12-08T13:00:00Z", by: "Ana Equipo" })]);
    const reporter = new WiwoMeLiveReporter({ repository, vault, mcpUrl: "http://127.0.0.1:9/api/mcp", fetch: fetchStub, now: () => Date.parse("2026-12-09T12:00:00Z") });

    // Sin una meta vinculada en wiwo.me, el día queda pendiente (la actividad sí entra).
    expect(await reporter.runOnce()).toMatchObject({ progressSent: 0, activitySent: 1, failed: 0 });
    expect((await reporter.view())?.lastResult).toMatchObject({ day: "2026-12-08", replied: 1, goals: 0 });

    // Se crea la meta después: en la siguiente vuelta recibe el día.
    goals = [{ id: "meta-1", aplicado: true }];
    expect(await reporter.runOnce()).toMatchObject({ progressSent: 1, activitySent: 0 });
    expect((await reporter.view())?.lastResult).toMatchObject({ day: "2026-12-08", replied: 1, goals: 1 });
    expect(calls.map((call) => call.name)).toEqual(["live_report_progress", "live_log_activity", "live_report_progress"]);
    expect(calls[2]!.args).toMatchObject({ source_key: "sac.respondidos", mode: "add", amount: 1, date: "2026-12-08", external_id: "sac:respondidos:2026-12-08" });
    expect(calls[1]!.args).toMatchObject({ email: "ana@wiwo.test", value: 1, external_id: "sac:actividad:2026-12-08:ana@wiwo.test" });
    expect(calls.every((call) => call.auth === `Bearer ${KEY}`)).toBe(true);
    expect(JSON.stringify(calls)).not.toContain("Texto privado");

    expect(await reporter.runOnce()).toMatchObject({ progressSent: 0, activitySent: 0 });
    expect(calls).toHaveLength(3);

    await reporter.disconnect();
    await reporter.runOnce();
    expect(calls).toHaveLength(3);
  });

  it("reintenta si wiwo.me no responde, no reintenta lo rechazado y se detiene con la llave revocada", async () => {
    let mode: "down" | "rejects" | "revoked" = "down";
    let count = 0;
    const fetchStub = (async (_url: string, init: RequestInit) => {
      count += 1;
      const body = JSON.parse(String(init.body));
      if (mode === "down") return new Response("", { status: 502 });
      if (mode === "revoked") return new Response("{}", { status: 401 });
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { isError: true, content: [{ type: "text", text: "Esa persona todavía no entra a wiwo.me." }] } }), { status: 200 });
    }) as unknown as typeof fetch;
    const options = { vault, mcpUrl: "http://127.0.0.1:9/api/mcp", fetch: fetchStub, now: () => Date.parse("2026-12-09T12:00:00Z") };
    const items = () => [inbound({ respondedAt: "2026-12-08T13:00:00Z", by: "Ana Equipo" })];
    const reporter = new WiwoMeLiveReporter({ ...options, repository: memoryRepository(items) });
    expect(await reporter.runOnce()).toMatchObject({ failed: 2 });
    expect((await reporter.view())?.lastResult.error).toBe("unreachable");
    mode = "rejects";
    expect(await reporter.runOnce()).toMatchObject({ skipped: 2, failed: 0 });
    expect((await reporter.view())?.lastResult.error).toBeUndefined();
    const before = count;
    await reporter.runOnce();
    expect(count).toBe(before);

    mode = "revoked";
    const revoked = new WiwoMeLiveReporter({ ...options, repository: memoryRepository(items) });
    await revoked.runOnce();
    expect(count).toBe(before + 1);
    expect((await revoked.view())?.lastResult.error).toBe("invalid_key");
  });

  it("se conecta desde Configuración: comprueba la llave, la guarda cifrada y nunca la devuelve", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "wiwo-me-"));
    directories.push(directory);
    const storeFile = path.join(directory, "store.json");
    const config = loadConfig({
      METRICOOL_MODE: "live",
      METRICOOL_API_TOKEN: "token-de-prueba-nunca-registrado",
      METRICOOL_ACCOUNTS_JSON: JSON.stringify({ "account-01": { userId: "user-1", blogId: "blog-1" } }),
      SAC_FLOW_API_KEY: "clave-api-de-prueba-wiwo-me",
      SAC_FLOW_DATA_FILE: storeFile,
      SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY: "clave-de-cifrado-ficticia-para-pruebas",
      SAC_FLOW_DISABLE_OUTBOUND_SENDS: "true",
      SAC_FLOW_ENABLE_MANUAL_REPLIES: "false",
      SAC_FLOW_WIWO_TALK_SYNC_MINUTES: "0",
    }, directory);
    const apps_: Record<string, string> = { [KEY]: "sac", "wmcp_llave-de-otra-app-02": "metriq" };
    const app = await buildApp({
      config,
      wiwoMeFetch: (async (_url: string, init: RequestInit) => {
        const owner = apps_[new Headers(init.headers).get("authorization")!.replace("Bearer ", "")];
        const body = JSON.parse(String(init.body));
        return owner ? respond(body.id, { app: owner, metas: [] }) : new Response("{}", { status: 401 });
      }) as unknown as typeof fetch,
    });
    apps.push(app);
    const headers = { "x-api-key": "clave-api-de-prueba-wiwo-me" };
    const put = (key: string) => app.inject({ method: "PUT", url: "/api/wiwo-me/connection", headers, payload: { key } });

    expect((await app.inject({ method: "GET", url: "/api/wiwo-me/connection" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/wiwo-me/connection", headers })).json().data.connection).toBeNull();
    expect((await put("no-es-una-llave-de-wiwo")).statusCode).toBe(400);
    expect((await put("wmcp_llave-inventada-0009")).json().error.code).toBe("WIWO_ME_KEY_INVALID");
    expect((await put("wmcp_llave-de-otra-app-02")).json().error.code).toBe("WIWO_ME_KEY_OTHER_APP");

    const saved = await put(KEY);
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data.connection).toMatchObject({ keyHint: "0001" });
    expect(saved.body).not.toContain(KEY);
    await app.sacFlow.wiwoMeLive!.runFresh();
    expect(await readFile(storeFile, "utf8")).not.toContain(KEY);
    expect((await app.inject({ method: "GET", url: "/api/wiwo-me/connection", headers })).json().data.connection.lastResult.checkedAt).toBeTruthy();

    const removed = await app.inject({ method: "DELETE", url: "/api/wiwo-me/connection", headers });
    expect(removed.json().data.connection).toBeNull();
  });

  it("solo acepta https para wiwo.me, salvo localhost", () => {
    const base = { SAC_FLOW_DEMO_MODE: "true" } as NodeJS.ProcessEnv;
    expect(loadConfig(base).wiwoMeMcpUrl).toBe("https://wiwo.me/api/mcp");
    expect(loadConfig({ ...base, WIWO_ME_MCP_URL: "http://127.0.0.1:8080/api/mcp" }).wiwoMeMcpUrl).toBe("http://127.0.0.1:8080/api/mcp");
    expect(() => loadConfig({ ...base, WIWO_ME_MCP_URL: "http://wiwo.me/api/mcp" })).toThrow(/https/);
  });
});
