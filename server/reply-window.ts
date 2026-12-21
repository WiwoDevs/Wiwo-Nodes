/**
 * Plazos de respuesta que informa Metricool para Instagram y Facebook: 7 días para DMs y
 * 24 horas para comentarios, contados desde el último mensaje del cliente en la
 * conversación. Fuera de plazo la UI igual permite redactar e intentar una respuesta manual
 * (Metricool/Meta deciden); esto solo sirve para priorizar y para archivar el histórico.
 * Las demás redes y WhatsApp tienen un plazo de gestión de 7 días (pedido del usuario,
 * diciembre 2026). Debe coincidir con src/lib/reply-window.ts.
 */
import { conversationKey } from "./sac-automation.js";
import type { Interaction } from "./types.js";

const DAY_MS = 24 * 60 * 60 * 1_000;

/** Plazo de gestión de lo que no tiene plazo de Meta. */
export const HANDLING_WINDOW_MS = 7 * DAY_MS;

export function replyWindowMs(channel: string, type: string): number {
  if (channel === "instagram" || channel === "facebook") {
    if (type === "dm") return 7 * DAY_MS;
    if (type === "comment") return DAY_MS;
  }
  return HANDLING_WINDOW_MS;
}

/** Estados que todavía esperan una acción del equipo. */
export const ACTIONABLE_STATUSES = new Set<Interaction["status"]>(["new", "pending", "drafted", "escalated"]);

/**
 * Interacciones entrantes abiertas cuyo plazo de respuesta ya venció. El plazo se cuenta desde el
 * último mensaje entrante del grupo (si el cliente volvió a escribir, sigue en plazo). Por defecto
 * el grupo es la conversación; el archivado en lote pasa la persona (`contactKeyFor`), igual que
 * la pestaña «Vencidos» de la Bandeja, que mide desde el último mensaje de la persona.
 */
export function expiredOpenInteractions(
  interactions: Interaction[],
  now = Date.now(),
  groupKey: (interaction: Interaction) => string = conversationKey,
): Interaction[] {
  const latestInbound = new Map<string, number>();
  for (const interaction of interactions) {
    if (interaction.direction !== "inbound") continue;
    const key = groupKey(interaction);
    const at = Date.parse(interaction.createdAt);
    if (Number.isFinite(at) && at > (latestInbound.get(key) ?? 0)) latestInbound.set(key, at);
  }
  return interactions.filter((interaction) => {
    if (interaction.direction !== "inbound" || !ACTIONABLE_STATUSES.has(interaction.status)) return false;
    const windowMs = replyWindowMs(interaction.channel, interaction.type);
    const from = latestInbound.get(groupKey(interaction)) ?? Date.parse(interaction.createdAt);
    return Number.isFinite(from) && now - from > windowMs;
  });
}

/**
 * Casos sensibles que nunca se archivan en lote: deben seguir disponibles para revisión
 * humana aunque estén fuera de plazo (sentimiento negativo, riesgo alto o crítico).
 */
export function isSensitiveCase(interaction: Interaction): boolean {
  const risk = interaction.automation?.risk;
  return interaction.sentiment === "negative"
    || risk === "high"
    || risk === "critical"
    || interaction.aiTriage?.sensible === true;
}
