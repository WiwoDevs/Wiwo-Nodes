/** Automatizaciones por palabras clave (server/automations.ts y su ejecución). Datos ficticios. */
import { describe, expect, it } from "vitest";
import { automationKeywordMatch, automationStats, findAutomation } from "../../server/automations.js";
import { automationAgent } from "../../server/ai-agent.js";
import type { BrandAiAgent, BrandAutomation, Interaction } from "../../server/types.js";

const base: BrandAutomation = {
  id: "a1", name: "Pedido no entregado", active: true, activeSince: "2026-12-01T00:00:00.000Z", surface: "dm",
  channels: ["instagram"], keywords: ["pedido", "no llegó"], action: "text", instruction: "", text: "Hola {nombre}", createdAt: "2026-12-01T00:00:00.000Z",
};
const message = (over: Partial<Interaction>) => ({ channel: "instagram", type: "dm", text: "Mi PEDIDO no llego", createdAt: "2026-12-10T10:00:00.000Z", ...over }) as Interaction;

describe("automatizaciones", () => {
  it("calza palabras clave sin tildes ni mayúsculas, y sin palabras clave calza todo", () => {
    expect(automationKeywordMatch(["no llegó"], "Mi pedido NO LLEGO aún")).toBe("no llegó");
    expect(automationKeywordMatch(["código"], "hola")).toBeUndefined();
    expect(automationKeywordMatch([], "hola")).toBe(true);
  });

  it("solo aplica activa, en su red y superficie, y a mensajes desde que se activó", () => {
    const agent = { automations: [base] };
    expect(findAutomation(agent, message({}), "dm")?.id).toBe("a1");
    expect(findAutomation(agent, message({}), "comment")).toBeUndefined();
    expect(findAutomation(agent, message({ channel: "facebook" }), "dm")).toBeUndefined();
    expect(findAutomation(agent, message({ createdAt: "2026-11-30T10:00:00.000Z" }), "dm")).toBeUndefined();
    expect(findAutomation({ automations: [{ ...base, active: false }] }, message({}), "dm")).toBeUndefined();
    expect(findAutomation({ automations: [{ ...base, text: "" }] }, message({}), "dm")).toBeUndefined();
  });

  it("el asistente visto por las automatizaciones no espera ni usa horario", () => {
    const agent = { enabled: false, channels: [], automations: [base, { ...base, id: "a2", channels: ["facebook"], activeSince: "2026-11-15T00:00:00.000Z" }], hours: { enabled: true } } as unknown as BrandAiAgent;
    const view = automationAgent(agent)!;
    expect(view.enabled).toBe(true);
    expect(view.enabledAt).toBe("2026-11-15T00:00:00.000Z");
    expect(view.channels.sort()).toEqual(["facebook", "instagram"]);
    expect(view.timing).toMatchObject({ generalMinMinutes: 0, generalMaxMinutes: 0 });
    expect(view.hours).toBeUndefined();
    expect(automationAgent({ ...agent, automations: [{ ...base, surface: "comment" }] })).toBeUndefined();
  });

  it("cuenta enviadas, en práctica y la última vez", () => {
    const stats = automationStats([
      { createdAt: "2026-12-10T10:00:00Z", metricoolRef: { aiAgent: { automationId: "a1", repliedAt: "2026-12-10T10:01:00Z" } } },
      { createdAt: "2026-12-11T10:00:00Z", metricoolRef: { aiAgent: { automationId: "a1", practiceText: "Hola" } } },
      { createdAt: "2026-12-12T10:00:00Z", metricoolRef: { aiAgent: { commentDm: { at: "2026-12-12T10:02:00Z", text: "x", automationId: "a2" } } } },
    ] as unknown as Interaction[]);
    expect(stats.get("a1")).toEqual({ sent: 1, practice: 1, lastAt: "2026-12-11T10:00:00Z" });
    expect(stats.get("a2")).toMatchObject({ sent: 1, practice: 0 });
  });
});
