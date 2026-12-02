/**
 * Plazo de contacto prometido por la IA: lectura del plazo, avisos en la campana y correos al
 * responsable y a los supervisores cuando vence sin respuesta.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type SacFlowApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { parsePromisedContact } from "../../server/promised-contact.js";
import { promiseRecipients, type MailMessage } from "../../server/promised-contact-alerts.js";
import { publicInboxInteraction } from "../../server/inbox-contacts.js";
import { buildNotifications } from "../../src/lib/notifications.js";
import type { Interaction as ServerInteraction, UserAccessRecord } from "../../server/types.js";
import type { Interaction } from "../../src/types.js";

const NOW = Date.parse("2026-12-02T15:00:00.000Z"); // miércoles
const apps: SacFlowApp[] = [];
const directories: string[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("plazo prometido en el texto", () => {
  it("reconoce minutos, horas, días (hábiles) y mañana", () => {
    const at = (text: string) => parsePromisedContact(text, NOW);
    expect(at("Te contactaremos en 30 minutos.")).toEqual({ dueAt: "2026-12-02T15:30:00.000Z", label: "30 minutos" });
    expect(at("Una persona te escribirá dentro de 2 horas")).toMatchObject({ label: "2 horas", dueAt: "2026-12-02T17:00:00.000Z" });
    expect(at("Te responderemos en las próximas 24 horas")).toMatchObject({ label: "24 horas" });
    expect(at("Lo revisamos en un plazo máximo de dos días")).toMatchObject({ label: "2 días" });
    expect(at("Te contactaremos en una hora")).toMatchObject({ label: "1 hora" });
    // Miércoles + 3 días hábiles = lunes.
    expect(at("Te responderemos en 3 días hábiles")).toEqual({ dueAt: "2026-12-07T15:00:00.000Z", label: "3 días hábiles" });
    expect(at("Mañana te contactamos por este medio")).toMatchObject({ label: "mañana" });
    expect(at("Una persona te responderá a la brevedad")).toBeUndefined();
    expect(at("Mañana abrimos a las 10")).toBeUndefined();
    expect(at("El envío llega en 3 meses")).toBeUndefined();
    expect(at("Te contactaremos en 400 días")).toBeUndefined();
  });

  it("solo sale en casos abiertos", () => {
    const base = {
      id: "i1", brandId: "b", accountId: "a", channel: "instagram", type: "dm", direction: "inbound", status: "escalated",
      text: "hola", createdAt: new Date(NOW).toISOString(), customerHandle: "x", customerName: "X",
      metricoolRef: { aiAgent: { promise: { at: new Date(NOW).toISOString(), dueAt: new Date(NOW + 60_000).toISOString(), label: "1 minuto" } } },
      audit: [],
    } as unknown as ServerInteraction;
    expect(publicInboxInteraction(base).aiPromise).toMatchObject({ label: "1 minuto" });
    expect(publicInboxInteraction({ ...base, status: "replied" }).aiPromise).toBeUndefined();
  });
});

describe("destinatarios y campana", () => {
  const users: UserAccessRecord[] = [
    { email: "ana@demo.test", name: "Ana Pérez", role: "agent" },
    { email: "sup@demo.test", name: "Supervisora", role: "supervisor" },
    { email: "oculta@demo.test", name: "Otra", role: "supervisor", hiddenBrandIds: ["b"] },
    { email: "lector@demo.test", name: "Lector", role: "reader" },
  ];

  it("escribe al responsable y a los supervisores que ven la marca", () => {
    const interaction = { brandId: "b", assignedTo: { userId: "google:1", displayName: "Ana Pérez" } } as ServerInteraction;
    expect(promiseRecipients(interaction, users).sort()).toEqual(["ana@demo.test", "sup@demo.test"]);
    expect(promiseRecipients({ brandId: "b" } as ServerInteraction, users)).toEqual(["sup@demo.test"]);
  });

  it("la campana muestra el plazo vencido primero, al responsable o a supervisores", () => {
    const row = (id: string, overrides: Partial<Interaction>): Interaction => ({
      id, contactKey: `c-${id}`, accountId: "a", brandName: "Marca", brandInitials: "M", customerName: id, customerHandle: id,
      platform: "instagram", kind: "dm", direction: "inbound", preview: "hola", receivedAt: new Date(NOW - 60 * 60_000).toISOString(),
      receivedAtLabel: "", status: "pending", priority: "normal", sentiment: "neutral", ...overrides,
    });
    const overdue = row("vencido", {
      aiPromise: { at: new Date(NOW - 40 * 60_000).toISOString(), dueAt: new Date(NOW - 10 * 60_000).toISOString(), label: "30 minutos" },
      assignedTo: { userId: "u-ana", displayName: "Ana" },
    });
    const running = row("corriendo", { aiPromise: { at: new Date(NOW).toISOString(), dueAt: new Date(NOW + 60_000).toISOString(), label: "1 minuto" } });
    const list = [running, overdue, row("nuevo", { receivedAt: new Date(NOW - 60_000).toISOString() })];

    const owner = buildNotifications(list, { now: NOW, promises: { userId: "u-ana", seesTeam: false } });
    expect(owner.items[0]).toMatchObject({ kind: "promise", interaction: { id: "vencido" } });
    // El caso vencido no se repite como mensaje nuevo.
    expect(owner.items.filter((item) => item.interaction.id === "vencido")).toHaveLength(1);
    expect(buildNotifications(list, { now: NOW, promises: { userId: "otro", seesTeam: false } }).items.some((item) => item.kind === "promise")).toBe(false);
    expect(buildNotifications(list, { now: NOW, promises: { userId: "otro", seesTeam: true } }).items[0]?.kind).toBe("promise");
  });
});

describe("correo al vencer", () => {
  it("escribe una vez cuando vence con el caso abierto, y nunca si alguien ya respondió", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "sac-flow-promise-"));
    directories.push(directory);
    const sent: MailMessage[] = [];
    const app = await buildApp({
      config: loadConfig({
        METRICOOL_MODE: "demo",
        SAC_FLOW_DATA_FILE: path.join(directory, "store.json"),
        SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY: "test-automation-credentials-key-32-chars",
        SAC_FLOW_TRUST_ACTOR_HEADERS: "true",
        SAC_FLOW_PUBLIC_URL: "https://sac.example.test",
      }, directory),
      mailer: async (message) => { sent.push(message); },
    });
    apps.push(app);
    const repository = app.sacFlow.repository;
    await repository.setUserAccessRole({ email: "sup@demo.test", name: "Supervisora", role: "supervisor", assignedBy: "test", at: new Date().toISOString() });
    const open = (await repository.snapshot()).interactions.filter((item) => item.direction === "inbound" && item.status === "pending").slice(0, 2);
    expect(open).toHaveLength(2);
    const past = new Date(Date.now() - 5 * 60_000).toISOString();
    for (const item of open) {
      await repository.updateMessageDetail(item.id, (draft) => {
        draft.metricoolRef = { ...draft.metricoolRef, aiAgent: { promise: { at: past, dueAt: past, label: "30 minutos" } } };
        return true;
      });
    }
    // El segundo ya lo respondió alguien: no avisa.
    await repository.updateInteraction(open[1]!.id, (draft) => { draft.status = "replied"; });

    await app.sacFlow.promisedContact!.runOnce();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "sup@demo.test", subject: expect.stringContaining("Venció el plazo prometido") });
    expect(sent[0]!.text).toContain("30 minutos");
    expect(sent[0]!.text).toContain("https://sac.example.test");
    // Sin el texto del cliente.
    expect(sent[0]!.text).not.toContain(open[0]!.text);

    await app.sacFlow.promisedContact!.runOnce();
    expect(sent).toHaveLength(1);
  });
});
