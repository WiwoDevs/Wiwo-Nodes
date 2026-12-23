/**
 * Menciones en historias, reacciones y DMs sin contenido no son trabajo (pedido del usuario,
 * diciembre 2026: «Quitar menciones e historias que llegan al DM ya que es como basura»). Siguen
 * siendo mensajes recibidos, pero nunca pendientes: ni en el servidor (filas de la Bandeja,
 * estadísticas) ni en la web (Inicio, menú, campana, selectores). Datos ficticios.
 */
import { describe, expect, it } from "vitest";
import { buildInteractionStats, isOpenReceived, isReceivedMessage } from "../../server/figures.js";
import { groupInboxContacts } from "../../server/inbox-contacts.js";
import { isLowValueDm, mentionAttachments } from "../../server/low-value.js";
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
    expect(isLowValueDm(dm({ text: "Mensaje eliminado", metricoolRef: { contentContext: { kind: "deleted" } } }))).toBe(true);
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
    expect(items.filter((item) => isOpenReceived(item))).toHaveLength(1);
    const stats = buildInteractionStats([brand], items);
    expect(stats.received).toBe(2);
    expect(stats.pending).toBe(1);
  });

  it("la persona que solo mencionó no queda pendiente; su fila sigue visible marcada", () => {
    const [row] = groupInboxContacts([mention()]);
    expect(row?.pendingCount).toBe(0);
    expect(row?.replyTarget?.lowValue).toBe(true);
  });

  it("un mensaje eliminado no deja a la persona pendiente, salvo que haya escrito algo más", () => {
    const deleted = dm({ text: "Mensaje eliminado", metricoolRef: { actorId: "persona-1", conversationId: "conv-1", threadId: "conv-1", contentContext: { kind: "deleted" } } });
    const question = dm({ createdAt: "2026-12-17T11:00:00.000Z" });
    expect(groupInboxContacts([deleted])[0]).toMatchObject({ pendingCount: 0, onlyLowValue: true });
    expect(groupInboxContacts([question, deleted])[0]).toMatchObject({ pendingCount: 1, replyTarget: { id: question.id } });
  });

  it("si además preguntó algo, el caso a responder es la pregunta y cuenta solo esa", () => {
    const question = dm({ createdAt: "2026-12-17T11:00:00.000Z" });
    const [row] = groupInboxContacts([question, mention()]);
    expect(row?.pendingCount).toBe(1);
    expect(row?.replyTarget?.id).toBe(question.id);
    expect(row?.replyTarget?.lowValue).toBeUndefined();
  });
});

describe("adjunto sin texto que acompaña a una mención", () => {
  const file = (extra: Partial<Interaction> = {}) => dm({
    text: "Archivo adjunto",
    createdAt: "2026-12-17T12:03:00.000Z",
    ...extra,
    metricoolRef: { actorId: "persona-1", conversationId: "conv-1", threadId: "conv-1", contentContext: { kind: "attachment" }, ...extra.metricoolRef },
  });

  it("no es trabajo y la persona sale de la Bandeja", () => {
    const items = [mention(), file()];
    const [row] = groupInboxContacts(items);
    expect(row).toMatchObject({ pendingCount: 0, onlyLowValue: true, latest: { lowValue: true }, replyTarget: { lowValue: true } });
    expect(buildInteractionStats([brand], items)).toMatchObject({ received: 2, pending: 0 });
  });

  it("un adjunto solo, sin aviso de mención ni texto en la conversación, tampoco es trabajo", () => {
    expect(groupInboxContacts([file()])[0]).toMatchObject({ pendingCount: 0, onlyLowValue: true });
    // Lo que la cuenta mandó sin texto (su propia mención) no es una conversación.
    const own = file({ direction: "outbound", createdAt: "2026-12-17T11:50:00.000Z" });
    const alone = file();
    expect([...mentionAttachments([own, alone])]).toEqual([alone.id]);
    // Un texto viejo de la persona no lo convierte en caso; uno de hace dos días sí.
    expect(mentionAttachments([dm({ createdAt: "2026-12-10T12:00:00.000Z" }), file()]).size).toBe(1);
    expect(mentionAttachments([dm({ createdAt: "2026-12-15T12:30:00.000Z" }), file()]).size).toBe(0);
  });

  it("el saludo automático no cuenta como conversación, pero pedir una foto sí", () => {
    const thread = (n: number) => ({ actorId: `persona-${n}`, conversationId: `conv-${n}`, threadId: `conv-${n}` });
    const sent = (n: number, text: string) => dm({ direction: "outbound", text, createdAt: "2026-12-17T12:01:00.000Z", metricoolRef: thread(n) });
    const files = [1, 2, 3].map((n) => file({ metricoolRef: thread(n) }));
    expect(mentionAttachments([...files, ...[1, 2, 3].map((n) => sent(n, "¡Hola! Gracias por escribirnos."))]).size).toBe(3);
    expect(mentionAttachments([...files, ...[1, 2, 3].map((n) => sent(n, "¿Nos envías una foto del producto?"))]).size).toBe(0);
    expect(mentionAttachments([files[0]!, sent(1, "Cuéntame qué pasó con tu pedido")]).size).toBe(0);
  });

  it("una nota de voz que no se pudo transcribir sigue siendo un caso", () => {
    expect(mentionAttachments([file({ metricoolRef: { voiceTranscript: { status: "failed", at: "2026-12-17T12:05:00.000Z", attempts: 3 } } })]).size).toBe(0);
  });

  it("si la persona escribió, mandó una nota de voz o el equipo le habló, el adjunto es un caso", () => {
    expect(mentionAttachments([mention(), file(), dm({ text: "Llegó roto" })]).size).toBe(0);
    expect(mentionAttachments([mention(), file({ metricoolRef: { voiceTranscript: { status: "done", text: "Llegó roto", at: "2026-12-17T12:05:00.000Z" } } })]).size).toBe(0);
    expect(mentionAttachments([mention(), dm({ direction: "outbound", text: "¿Nos mandas una foto?", createdAt: "2026-12-17T12:01:00.000Z" }), file()]).size).toBe(0);
    // Un texto escrito junto a la foto nunca se oculta.
    expect(mentionAttachments([mention(), file({ text: "Mi pedido llegó así" })]).size).toBe(0);
  });

  it("si además comentó, la fila sigue por el comentario", () => {
    const comment = dm({ type: "comment", text: "¿Tienen stock?", createdAt: "2026-12-17T11:00:00.000Z", metricoolRef: { actorId: "persona-1", postId: "post-1" } });
    const [row] = groupInboxContacts([comment, mention(), file()]);
    expect(row).toMatchObject({ pendingCount: 1, replyTarget: { id: comment.id }, latest: { lowValue: true } });
    expect(row?.onlyLowValue).toBeUndefined();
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
