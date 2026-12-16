/** Contador de automatización (Reportes → Automatización). Datos ficticios. */
import { describe, expect, it } from "vitest";
import { buildAutomationCounts } from "../../server/automation-counts.js";
import type { Interaction, ReplyDelivery } from "../../server/types.js";

const brands = [{ id: "b1", name: "Marca Uno" }, { id: "b2", name: "Marca Dos" }];
const period = { from: "2026-12-01", to: "2026-12-31" };

function delivery(over: Partial<ReplyDelivery>): ReplyDelivery {
  return {
    id: `d-${Math.random()}`, interactionId: "i", brandId: "b1", accountId: "a", bodyText: "x", approvedByHuman: false,
    requestedBy: { userId: "svc", displayName: "Asistente IA" }, idempotencyKey: "k", requestId: "r", status: "sent",
    version: 1, attemptCount: 1, createdAt: "2026-12-10T12:00:00Z", updatedAt: "2026-12-10T12:00:00Z", sentAt: "2026-12-10T12:00:00Z",
    ...over,
  } as ReplyDelivery;
}
function interaction(over: Partial<Interaction>): Interaction {
  return { id: `i-${Math.random()}`, brandId: "b1", direction: "inbound", createdAt: "2026-12-10T12:00:00Z", ...over } as Interaction;
}

describe("contador de automatización", () => {
  it("cuenta lo que salió sin una persona, por marca y mes de Chile", () => {
    const deliveries = [
      delivery({}),
      delivery({ brandId: "b2" }),
      delivery({ approvedByHuman: true }),
      delivery({ status: "failed" }),
      // 1 de enero 01:00 en Chile = 31 de diciembre 04:00 UTC: ya es enero.
      delivery({ sentAt: "2027-01-01T04:30:00Z" }),
      delivery({ providerResponseRef: "talk-own" }),
    ];
    const interactions = [
      interaction({ metricoolRef: { aiAgent: { commentDm: { at: "2026-12-11T10:00:00Z", text: "Hola, te dejo el link" } } } } as Partial<Interaction>),
      interaction({ metricoolRef: { aiAgent: { commentDm: { at: "2026-12-11T10:00:00Z", text: "x", practice: true } } } } as Partial<Interaction>),
      interaction({ metricoolRef: { aiAgent: { practiceText: "Hola" } } } as Partial<Interaction>),
      interaction({ direction: "outbound", metricoolRef: { whatsapp: { provider: "wiwo_talk", sentBy: "Bot o automatización de WiWO Talk", messageId: "bot-1" } } } as Partial<Interaction>),
      // Lo que envió wiwo.sac vuelve como saliente sin persona: no se cuenta dos veces.
      interaction({ direction: "outbound", metricoolRef: { whatsapp: { provider: "wiwo_talk", sentBy: "Bot o automatización de WiWO Talk", messageId: "talk-own" } } } as Partial<Interaction>),
      interaction({ direction: "outbound", metricoolRef: { whatsapp: { provider: "wiwo_talk", sentBy: "Bot o automatización de WiWO Talk", messageId: "old", history: true } } } as Partial<Interaction>),
      interaction({ direction: "outbound", metricoolRef: { whatsapp: { provider: "wiwo_talk", sentBy: "Equipo en WiWO Talk", messageId: "p" } } } as Partial<Interaction>),
    ];
    const result = buildAutomationCounts(brands, interactions, deliveries, period);
    expect(result.brands[0]).toMatchObject({ brandId: "b1", assistant: 2, commentDm: 1, talkBot: 1, total: 4, practice: 2 });
    expect(result.brands[1]).toMatchObject({ brandId: "b2", assistant: 1, total: 1 });
    expect(result.totals).toMatchObject({ total: 5, practice: 2 });
  });
});
