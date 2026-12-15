/**
 * Nivel a mano (pedido del usuario, diciembre 2026: «los agentes podrían calificar si son críticos o
 * no, cambiar el nivel. Quitarlo»): gana sobre palabras gatillo e IA y se puede devolver a automático.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type SacFlowApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { criticalReasonOf } from "../../server/smart-display.js";
import type { Interaction } from "../../server/types.js";

const directories: string[] = [];
const apps: SacFlowApp[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function inbound(text: string, extra: Partial<Interaction> = {}): Interaction {
  return {
    id: "c1", brandId: "b1", channel: "instagram", type: "dm", direction: "inbound", status: "pending",
    text, customerName: "Cliente", customerHandle: "cliente", createdAt: "2026-12-14T23:05:00.000Z",
    category: "otro", sentiment: "neutral", confidence: 0.5, version: 1, source: "metricool", audit: [],
    ...extra,
  } as Interaction;
}
const manual = (level: "critical" | "high" | "normal") => ({ levelOverride: { level, at: "2026-12-15T12:00:00.000Z", byId: "u1", by: "Agente" } });

describe("nivel puesto a mano", () => {
  it("gana sobre la palabra gatillo y la IA", () => {
    expect(criticalReasonOf(inbound("Los voy a demandar", { metricoolRef: manual("normal") }))).toBeUndefined();
    expect(criticalReasonOf(inbound("Hola, ¿tienen talla 40?", { metricoolRef: manual("critical") }))).toBe("marcado por el equipo");
    expect(criticalReasonOf(inbound("Hola", { metricoolRef: manual("critical"), status: "replied" }))).toBeUndefined();
  });

  it("la ruta lo guarda, lo muestra y lo devuelve a automático", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "sac-level-"));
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
    await repository.insertInteractions([inbound("Los voy a demandar", {
      id: "lvl-1", externalId: "ext-lvl-1", brandId: brand.id, accountId: brand.account.id, source: "demo",
      createdAt: now, updatedAt: now, internalNotes: [],
    } as Partial<Interaction>)]);
    const headers = (role: "viewer" | "agent") => ({
      "x-sac-user-id": `user-${role}`, "x-sac-user-name": `Usuario ${role}`, "x-sac-tenant-id": "tenant-test",
      "x-sac-role": role, "x-sac-brand-ids": "*",
    });
    const put = (level: unknown, role: "viewer" | "agent" = "agent") => app.inject({
      method: "PUT", url: "/api/interactions/lvl-1/level", headers: headers(role), payload: { level },
    });

    const before = await repository.findInteraction("lvl-1");
    expect(criticalReasonOf(before!)).toBe("demanda");
    expect((await put("normal", "viewer")).statusCode).toBe(403);

    const set = await put("normal");
    expect(set.statusCode).toBe(200);
    expect(set.json().data.levelOverride).toMatchObject({ level: "normal", by: "Usuario agent" });
    expect(set.json().data.critical).toBeUndefined();
    const stored = await repository.findInteraction("lvl-1");
    expect(stored!.version).toBe(before!.version);
    expect(stored!.audit.at(-1)?.metadata).toMatchObject({ levelOverride: "normal" });

    const cleared = await put(null);
    expect(cleared.json().data.levelOverride).toBeUndefined();
    expect(cleared.json().data.critical).toBe(true);

    expect((await put("alta")).statusCode).toBe(400);
  });
});
