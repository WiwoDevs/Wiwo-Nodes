/**
 * DMs que no son trabajo (pedido del usuario, diciembre 2026: «Quitar menciones e historias que
 * llegan al DM ya que es como basura»): menciones en historias, reacciones y eventos sin contenido
 * que Metricool entrega como DM de Instagram o Facebook.
 *
 * - No cuentan como trabajo: no son «por responder», no suben contadores (Inicio, menú, campana,
 *   selectores, Clientes, `pending` de las estadísticas) y la persona no queda pendiente por ellas.
 * - Siguen siendo mensajes recibidos (`isReceivedMessage`), siguen visibles en «Todos» y alimentan
 *   Reportes → Menciones. Reportes ya no los contaba como casos SAC (`sac-report.ts`).
 * - Nada se borra ni cambia de estado: es una regla de lectura, así que no escribe el caso ni
 *   Metricool, y una persona todavía puede responderlos.
 * - WhatsApp queda fuera: su «mensaje no compatible» puede ser una ubicación o una encuesta real.
 *   Las respuestas a historias (`story_reply`) sí son trabajo: el cliente escribió algo.
 */
import { metricoolContentContextForDisplay } from "./metricool-content.js";
import type { Interaction, InteractionContentKind } from "./types.js";

export const LOW_VALUE_DM_KINDS: ReadonlySet<InteractionContentKind> = new Set([
  "story_mention",
  "reaction",
  "unsupported",
  "unavailable",
]);

export function isLowValueDm(
  interaction: Pick<Interaction, "type" | "channel" | "direction" | "text" | "metricoolRef">,
): boolean {
  if (interaction.type !== "dm" || interaction.direction !== "inbound" || interaction.channel === "whatsapp") return false;
  const kind = metricoolContentContextForDisplay(interaction.text, interaction.metricoolRef?.contentContext).kind;
  return LOW_VALUE_DM_KINDS.has(kind);
}
