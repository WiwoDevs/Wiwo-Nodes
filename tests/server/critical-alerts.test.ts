/**
 * Correo de casos críticos nuevos (pedido del usuario, diciembre 2026): a supervisores y admins,
 * una vez por mensaje, sin texto del cliente.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type SacFlowApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { criticalEmail, criticalRecipients } from "../../server/critical-alerts.js";
import type { MailMessage } from "../../server/promised-contact-alerts.js";

const apps: SacFlowApp[] = [];
const directories: string[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("destinatarios", () => {
  it("supervisores y admins, con sus clientes ocultos y WhatsApp", () => {
    const recipients = criticalRecipients([
      { email: "Sup@Demo.test", name: "Sup", role: "supervisor", hiddenBrandIds: ["b1"], whatsappEnabled: false },
      { email: "agente@demo.test", name: "Agente", role: "agent" },
      { email: "admin@demo.test", name: "Admin", role: "admin", hiddenBrandIds: ["b1"] },
      { email: "sinrol@demo.test", name: "Sin rol" },
    ], { adminEmails: ["jefe@demo.test"], supervisorEmails: ["sinrol@demo.test"] });
    const byEmail = new Map(recipients.map((item) => [item.email, item]));
    expect([...byEmail.keys()].sort()).toEqual(["admin@demo.test", "jefe@demo.test", "sinrol@demo.test", "sup@demo.test"]);
    expect(byEmail.get("sup@demo.test")).toMatchObject({ whatsapp: false });
    expect(byEmail.get("sup@demo.test")!.hiddenBrandIds.has("b1")).toBe(true);
    // Los admins ven todo.
    expect(byEmail.get("admin@demo.test")!.hiddenBrandIds.size).toBe(0);
  });

  it("el correo dice marca, red y palabra, sin el texto", () => {
    const mail = criticalEmail([{ id: "1", brandId: "b", brandName: "Marca", accountId: "a", channel: "instagram", type: "dm", customerName: "Ana", trigger: "sernac", createdAt: "2026-12-14T15:00:00.000Z" }], "https://sac.example.test");
    expect(mail.subject).toContain("Marca");
    expect(mail.text).toContain("Instagram · mensaje directo · «sernac»");
    expect(mail.text).toContain("https://sac.example.test");
    expect(mail.text).not.toContain("Ana");
  });
});

describe("envío", () => {
  it("escribe una vez por crítico nuevo y no por los antiguos", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "sac-flow-critical-"));
    directories.push(directory);
    const sent: MailMessage[] = [];
    const app = await buildApp({
      config: loadConfig({
        METRICOOL_MODE: "demo",
        SAC_FLOW_DATA_FILE: path.join(directory, "store.json"),
        SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY: "test-automation-credentials-key-32-chars",
        SAC_FLOW_PUBLIC_URL: "https://sac.example.test",
      }, directory),
      mailer: async (message) => { sent.push(message); },
    });
    apps.push(app);
    const repository = app.sacFlow.repository;
    await repository.setUserAccessRole({ email: "sup@demo.test", name: "Supervisora", role: "supervisor", assignedBy: "test", at: new Date().toISOString() });
    const open = (await repository.snapshot()).interactions
      .filter((item) => item.direction === "inbound" && item.status === "pending" && item.channel !== "whatsapp");
    const [fresh, old] = open;
    expect(fresh && old).toBeTruthy();
    const secret = "Voy a ir al Sernac por esto, texto privado";
    await repository.mutate((store) => {
      for (const item of store.interactions) {
        if (item.id === fresh!.id) { item.text = secret; item.createdAt = new Date().toISOString(); }
        if (item.id === old!.id) { item.text = "Los voy a demandar"; item.createdAt = new Date(Date.now() - 3 * 86_400_000).toISOString(); }
      }
    });

    await app.sacFlow.criticalAlerts!.runOnce();
    const toSup = sent.filter((message) => message.to === "sup@demo.test");
    expect(toSup).toHaveLength(1);
    expect(toSup[0]!.text).toContain("«Sernac»");
    expect(toSup[0]!.text).not.toContain("texto privado");
    expect(toSup[0]!.text).not.toContain("demandar");
    expect((await repository.findInteraction(fresh!.id))?.metricoolRef?.criticalEmailedAt).toBeTruthy();

    await app.sacFlow.criticalAlerts!.runOnce();
    expect(sent.filter((message) => message.to === "sup@demo.test")).toHaveLength(1);
  });
});
