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
 * - Muchas menciones llegan solo como «Archivo adjunto», sin el aviso de mención (pedido del usuario,
 *   diciembre 2026: «Aun muestra menciones cuando no escriben texto»). Sin mención cerca se pide más:
 *   nada escrito por la persona a menos de 72 h ni un texto del equipo en las 72 h previas.
 */
import { metricoolContentContextForDisplay } from "./metricool-content.js";
import { conversationKey } from "./sac-automation.js";
import type { Interaction, InteractionContentKind } from "./types.js";

export const LOW_VALUE_DM_KINDS: ReadonlySet<InteractionContentKind> = new Set([
  "story_mention",
  "reaction",
  "unsupported",
  "unavailable",
  // Lo borró la persona: ya no se puede leer (pedido del usuario, diciembre 2026).
  "deleted",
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
/** Sin mención que lo confirme, la conversación tiene que llevar más tiempo en silencio. */
const BARE_CONTEXT_MS = 72 * 60 * 60 * 1_000;

const kindOf = (item: Interaction) => metricoolContentContextForDisplay(item.text, item.metricoolRef?.contentContext).kind;
const sentText = (item: Interaction) => `${item.accountId}|${item.text.replace(/\s+/g, " ").trim().toLowerCase()}`;
/** Un texto así pudo pedir el archivo: nunca se toma por saludo automático. */
const ASKS_FOR_FILE = /foto|im[aá]gen|captura|pantallazo|comprobante|boleta|factura|video|adjunt|\b(?:env[ií]|mand|compart)[ae](?:me|nos|rnos|s)?\b/iu;

/** Textos que la cuenta repite en 3 o más conversaciones: saludos y cierres automáticos. */
function repeatedTexts(conversations: Iterable<Interaction[]>): Set<string> {
  const counts = new Map<string, number>();
  for (const items of conversations) {
    const texts = new Set(items.filter((item) => item.direction === "outbound").map(sentText));
    for (const text of texts) counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  return new Set([...counts].filter(([, count]) => count >= 3).map(([text]) => text));
}

/**
 * Ids de los adjuntos sin texto que no son trabajo (historias o publicaciones compartidas):
 * - junto a una mención en historia (misma conversación, a menos de 24 h), sin nada escrito por la
 *   persona en esas 24 h (antes o después) ni un mensaje de la cuenta en las 24 h previas; o
 * - sin mención, si nada escrito por la persona queda a menos de 72 h ni la cuenta le escribió un
 *   texto en las 72 h previas (pudo pedirle la foto). No cuentan lo que la cuenta mandó sin texto ni
 *   sus saludos automáticos.
 * Una nota de voz (transcrita o que no se pudo transcribir) cuenta como escrita.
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
  const automatic = repeatedTexts(conversations.values());
  for (const items of conversations.values()) {
    const mentions: number[] = [];
    const written: number[] = [];
    const outbound: number[] = [];
    const teamTexts: number[] = [];
    const bare: Array<{ id: string; at: number }> = [];
    for (const item of items) {
      const at = Date.parse(item.createdAt);
      if (item.direction === "outbound") {
        outbound.push(at);
        if (kindOf(item) === "text" && (ASKS_FOR_FILE.test(item.text) || !automatic.has(sentText(item)))) teamTexts.push(at);
      } else if (isLowValueDm(item)) {
        if (kindOf(item) === "story_mention") mentions.push(at);
      } else if (metricoolContentContextForDisplay(item.text).kind === "attachment" && !item.metricoolRef?.voiceTranscript) bare.push({ id: item.id, at });
      else written.push(at);
    }
    const near = (times: number[], at: number, span: number) => times.some((time) => Math.abs(time - at) <= span);
    const before = (times: number[], at: number, span: number) => times.some((time) => time <= at && at - time <= span);
    for (const { id, at } of bare) {
      const withMention = near(mentions, at, MENTION_CONTEXT_MS)
        && !near(written, at, MENTION_CONTEXT_MS)
        && !before(outbound, at, MENTION_CONTEXT_MS);
      const alone = !near(written, at, BARE_CONTEXT_MS) && !before(teamTexts, at, BARE_CONTEXT_MS);
      if (withMention || alone) found.add(id);
    }
  }
  return found;
}
