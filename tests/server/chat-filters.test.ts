/**
 * Menú «Filtros» de Mensajes directos, DM WhatsApp y Comentarios: lo que se recuerda y cómo
 * ordena la lista. Nombres y textos ficticios.
 */
import { describe, expect, it } from "vitest";
import {
  activeChatFilterCount,
  DEFAULT_CHAT_FILTERS,
  parseChatFilters,
  postPriorityRank,
  sortChatEntries,
  firstPostComment,
  groupPostCommentsByPerson,
  type SortableChatEntry,
} from "../../src/lib/chat-filters.js";
import type { Interaction } from "../../src/types.js";

const NOW = Date.parse("2026-12-02T12:00:00.000Z");
const hoursAgo = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();

function row(id: string, overrides: Partial<Interaction> = {}): Interaction {
  return {
    id,
    contactKey: `contact-${id}`,
    accountId: "account-01",
    brandName: "Marca Demo",
    brandInitials: "MD",
    customerName: `Cliente ${id}`,
    customerHandle: `@cliente_${id}`,
    platform: "instagram",
    kind: "dm",
    direction: "inbound",
    preview: "Hola, ¿me ayudan?",
    receivedAt: hoursAgo(1),
    receivedAtLabel: "hace 1 h",
    status: "pending",
    priority: "normal",
    sentiment: "neutral",
    ...overrides,
  };
}

function entry(id: string, overrides: Partial<Interaction> = {}, pendingCount = 1): SortableChatEntry {
  const interaction = row(id, overrides);
  return { target: interaction, latest: interaction, items: [interaction], pendingCount, sortAt: interaction.receivedAt };
}

const ids = (entries: SortableChatEntry[]) => entries.map((item) => item.target.id);

