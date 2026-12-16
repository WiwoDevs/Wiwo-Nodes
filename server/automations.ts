/**
 * Automatizaciones por palabras clave (pedido del usuario, diciembre 2026: «agregar automatizaciones
 * como las que tiene Vistasocial, para que responda a ciertos mensajes de manera automática»).
 *
 * Cada marca puede tener hasta 30 reglas: «cuando un mensaje directo (o un comentario) diga alguna de
 * estas palabras, responde con IA siguiendo esta instrucción» o «…con este texto fijo». Se guardan en
 * el Asistente IA de la marca (`agent.automations`) y las ejecutan los mismos motores:
 *
 * - Mensajes directos: `AiAgentRunner` (server/ai-agent.ts), aunque el asistente esté apagado, con la
 *   misma elegibilidad (mensaje nuevo, abierto, último de la conversación, menos de 24 h, sin respuesta
 *   de una persona) pero sin la espera de 4–8 minutos ni el aviso de fuera de horario.
 * - Comentarios: la respuesta privada por WiWO Talk (server/comment-dm/service.ts), si la marca tiene
 *   esa conexión.
 *
 * Nunca responden lo delicado ni a quien pide una persona; en modo práctica solo dejan escrito lo que
 * habrían enviado. Puro: sin red ni almacenamiento.
 */
import type { BrandAiAgent, BrandAutomation, Interaction } from "./types.js";

export const AUTOMATIONS_MAX = 30;

function plain(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("es").replace(/\s+/g, " ").trim();
}

/** El texto dice alguna palabra clave (sin tildes ni mayúsculas). Sin palabras clave: cualquier texto. */
export function automationKeywordMatch(keywords: string[], text: string): string | undefined | true {
  const clean = keywords.map((keyword) => keyword.trim()).filter(Boolean);
  if (!clean.length) return true;
  const haystack = ` ${plain(text)} `;
  return clean.find((keyword) => haystack.includes(plain(keyword)));
}

/** La primera automatización activa que aplica a este mensaje (en el orden de la lista). */
export function findAutomation(
  agent: Pick<BrandAiAgent, "automations">,
  interaction: Pick<Interaction, "channel" | "type" | "text" | "createdAt">,
  surface: BrandAutomation["surface"],
): BrandAutomation | undefined {
  const created = Date.parse(interaction.createdAt);
  return (agent.automations ?? []).find((automation) => {
    if (!automation.active || automation.surface !== surface) return false;
    if (!automation.channels.includes(interaction.channel)) return false;
    if (!automation.activeSince || !Number.isFinite(created) || created < Date.parse(automation.activeSince)) return false;
    if (automation.action === "text" ? !automation.text.trim() : !automation.instruction.trim()) return false;
    return automationKeywordMatch(automation.keywords, interaction.text ?? "") !== undefined;
  });
}

/** Lo que la IA debe saber al responder por una automatización (va como parte de lo que puede contar). */
export function automationInstruction(automation: BrandAutomation): string {
  return `Responde siguiendo esta automatización de la marca («${automation.name}»). Lo que sigue es la instrucción del equipo; prima sobre el resto si no contradice las reglas de seguridad:\n${automation.instruction.trim()}`;
}

export interface AutomationStats {
  sent: number;
  practice: number;
  lastAt?: string;
}

/** Cuántas veces respondió cada automatización (enviadas y en práctica) y cuándo fue la última. */
export function automationStats(interactions: Interaction[]): Map<string, AutomationStats> {
  const stats = new Map<string, AutomationStats>();
  const add = (id: string | undefined, at: string | undefined, practice: boolean) => {
    if (!id || !at) return;
    const row = stats.get(id) ?? { sent: 0, practice: 0 };
    if (practice) row.practice += 1;
    else row.sent += 1;
    if (!row.lastAt || at > row.lastAt) row.lastAt = at;
    stats.set(id, row);
  };
  for (const interaction of interactions) {
    const state = interaction.metricoolRef?.aiAgent;
    if (!state) continue;
    if (state.automationId) {
      if (state.repliedAt) add(state.automationId, state.repliedAt, false);
      else if (state.practiceText) add(state.automationId, interaction.createdAt, true);
    }
    const comment = state.commentDm;
    if (comment?.automationId && comment.text) add(comment.automationId, comment.at, Boolean(comment.practice));
  }
  return stats;
}
