/**
 * Mensajes que casi nunca necesitan respuesta (pedido del usuario, noviembre 2026): menciones en
 * historias, reacciones y eventos sin contenido que Metricool entrega como DM. Siguen en la bandeja
 * (alguien puede querer responder), pero van al final de las colas, después de lo que sí es
 * trabajo. No cambian contadores ni Reportes.
 */
import type { InteractionContentKind } from "../types";

const LOW_VALUE_KINDS = new Set<InteractionContentKind>(["story_mention", "reaction", "unsupported", "unavailable", "deleted"]);

export function isLowValueContent(item: { contentContext?: { kind?: InteractionContentKind } }): boolean {
  const kind = item.contentContext?.kind;
  return kind !== undefined && LOW_VALUE_KINDS.has(kind);
}

/** Para ordenar: 0 lo que es trabajo, 1 lo de poco valor (va al final). */
export function lowValueRank(item: { contentContext?: { kind?: InteractionContentKind } }): number {
  return isLowValueContent(item) ? 1 : 0;
}
