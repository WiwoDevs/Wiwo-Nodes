/**
 * Menciones en historias, reacciones y DMs sin contenido no son trabajo (pedido del usuario,
 * diciembre 2026: «Quitar menciones e historias que llegan al DM ya que es como basura»). Siguen
 * siendo mensajes recibidos, pero nunca pendientes: ni en el servidor (filas de la Bandeja,
 * estadísticas) ni en la web (Inicio, menú, campana, selectores). Datos ficticios.
 */
import { describe, expect, it } from "vitest";
import { buildInteractionStats, isOpenReceived, isReceivedMessage } from "../../server/figures.js";
import { groupInboxContacts } from "../../server/inbox-contacts.js";
import { isLowValueDm } from "../../server/low-value.js";
import type { Brand, Interaction } from "../../server/types.js";
import { buildNotifications } from "../../src/lib/notifications.js";
import { needsAction } from "../../src/lib/reply-window.js";
import { countWork, isPendingInWindow } from "../../src/lib/work-counts.js";
import type { Interaction as WebInteraction } from "../../src/types.js";

const NOW = Date.parse("2026-12-17T15:00:00.000Z");

let counter = 0;
function dm(extra: Partial<Interaction> = {}): Interaction {
  counter += 1;
  const id = `lv${counter}`;
  return {
    id,
    externalId: id,
    brandId: "a",
    accountId: "acc-a",
    channel: "instagram",
    type: "dm",
    direction: "inbound",
    customerName: "Cliente Ficticio",
    customerHandle: "@cliente.ficticio",
    text: "¿Tienen talla 40?",
    category: "stock",
    sentiment: "neutral",
    confidence: 0.9,
    status: "new",
    source: "metricool",
    createdAt: "2026-12-17T12:00:00.000Z",
    updatedAt: "2026-12-17T12:00:00.000Z",
    version: 1,
    internalNotes: [],
    audit: [],
    metricoolRef: { actorId: "persona-1", conversationId: "conv-1", threadId: "conv-1" },
    ...extra,
  } as Interaction;
}

function mention(extra: Partial<Interaction> = {}): Interaction {
  return dm({
    text: "Mención en una historia",
    metricoolRef: { actorId: "persona-1", conversationId: "conv-1", threadId: "conv-1", contentContext: { kind: "story_mention" } },
    ...extra,
  });
}

const brand = {
  id: "a",
  name: "Marca a",
  color: "#000",
  active: true,
  account: { id: "acc-a", brandId: "a", name: "a", handle: "@a", channels: ["instagram"], active: true },
} as Brand;

describe("regla del servidor", () => {
  it("menciones, reacciones y DMs sin contenido de Instagram/Facebook no son trabajo", () => {
    expect(isLowValueDm(mention())).toBe(true);
    expect(isLowValueDm(dm({ text: "Reacción: ❤️" }))).toBe(true);
    expect(isLowValueDm(dm({ text: "" }))).toBe(true);
    expect(isLowValueDm(dm())).toBe(false);
    // Una respuesta a una historia es un mensaje del cliente: sí es trabajo.
    expect(isLowValueDm(dm({ metricoolRef: { contentContext: { kind: "story_reply" } } }))).toBe(false);
    // Comentarios y WhatsApp quedan fuera de la regla.
    expect(isLowValueDm(mention({ type: "comment" }))).toBe(false);
    expect(isLowValueDm(dm({ channel: "whatsapp", text: "[Mensaje no compatible]", metricoolRef: { contentContext: { kind: "unsupported" } } }))).toBe(false);
  });

  it("siguen siendo recibidas pero no abiertas en las estadísticas", () => {
    const items = [mention(), dm({ metricoolRef: { actorId: "persona-2", conversationId: "conv-2" } })];
    expect(items.filter(isReceivedMessage)).toHaveLength(2);
    expect(items.filter(isOpenReceived)).toHaveLength(1);
    const stats = buildInteractionStats([brand], items);
    expect(stats.received).toBe(2);
    expect(stats.pending).toBe(1);
  });

  it("la persona que solo mencionó no queda pendiente; su fila sigue visible marcada", () => {
    const [row] = groupInboxContacts([mention()]);
    expect(row?.pendingCount).toBe(0);
    expect(row?.replyTarget?.lowValue).toBe(true);
  });

  it("si además preguntó algo, el caso a responder es la pregunta y cuenta solo esa", () => {
    const question = dm({ createdAt: "2026-12-17T11:00:00.000Z" });
    const [row] = groupInboxContacts([question, mention()]);
    expect(row?.pendingCount).toBe(1);
    expect(row?.replyTarget?.id).toBe(question.id);
    expect(row?.replyTarget?.lowValue).toBeUndefined();
  });
});

function webRow(id: string, extra: Partial<WebInteraction> = {}): WebInteraction {
  return {
    id,
    contactKey: `c-${id}`,
    accountId: "acc-a",
    brandId: "a",
    brandName: "Marca a",
    brandInitials: "MA",
    customerName: `Cliente ${id}`,
    customerHandle: `@cliente_${id}`,
    platform: "instagram",
    kind: "dm",
    direction: "inbound",
    preview: "Mención en una historia",
    receivedAt: "2026-12-17T14:00:00.000Z",
    receivedAtLabel: "hace 1 h",
    status: "pending",
    priority: "normal",
    sentiment: "neutral",
    ...extra,
  } as WebInteraction;
}

describe("regla de la web", () => {
  const rows = [webRow("1"), webRow("2", { lowValue: true }), webRow("3", { lowValue: true, status: "needs_review" })];

  it("no suman a Inicio, menú, Bandeja ni selectores", () => {
    expect(needsAction(rows[1]!)).toBe(false);
    expect(countWork(rows, { now: NOW })).toMatchObject({ inWindow: 1, expired: 0, unassigned: 1 });
    expect(rows.filter((item) => isPendingInWindow(item, NOW))).toHaveLength(1);
  });

  it("no avisan en la campana", () => {
    const summary = buildNotifications(rows, { now: NOW });
    expect(summary.items.map((item) => item.interaction.id)).toEqual(["1"]);
  });
});
