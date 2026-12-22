/**
 * Reglas únicas de las cifras que se repiten en varias secciones (pedido del usuario, diciembre
 * 2026: «que no hayan críticos diferentes, cantidad de mensajes recibidas diferentes en cada parte»).
 * Todo lo que cuenta mensajes recibidos, casos abiertos o respondidos usa estas funciones; si una
 * cifra tiene que ser distinta a propósito (otro período, otro alcance), lo dice su etiqueta.
 *
 * - Recibido: mensaje ENTRANTE del cliente (DM, comentario o reseña) que llegó por Metricool,
 *   WhatsApp o WiWO Talk. Nunca lo que envió la cuenta, lo cargado a mano desde el Excel
 *   (`source: "planilla"`) ni el historial antiguo de WhatsApp importado. Incluye spam y ruido:
 *   es volumen. Lo usan el Dashboard (SAC en vivo y Mensajes recibidos), el tablero y la columna
 *   «30 días» de Clientes y la tabla Rendimiento por marca. Reportes es la excepción documentada:
 *   suma también la planilla, porque es el informe mensual completo de la marca.
 * - Abierto: entrante sin responder ni resolver (`new`, `pending`, `drafted`, `escalated`), sin
 *   importar el plazo. Las menciones en historias, reacciones y DMs sin contenido
 *   (`server/low-value.ts`) siguen siendo recibidas pero nunca abiertas: no son trabajo. Lo pendiente «en plazo» (Inicio, Bandeja, menú, campana) se calcula en la web
 *   con `src/lib/work-counts.ts` sobre las mismas filas.
 * - Respondido: entrante con estado `replied` (lo respondió el equipo o la IA); resolver sin
 *   responder no cuenta como respondido.
 */
import { CHANNELS, isImportedHistory, isLocallyDeleted } from "./types.js";
import type { Brand, Channel, Interaction, InteractionFilters, InteractionStats } from "./types.js";
import { median, summarizeResponseTimes } from "./response-time.js";
import { brandHours, businessMinutesBetween } from "./business-hours.js";
import { isLowValueDm, mentionAttachments } from "./low-value.js";

export const OPEN_STATUSES: ReadonlySet<Interaction["status"]> = new Set(["new", "pending", "drafted", "escalated"]);

/** Mensaje recibido de un cliente: entrante, sin planilla ni historial importado. */
export function isReceivedMessage(
  item: Pick<Interaction, "direction" | "source" | "metricoolRef"> & Partial<Pick<Interaction, "status" | "statusReason">>,
): boolean {
  return item.direction === "inbound" && item.source !== "planilla" && !isImportedHistory(item) && !isLocallyDeleted(item);
}

/** Recibido que sigue sin responder ni resolver (sin mirar el plazo) y es trabajo. */
export function isOpenReceived(
  item: Pick<Interaction, "direction" | "source" | "metricoolRef" | "status" | "type" | "channel" | "text"> & Partial<Pick<Interaction, "id">>,
  /** Adjuntos que acompañan a una mención (`mentionAttachments`). */
  attachments?: ReadonlySet<string>,
): boolean {
  return isReceivedMessage(item) && OPEN_STATUSES.has(item.status) && !isLowValueDm(item, attachments);
}

/** Recibido que ya tiene respuesta (del equipo o de la IA). */
export function isAnsweredReceived(item: Pick<Interaction, "direction" | "source" | "metricoolRef" | "status">): boolean {
  return isReceivedMessage(item) && item.status === "replied";
}

/**
 * Redes «En SAC» por cuenta: con alguna cuenta marcada, cada cuenta marcada cuenta solo sus redes
 * marcadas (igual que el tablero de Clientes). Sin ninguna marcada devuelve `undefined` (todo).
 */
export function sacNetworkScope(brands: Brand[]): Map<string, Set<Channel>> | undefined {
  const marked = brands.filter((brand) => brand.account.sacChannels?.length);
  if (!marked.length) return undefined;
  return new Map(marked.map((brand) => [brand.id, new Set(brand.account.sacChannels)]));
}

/** El mensaje cae en las redes del alcance (sin alcance, todas). */
export function inNetworkScope(item: Pick<Interaction, "brandId" | "channel">, scope: Map<string, Set<Channel>> | undefined): boolean {
  if (!scope) return true;
  return scope.get(item.brandId)?.has(item.channel) ?? false;
}

/** Medianoche de hoy en Santiago de Chile (el «Hoy» del Dashboard). */
export function santiagoDayStart(now = new Date()): Date {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }).formatToParts(now).map((part) => [part.type, part.value]));
  const localAsUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second));
  const offset = localAsUtc - Math.floor(now.getTime() / 1000) * 1000;
  return new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) - offset);
}

const SANTIAGO_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" });
const santiagoDateByHour = new Map<number, string>();

/**
 * Día de Chile (AAAA-MM-DD, America/Santiago) de un instante. Es el día de todas las cifras por
 * día y por mes (Dashboard, tablero de Clientes, Reportes y sus Excel; pedido del usuario,
 * diciembre 2026: antes Reportes y el tablero usaban días UTC y un mensaje de las 22:00 caía
 * en el día siguiente). El huso de Santiago cambia en horas completas, así que se guarda por hora.
 */
export function santiagoDate(value: string | number | Date): string {
  const time = typeof value === "number" ? value : value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(time)) return "";
  const hour = Math.floor(time / 3_600_000);
  let date = santiagoDateByHour.get(hour);
  if (date === undefined) {
    date = SANTIAGO_DATE.format(new Date(hour * 3_600_000));
    if (santiagoDateByHour.size > 50_000) santiagoDateByHour.clear();
    santiagoDateByHour.set(hour, date);
  }
  return date;
}

