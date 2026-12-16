/**
 * Contador de automatización (pedido del usuario, diciembre 2026: «saber cuántos mensajes se envió
 * por marca de manera automática (bot)»). Una sola regla, por día de Chile como Reportes:
 *
 * - `assistant`: respuestas que salieron sin aprobación de una persona (entregas `sent` con
 *   `approvedByHuman: false`): el Asistente IA de la marca, sus avisos (fuera de horario, pedir
 *   datos, pasar a una persona) y la respuesta automática del flujo SAC si alguna vez se enciende.
 * - `commentDm`: respuestas privadas (DM) a comentarios que el Asistente IA dejó listas en WiWO Talk.
 * - `talkBot`: mensajes del bot o de automatizaciones propias de WiWO Talk (salientes sin persona),
 *   sin contar los que envió wiwo.sac (ya están en `assistant` o son de una persona) ni el historial.
 * - `practice`: lo que la IA habría enviado en modo práctica (no salió; informativo, no suma al total).
 *
 * No cuenta respuestas automáticas que la marca tenga configuradas fuera de wiwo.sac en Instagram o
 * Facebook: Metricool no dice si un mensaje saliente lo escribió una persona o un bot.
 */
import type { Brand, Interaction, ReplyDelivery } from "./types.js";
import { santiagoDate } from "./figures.js";

export interface AutomationCountRow {
  brandId: string;
  brandName: string;
  assistant: number;
  commentDm: number;
  talkBot: number;
  /** assistant + commentDm + talkBot. */
  total: number;
  practice: number;
}

export interface AutomationCounts {
  brands: AutomationCountRow[];
  totals: Omit<AutomationCountRow, "brandId" | "brandName">;
}

const SENT_STATUSES = new Set(["sent", "demo_simulated"]);

function inPeriod(at: string | undefined, from: string, to: string): boolean {
  if (!at || Number.isNaN(Date.parse(at))) return false;
  const day = santiagoDate(at);
  return day >= from && day <= to;
}

/** `from`/`to` son días de Chile (YYYY-MM-DD), inclusivos. */
export function buildAutomationCounts(
  brands: Pick<Brand, "id" | "name">[],
  interactions: Interaction[],
  deliveries: ReplyDelivery[],
  period: { from: string; to: string },
): AutomationCounts {
  const rows = new Map<string, AutomationCountRow>(brands.map((brand) => [brand.id, {
    brandId: brand.id, brandName: brand.name, assistant: 0, commentDm: 0, talkBot: 0, total: 0, practice: 0,
  }]));

  // Lo que wiwo.sac envió por WiWO Talk vuelve como saliente sin persona: se reconoce por su id.
  const ownTalkIds = new Set<string>();
  for (const delivery of deliveries) {
    if (delivery.providerResponseRef && SENT_STATUSES.has(delivery.status)) ownTalkIds.add(delivery.providerResponseRef);
    const row = rows.get(delivery.brandId);
    if (!row || delivery.approvedByHuman || !SENT_STATUSES.has(delivery.status)) continue;
    if (inPeriod(delivery.sentAt ?? delivery.updatedAt, period.from, period.to)) row.assistant += 1;
  }

  for (const interaction of interactions) {
    const row = rows.get(interaction.brandId);
    if (!row) continue;
    const ref = interaction.metricoolRef;
    const commentDm = ref?.aiAgent?.commentDm;
    if (commentDm?.text && inPeriod(commentDm.at, period.from, period.to)) {
      if (commentDm.practice) row.practice += 1;
      else row.commentDm += 1;
    }
    if (ref?.afterHours?.practiceText && inPeriod(ref.afterHours.at, period.from, period.to)) row.practice += 1;
    if (ref?.aiAgent?.practiceText && inPeriod(interaction.createdAt, period.from, period.to)) row.practice += 1;
    const whatsapp = ref?.whatsapp;
    if (
      interaction.direction === "outbound"
      && whatsapp?.provider === "wiwo_talk"
      && !whatsapp.history
      && whatsapp.sentBy === "Bot o automatización de WiWO Talk"
      && !ownTalkIds.has(whatsapp.messageId)
      && inPeriod(interaction.createdAt, period.from, period.to)
    ) row.talkBot += 1;
  }

  const list = [...rows.values()].map((row) => ({ ...row, total: row.assistant + row.commentDm + row.talkBot }));
  list.sort((left, right) => right.total - left.total || right.practice - left.practice || left.brandName.localeCompare(right.brandName, "es"));
  const totals = list.reduce((sum, row) => ({
    assistant: sum.assistant + row.assistant,
    commentDm: sum.commentDm + row.commentDm,
    talkBot: sum.talkBot + row.talkBot,
    total: sum.total + row.total,
    practice: sum.practice + row.practice,
  }), { assistant: 0, commentDm: 0, talkBot: 0, total: 0, practice: 0 });
  return { brands: list, totals };
}