describe("filtros de la lista de chats", () => {
  it("por defecto sigue mostrando solo pendientes, en el orden de siempre", () => {
    expect(DEFAULT_CHAT_FILTERS).toEqual({ status: "pending", surface: "all", sort: "recent" });
    expect(parseChatFilters(null)).toEqual(DEFAULT_CHAT_FILTERS);
    expect(parseChatFilters("{no es json")).toEqual(DEFAULT_CHAT_FILTERS);
    expect(parseChatFilters(JSON.stringify({ status: "raro", surface: "<script>", sort: "x" }))).toEqual(DEFAULT_CHAT_FILTERS);
    expect(parseChatFilters(JSON.stringify({ status: "unread", surface: "facebook:comment", sort: "priority" })))
      .toEqual({ status: "unread", surface: "facebook:comment", sort: "priority" });
  });

  it("cuenta como activo lo que se aparta de ver todo en el orden de siempre", () => {
    expect(activeChatFilterCount(DEFAULT_CHAT_FILTERS)).toBe(1);
    expect(activeChatFilterCount({ status: "all", surface: "all", sort: "recent" })).toBe(0);
    expect(activeChatFilterCount({ status: "unread", surface: "instagram:dm", sort: "deadline" })).toBe(3);
  });

  it("prioridad: crítico, urgente y alta primero; lo respondido al final", () => {
    const sorted = sortChatEntries([
      entry("normal"),
      entry("alta", { priority: "high" }),
      entry("respondido", { status: "answered_by_team", priority: "urgent" }, 0),
      entry("critico", { priority: "urgent", critical: true, receivedAt: hoursAgo(30) }),
      entry("urgente", { priority: "urgent" }),
    ], "priority", NOW);
    expect(ids(sorted)).toEqual(["critico", "urgente", "alta", "normal", "respondido"]);
  });

  it("más reciente, más antiguo y plazo que vence antes", () => {
    const list = [
      entry("hace-1h", { receivedAt: hoursAgo(1) }),
      entry("hace-6d", { receivedAt: hoursAgo(6 * 24) }),
      entry("vencido", { receivedAt: hoursAgo(9 * 24) }),
      entry("hace-2d", { receivedAt: hoursAgo(2 * 24) }),
    ];
    expect(ids(sortChatEntries(list, "recent", NOW))).toEqual(["hace-1h", "hace-2d", "hace-6d", "vencido"]);
    expect(ids(sortChatEntries(list, "oldest", NOW))).toEqual(["vencido", "hace-6d", "hace-2d", "hace-1h"]);
    // En plazo primero (vence antes = más arriba) y lo ya vencido después.
    expect(ids(sortChatEntries(list, "deadline", NOW))).toEqual(["hace-6d", "hace-2d", "hace-1h", "vencido"]);
  });

  it("lo de poco valor y el spam marcado quedan al final en cualquier orden", () => {
    const list = [
      entry("mencion", { priority: "urgent", contentContext: { kind: "story_mention" } as Interaction["contentContext"] }),
      entry("spam", { critical: true, noise: { kind: "promocional", label: "Promoción", origen: "reglas" } }),
      entry("normal", { receivedAt: hoursAgo(40) }),
    ];
    for (const order of ["recent", "priority", "oldest", "deadline"] as const) {
      expect(ids(sortChatEntries(list, order, NOW))[0]).toBe("normal");
    }
  });

  it("publicaciones: solo van al final si todo lo pendiente es posible spam", () => {
    const post = (id: string, pending: number, noise: number, sortAt: string): SortableChatEntry => {
      const comment = row(id, { kind: "comment", receivedAt: sortAt });
      return { target: comment, latest: comment, items: [comment], pendingCount: pending, isPost: true, sortAt, noisePendingCount: noise };
    };
    const sorted = sortChatEntries([
      post("todo-spam", 2, 2, hoursAgo(1)),
      post("mixta", 3, 1, hoursAgo(5)),
      post("antigua", 1, 0, hoursAgo(10)),
    ], "recent", NOW);
    expect(ids(sorted)).toEqual(["mixta", "antigua", "todo-spam"]);
  });

  it("ordena publicaciones por la criticidad de todos sus comentarios abiertos, aunque no estén cargados", () => {
    const post = (id: string, rank: number, sortAt: string): SortableChatEntry => {
      const comment = row(id, { kind: "comment", receivedAt: sortAt });
      return { target: comment, latest: comment, items: [comment], pendingCount: 1, isPost: true, sortAt, priorityRank: rank };
    };
    const sorted = sortChatEntries([
      post("normal", postPriorityRank({}), hoursAgo(1)),
      post("alta", postPriorityRank({ highPendingCount: 2 }), hoursAgo(3)),
      post("critica", postPriorityRank({ criticalPendingCount: 1, highPendingCount: 4 }), hoursAgo(9)),
    ], "priority", NOW);
    expect(ids(sorted)).toEqual(["critica", "alta", "normal"]);
  });

  it("dentro de una publicación, «Prioridad» pone crítico, urgente y alta primero; lo de siempre es el más antiguo", () => {
    const comments = [
      row("antiguo", { kind: "comment", receivedAt: hoursAgo(9) }),
      row("alta", { kind: "comment", receivedAt: hoursAgo(5), priority: "high" }),
      row("spam", { kind: "comment", receivedAt: hoursAgo(10), critical: true, noise: { kind: "spam", label: "Spam", origen: "reglas" } as never }),
      row("critico", { kind: "comment", receivedAt: hoursAgo(1), critical: true, priority: "urgent" }),
    ];
    const ids = (order: "recent" | "priority") => groupPostCommentsByPerson(comments, order).flatMap((person) => person.comments.map((item) => item.id));
    expect(ids("recent")).toEqual(["critico", "antiguo", "alta", "spam"]);
    expect(ids("priority")).toEqual(["critico", "alta", "antiguo", "spam"]);
    expect(firstPostComment(comments, "recent")?.id).toBe("critico");
  });

  it("separa los comentarios por persona y abre el crítico aunque la persona tenga otros antes", () => {
    const comments = [
      row("a1", { kind: "comment", contactKey: "ana", receivedAt: hoursAgo(9) }),
      row("b1", { kind: "comment", contactKey: "beto", receivedAt: hoursAgo(5) }),
      row("a2", { kind: "comment", contactKey: "ana", receivedAt: hoursAgo(2) }),
      row("b2", { kind: "comment", contactKey: "beto", receivedAt: hoursAgo(1), critical: true, priority: "urgent" }),
    ];
    const people = groupPostCommentsByPerson(comments, "recent");
    expect(people.map((person) => [person.key, person.criticalCount, person.comments.map((item) => item.id)])).toEqual([
      ["beto", 1, ["b1", "b2"]],
      ["ana", 0, ["a1", "a2"]],
    ]);
    expect(firstPostComment(comments, "recent")?.id).toBe("b2");
    expect(firstPostComment(comments.filter((item) => item.contactKey === "ana"), "recent")?.id).toBe("a1");
    expect(firstPostComment([], "recent")).toBeUndefined();
  });
});
