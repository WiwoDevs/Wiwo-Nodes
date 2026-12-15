/**
 * Ocultar, marcar como spam o eliminar un comentario solo dentro de wiwo.sac. Datos ficticios.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type SacFlowApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { isReceivedMessage } from "../../server/figures.js";
import type { Interaction } from "../../server/types.js";

const apps: SacFlowApp[] = [];
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function headers(role: "viewer" | "agent") {
  return {
    "x-sac-user-id": `user-${role}`,
    "x-sac-user-name": `Usuario ${role}`,
    "x-sac-tenant-id": "tenant-test",
    "x-sac-role": role,
    "x-sac-brand-ids": "*",
  };
}

async function makeApp() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "sac-flow-local-action-"));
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

let sequence = 0;
function inbound(type: Interaction["type"], brandId: string, accountId: string): Interaction {
  sequence += 1;
  const now = new Date().toISOString();
  return {
    id: `local-${sequence}`,
    externalId: `ext-local-${sequence}`,
    brandId,
    accountId,
    channel: "instagram",
    type,
    direction: "inbound",
    customerName: `persona_${sequence}`,
    customerHandle: `@persona_${sequence}`,
    text: "Comentario ficticio de prueba",
    category: "sin_clasificar",
    sentiment: "neutral",
    confidence: 0,
    status: "pending",
    source: "demo",
    version: 1,
    createdAt: now,
    updatedAt: now,
    internalNotes: [],
    audit: [],
  } as Interaction;
}

describe("Acciones locales sobre comentarios", () => {
  it("oculta, marca como spam y elimina solo en wiwo.sac, sin tocar la red", async () => {
    const app = await makeApp();
    const brand = (await app.sacFlow.repository.snapshot()).brands[0]!;
    const [hidden, spam, deleted, dm] = [
      inbound("comment", brand.id, brand.account.id),
      inbound("comment", brand.id, brand.account.id),
      inbound("review", brand.id, brand.account.id),
      inbound("dm", brand.id, brand.account.id),
    ];
    await app.sacFlow.repository.insertInteractions([hidden!, spam!, deleted!, dm!]);
    const act = (id: string, action: string, role: "viewer" | "agent" = "agent", expectedVersion = 1) => app.inject({
      method: "POST",
      url: `/api/interactions/${id}/local-action`,
      headers: headers(role),
      payload: { action, expectedVersion },
    });

    expect((await act(hidden!.id, "hide", "viewer")).statusCode).toBe(403);
    expect((await act(dm!.id, "hide")).json().error.code).toBe("COMMENTS_ONLY");

    const hide = await act(hidden!.id, "hide");
    expect(hide.statusCode).toBe(200);
    expect(hide.json().meta.externalWrites).toBe(false);
    expect((await act(hidden!.id, "spam")).statusCode).toBe(409);
    expect((await act(spam!.id, "spam")).statusCode).toBe(200);
    expect((await act(deleted!.id, "delete")).statusCode).toBe(200);

    const saved = async (id: string) => (await app.sacFlow.repository.findInteraction(id))!;
    expect(await saved(hidden!.id)).toMatchObject({ status: "resolved", statusReason: { code: "hidden_local" } });
    expect((await saved(hidden!.id)).sacTriage).toBeUndefined();
    expect(await saved(spam!.id)).toMatchObject({ status: "resolved", statusReason: { code: "spam" }, sacTriage: { esCasoSac: false, modelo: "manual" } });
    const removed = await saved(deleted!.id);
    expect(removed).toMatchObject({ status: "resolved", statusReason: { code: "deleted_local" } });
    expect(removed.audit.at(-1)?.metadata).toMatchObject({ localAction: "delete" });

    // Ocultado y spam siguen contando como recibidos; eliminado sale de las cifras.
    expect(isReceivedMessage(await saved(hidden!.id))).toBe(true);
    expect(isReceivedMessage(await saved(spam!.id))).toBe(true);
    expect(isReceivedMessage(removed)).toBe(false);
  });
});
