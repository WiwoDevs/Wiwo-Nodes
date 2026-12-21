/**
 * Regla única del trabajo pendiente (pedido del usuario, diciembre 2026: las mismas cifras tienen que
 * coincidir en todas las secciones). La usan las tarjetas del Inicio, el contador de Bandeja SAC en
 * el menú, la pestaña «Por responder» de la Bandeja, los conteos verdes del selector de cuentas, la
 * columna «30 días» de Clientes, el pie de la campana y el título de la pestaña.
 *
 * - Por responder (en plazo): fila de la bandeja que espera al equipo (sin responder o en revisión
 *   humana) y sigue dentro del plazo de Meta (7 días DMs, 24 horas comentarios) o, en las demás redes
 *   y WhatsApp, del plazo de gestión de 7 días. El posible spam detectado por reglas no cuenta: la Bandeja lo oculta por defecto y se
 *   descarta aparte. Las menciones en historias, reacciones y DMs sin contenido (`lowValue`) nunca
 *   son trabajo: siguen visibles en «Todos» y cuentan como recibidas, pero no como pendientes.
 * - Vencido: lo mismo, pero ya fuera de plazo.
 * - Sin asignar / Mis casos: por responder en plazo, sin responsable o a cargo de la persona.
 *
 * Las filas son una por persona y cuenta (la Bandeja es por contacto), así que todos los números
 * cuentan conversaciones, no mensajes sueltos.
 */
import type { Interaction } from "../types";
import { isExpired, needsAction, replyDeadline } from "./reply-window";

type Row = Pick<Interaction, "status" | "platform" | "kind" | "receivedAt" | "latestInboundAt" | "noise"> & Partial<Pick<Interaction, "lowValue">>;

/** Posible spam detectado por reglas (la sugerencia de la IA no lo saca de la cuenta). */
export function isRuleSpam(interaction: Pick<Interaction, "noise">): boolean {
  return interaction.noise?.origen === "reglas";
}

/** Espera al equipo y no es spam detectado por reglas, sin mirar el plazo. */
export function isOpenWork(interaction: Row): boolean {
  return needsAction(interaction) && !isRuleSpam(interaction);
}

/** Por responder dentro del plazo (de Meta o de gestión). */
export function isPendingInWindow(interaction: Row, now = Date.now()): boolean {
  return isOpenWork(interaction) && !isExpired(interaction, now);
}

/** Por responder pero ya fuera de plazo. */
export function isPendingExpired(interaction: Row, now = Date.now()): boolean {
  return isOpenWork(interaction) && isExpired(interaction, now);
}

export interface WorkCounts {
  /** Por responder en plazo. */
  inWindow: number;
  /** Fuera de plazo. */
  expired: number;
  /** En plazo y sin responsable. */
  unassigned: number;
  /** En plazo y a cargo de la persona. */
  mine: number;
  /** En plazo que vence en menos de 24 h. */
  dueSoon: number;
}

const DAY_MS = 24 * 60 * 60 * 1_000;

export function countWork(
  interactions: Array<Row & Pick<Interaction, "assignedTo">>,
  options: { now?: number; userId?: string } = {},
): WorkCounts {
  const now = options.now ?? Date.now();
  const counts: WorkCounts = { inWindow: 0, expired: 0, unassigned: 0, mine: 0, dueSoon: 0 };
  for (const interaction of interactions) {
    if (!isOpenWork(interaction)) continue;
    if (isExpired(interaction, now)) {
      counts.expired += 1;
      continue;
    }
    counts.inWindow += 1;
    if (!interaction.assignedTo) counts.unassigned += 1;
    if (options.userId && interaction.assignedTo?.userId === options.userId) counts.mine += 1;
    const deadline = replyDeadline(interaction);
    if (deadline !== undefined && deadline - now < DAY_MS) counts.dueSoon += 1;
  }
  return counts;
}

/** Por responder en plazo y vencidos por cuenta (selector de cuentas y Clientes). */
export function workCountsByAccount(
  interactions: Array<Row & Pick<Interaction, "accountId">>,
  now = Date.now(),
): Map<string, { inWindow: number; expired: number }> {
  const byAccount = new Map<string, { inWindow: number; expired: number }>();
  for (const interaction of interactions) {
    if (!isOpenWork(interaction)) continue;
    const bucket = byAccount.get(interaction.accountId) ?? { inWindow: 0, expired: 0 };
    if (isExpired(interaction, now)) bucket.expired += 1;
    else bucket.inWindow += 1;
    byAccount.set(interaction.accountId, bucket);
  }
  return byAccount;
}
