/**
 * Rótulo del contador de la Bandeja SAC (pedido del usuario, diciembre 2026): separa mensajes
 * directos, comentarios y reseñas, porque al filtrar por comentarios decía «N mensajes» y confundía.
 */
import type { InteractionConversationSummary } from "../types";

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function inboxCountLabel(summary: Pick<InteractionConversationSummary, "messageCount" | "dmCount" | "commentCount" | "reviewCount"> | undefined): string {
  if (!summary) return plural(1, "mensaje", "mensajes");
  const parts = [
    summary.dmCount ? plural(summary.dmCount, "mensaje", "mensajes") : "",
    summary.commentCount ? plural(summary.commentCount, "comentario", "comentarios") : "",
    summary.reviewCount ? plural(summary.reviewCount, "reseña", "reseñas") : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : plural(summary.messageCount || 1, "mensaje", "mensajes");
}
