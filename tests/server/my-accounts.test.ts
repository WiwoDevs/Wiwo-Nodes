/**
 * «Mis cuentas»: la lectura local tolera basura y, con inicio de sesión, la elección se guarda por
 * persona en la base (vale en cualquier navegador). Correos y nombres ficticios.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type SacFlowApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { IdentityError, type IdentityService } from "../../server/identity.js";
import type { ActorContext } from "../../server/types.js";
import { parseMyAccounts } from "../../src/lib/my-accounts";
import { isSessionExpiredResponse } from "../../src/lib/session-expiry";

describe("Mis cuentas", () => {
  it("lee solo ids válidos, sin repetir", () => {
    expect(parseMyAccounts(JSON.stringify(["vans", "converse", "vans", 3, "", null]))).toEqual(["vans", "converse"]);
  });

  it("ignora valores corruptos o vacíos", () => {
    expect(parseMyAccounts(null)).toEqual([]);
    expect(parseMyAccounts("no-es-json")).toEqual([]);
    expect(parseMyAccounts(JSON.stringify({ vans: true }))).toEqual([]);
  });
});

describe("PUT /api/me/my-accounts", () => {
  const apps: SacFlowApp[] = [];
  const directories: string[] = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
  });

  it("guarda por persona y lo devuelve en /api/me; sin elegir nunca, no viaja", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "sac-flow-my-accounts-"));
    directories.push(directory);
    const config = loadConfig({
      METRICOOL_MODE: "demo",
      SAC_FLOW_DATA_FILE: path.join(directory, "store.json"),
      SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY: "test-automation-credentials-key-32-chars",
      SAC_FLOW_AUTH_MODE: "google",
      GOOGLE_OAUTH_CLIENT_ID: "cliente-de-prueba.apps.googleusercontent.com",
      GOOGLE_OAUTH_CLIENT_SECRET: "secreto-de-prueba",
      SAC_FLOW_API_KEY: "clave-api-de-prueba-mis-cuentas",
    }, directory);
    const actors: Record<string, ActorContext> = {
      ana: { userId: "g:1", displayName: "Ana", tenantId: "wiwo", role: "agent", brandIds: "all", source: "google", email: "ana@demo.test" },
      beto: { userId: "g:2", displayName: "Beto", tenantId: "wiwo", role: "agent", brandIds: "all", source: "google", email: "beto@demo.test" },
    };
    const identity: IdentityService = {
      config: config.auth,
      async resolveActor(cookie) {
        const actor = actors[cookie];
        if (!actor) throw new IdentityError(401, "SESSION_INVALID", "Sin sesión.");
        return actor;
      },
    };
    const app = await buildApp({ config, identity });
    apps.push(app);
    const as = (who: string) => ({ cookie: `wiwo_nodes_session=${who}` });
    const me = async (who: string) => (await app.inject({ method: "GET", url: "/api/me", headers: as(who) })).json().data;
    const save = (who: string, accountIds: unknown) => app.inject({ method: "PUT", url: "/api/me/my-accounts", headers: as(who), payload: { accountIds } });

    expect((await me("ana")).myAccountIds).toBeUndefined();
    const saved = await save("ana", ["cuenta-a", "cuenta-b", "cuenta-a"]);
    expect(saved.json().data).toEqual({ stored: true, myAccountIds: ["cuenta-a", "cuenta-b"] });
    expect((await me("ana")).myAccountIds).toEqual(["cuenta-a", "cuenta-b"]);
    // Es individual.
    expect((await me("beto")).myAccountIds).toBeUndefined();
    // Vaciar la lista se guarda (distinto de «nunca eligió»).
    await save("ana", []);
    expect((await me("ana")).myAccountIds).toEqual([]);
    expect((await save("ana", "no-es-lista")).statusCode).toBe(400);
    expect((await app.inject({ method: "PUT", url: "/api/me/my-accounts", payload: { accountIds: [] } })).statusCode).toBe(401);
  });
});

describe("Sesión vencida", () => {
  it("un 401 de la API vuelve al inicio de sesión, salvo las rutas de sesión", () => {
    expect(isSessionExpiredResponse("/api/stats/smart-display?scope=all", 401)).toBe(true);
    expect(isSessionExpiredResponse("http://localhost:5173/api/inbox/contacts", 401)).toBe(true);
    expect(isSessionExpiredResponse("/api/inbox/contacts", 403)).toBe(false);
    expect(isSessionExpiredResponse("/api/me", 401)).toBe(false);
    expect(isSessionExpiredResponse("/api/auth/dev/login", 401)).toBe(false);
    expect(isSessionExpiredResponse("/api/session", 401)).toBe(false);
    expect(isSessionExpiredResponse("https://otro.example/datos", 401)).toBe(false);
  });
});
