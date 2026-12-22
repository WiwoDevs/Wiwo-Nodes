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
 * - El «Archivo adjunto» sin texto que Instagram manda junto a la mención (la historia compartida)
 *   tampoco es trabajo (pedido del usuario, diciembre 2026: llenaba la Bandeja en los sorteos). Se
 *   reconoce por contexto (`mentionAttachments`): si la persona escribió algo, mandó una nota de voz
 *   transcrita o el equipo le habló ese día, el adjunto sigue siendo un caso (puede ser una foto del
 *   producto).
 */
import { metricoolContentContextForDisplay } from "./metricool-content.js";
import { conversationKey } from "./sac-automation.js";
import type { Interaction, InteractionContentKind } from "./types.js";
import { voiceTranscriptOf } from "./voice-transcript.js";

export const LOW_VALUE_DM_KINDS: ReadonlySet<InteractionContentKind> = new Set([
  "story_mention",
  "reaction",
  "unsupported",
  "unavailable",
]);

export function isLowValueDm(
  interaction: Pick<Interaction, "type" | "channel" | "direction" | "text" | "metricoolRef"> & Partial<Pick<Interaction, "id">>,
  /** Adjuntos que acompañan a una mención (`mentionAttachments` sobre la misma lista). */
  attachments?: ReadonlySet<string>,
): boolean {
  if (interaction.id !== undefined && attachments?.has(interaction.id)) return true;
  if (interaction.type !== "dm" || interaction.direction !== "inbound" || interaction.channel === "whatsapp") return false;
  const kind = metricoolContentContextForDisplay(interaction.text, interaction.metricoolRef?.contentContext).kind;
  return LOW_VALUE_DM_KINDS.has(kind);
}

const MENTION_CONTEXT_MS = 24 * 60 * 60 * 1_000;

/**
 * Ids de los adjuntos sin texto que solo acompañan a una mención en historia: misma conversación,
 * a menos de 24 h de la mención, sin nada escrito por la persona en esas 24 h (antes o después) ni
 * un mensaje de la cuenta en las 24 h previas (pudo pedirle la foto).
 */
export function mentionAttachments(interactions: Interaction[]): Set<string> {
  const conversations = new Map<string, Interaction[]>();
  for (const item of interactions) {
    if (item.type !== "dm" || item.channel === "whatsapp") continue;
    const key = conversationKey(item);
    const group = conversations.get(key);
    if (group) group.push(item);
    else conversations.set(key, [item]);
  }
  const found = new Set<string>();
  for (const items of conversations.values()) {
    if (items.length < 2) continue;
    const mentions: number[] = [];
    const written: number[] = [];
    const outbound: number[] = [];
    const bare: Array<{ id: string; at: number }> = [];
    for (const item of items) {
      const at = Date.parse(item.createdAt);
      if (item.direction === "outbound") outbound.push(at);
      else if (isLowValueDm(item)) {
        if (metricoolContentContextForDisplay(item.text, item.metricoolRef?.contentContext).kind === "story_mention") mentions.push(at);
      } else if (metricoolContentContextForDisplay(item.text).kind === "attachment" && !voiceTranscriptOf(item)) bare.push({ id: item.id, at });
      else written.push(at);
    }
    if (!mentions.length) continue;
    const near = (times: number[], at: number) => times.some((time) => Math.abs(time - at) <= MENTION_CONTEXT_MS);
    for (const { id, at } of bare) {
      if (!near(mentions, at) || near(written, at)) continue;
      if (outbound.some((time) => time <= at && at - time <= MENTION_CONTEXT_MS)) continue;
      found.add(id);
    }
  }
  return found;
}