/** Primer instante del día de Chile `day` (AAAA-MM-DD), también en los días de cambio de hora. */
export function santiagoDayStartOf(day: string): Date {
  const midnightUtc = Date.parse(`${day}T00:00:00.000Z`);
  for (let hours = 0; hours <= 8; hours += 1) {
    const candidate = midnightUtc + hours * 3_600_000;
    if (santiagoDate(candidate) === day) return new Date(candidate);
  }
  return new Date(midnightUtc);
}

/** Límites exactos (ISO) de los días de Chile `from`..`to`, inclusive, para consultar el repositorio. */
export function santiagoDayRange(from: string, to: string): { from: string; to: string } {
  const next = new Date(Date.parse(`${to}T00:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10);
  return { from: santiagoDayStartOf(from).toISOString(), to: new Date(santiagoDayStartOf(next).getTime() - 1).toISOString() };
}

function countByType(items: Interaction[]) {
  return {
    dms: items.filter((item) => item.type === "dm").length,
    comments: items.filter((item) => item.type === "comment").length,
    reviews: items.filter((item) => item.type === "review").length,
  };
}

/** Mediana del tiempo de respuesta contando solo el horario de atención de la marca; null sin horario. */
export function businessMedianMinutes(brandId: string, received: Interaction[]): number | null {
  const hours = brandHours(brandId);
  if (!hours) return null;
  return median(received
    .filter((item) => item.direction === "inbound" && item.respondedAt)
    .map((item) => businessMinutesBetween(hours, item.createdAt, item.respondedAt!))
    .filter((minutes) => Number.isFinite(minutes) && minutes >= 0));
}

/**
 * Resumen de `GET /api/stats/summary` (columna «30 días» de Clientes, Rendimiento por marca,
 * Excel). Lo comparten el repositorio JSON y el de Postgres. `items` ya viene filtrado por marcas
 * activas y por los filtros de la consulta; aquí se aplica la regla de «recibido».
 */
export function buildInteractionStats(brands: Brand[], items: Interaction[], filters: InteractionFilters = {}): InteractionStats {
  // El historial importado de WhatsApp es contexto, no trabajo.
  const all = items.filter((interaction) => !isImportedHistory(interaction));
  const received = all.filter(isReceivedMessage);
  const attachments = mentionAttachments(all);
  const isPending = (item: Interaction) => isOpenReceived(item, attachments);
  const replied = received.filter(isAnsweredReceived).length;
  const responseTimes = summarizeResponseTimes(received);

  const byBrand = brands
    // Una marca desactivada no debe ocupar una fila con ceros en el rendimiento.
    .filter((brand) => brand.active && brand.account.active)
    .filter((brand) => !filters.brandId || brand.id === filters.brandId)
    .filter((brand) => !filters.brandIds || filters.brandIds.includes(brand.id))
    .map((brand) => {
      const brandReceived = received.filter((item) => item.brandId === brand.id);
      return {
        brandId: brand.id,
        brandName: brand.name,
        total: all.filter((item) => item.brandId === brand.id).length,
        received: brandReceived.length,
        ...countByType(brandReceived),
        pending: brandReceived.filter(isPending).length,
        replied: brandReceived.filter(isAnsweredReceived).length,
        // Cada marca reporta su propio tiempo: antes la vista repetía el valor global en todas las filas.
        ...(({ medianMinutes, averageMinutes, sampleSize }) => ({
          medianResponseMinutes: medianMinutes,
          averageResponseMinutes: averageMinutes,
          responseSampleSize: sampleSize,
        }))(summarizeResponseTimes(brandReceived)),
        // Con horario de atención, también el tiempo contado solo en horario (pedido del usuario,
        // diciembre 2026: se muestran los dos, el real y el en horario).
        businessMedianResponseMinutes: businessMedianMinutes(brand.id, brandReceived),
      };
    })
    .sort((left, right) => right.received - left.received || left.brandName.localeCompare(right.brandName));

  return {
    generatedAt: new Date().toISOString(),
    total: all.length,
    received: received.length,
    ...countByType(received),
    pending: received.filter(isPending).length,
    replied,
    escalated: received.filter((item) => item.status === "escalated").length,
    automatedResponses: all.filter((item) =>
      item.audit.some((entry) => entry.action === "reply_sent" && entry.actor === "workflow"),
    ).length,
    automationEvaluated: all.filter((item) => Boolean(item.automation)).length,
    automationScope: all.filter((item) => Boolean(item.automation) || (item.direction === "inbound" && OPEN_STATUSES.has(item.status))).length,
    autoReplyCandidates: all.filter((item) => item.automation?.recommendedRoute === "auto_reply").length,
    humanReviewRequired: all.filter((item) => item.automation?.effectiveRoute === "human_review").length,
    knowledgeBlocked: all.filter((item) =>
      item.automation?.knowledge.status === "missing"
      || item.automation?.knowledge.status === "live_source_required",
    ).length,
    responseRate: received.length ? Math.round((replied / received.length) * 1000) / 10 : 0,
    averageResponseMinutes: responseTimes.averageMinutes,
    medianResponseMinutes: responseTimes.medianMinutes,
    responseSampleSize: responseTimes.sampleSize,
    byChannel: Object.fromEntries(
      CHANNELS.map((channel) => [channel, received.filter((item) => item.channel === channel).length]),
    ) as InteractionStats["byChannel"],
    byStatus: {
      new: all.filter((item) => item.status === "new").length,
      pending: all.filter((item) => item.status === "pending").length,
      drafted: all.filter((item) => item.status === "drafted").length,
      replied: all.filter((item) => item.status === "replied").length,
      escalated: all.filter((item) => item.status === "escalated").length,
      resolved: all.filter((item) => item.status === "resolved").length,
    },
    byBrand,
  };
}
