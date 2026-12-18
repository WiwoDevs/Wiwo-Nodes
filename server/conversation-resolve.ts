/**
 * Resolver una conversación entera y cierres de cortesía (pedido del usuario, diciembre 2026:
 * «cuando hay varios mensajes, se pide resolver uno por uno, es mejor resolver todo altiro y cuando
 * el usuario mande otro mensaje, se re abre el caso como nuevo. con cuidado cuando el usuario diga
 * cosas como "gracias" o cosas así luego de apretar resolver, porque puede reabrir el caso»).
 *
 * Alcance de «Resolver» (`resolutionScopeKey`):
 * - Mensajes directos (Instagram, Facebook, WhatsApp) y reseñas: todo lo abierto que escribió esa
 *   persona en esa cuenta y red (la misma fila de la Bandeja y el mismo chat).
 * - Comentarios: lo abierto de esa persona en la misma publicación. No la publicación entera,
 *   porque ahí comentan muchas personas y cada una tiene su propia consulta; tampoco los comentarios
 *   de la persona en otras publicaciones, que son otro tema con otro contexto.
 *
 * Cada mensaje entrante sigue siendo su propia interacción: lo que el cliente escriba después de
 * resolver llega como un caso nuevo, salvo un agradecimiento o un «ok» que llega poco después del
 * cierre (`courtesyClosures`), que queda resuelto solo, auditado y reabrible.
 */
import { criticalTriggerOf } from "./critical-triggers.js";
import { inboxPersonKey, postKeyFor } from "./inbox-contacts.js";
import { isSensitiveCase } from "./reply-window.js";
import { randomUUID } from "node:crypto";
import type { DataStore, Interaction } from "./types.js";

/** Quién figura en el motivo de los cierres que hace wiwo.sac solo. */
export const SYSTEM_ACTOR = { userId: "system", displayName: "wiwo.sac" } as const;

export const OPEN_CASE_STATUSES: ReadonlySet<Interaction["status"]> = new Set(["new", "pending", "drafted", "escalated"]);

/** Motivo propio del cierre de cortesía: no está en el catálogo del diálogo Resolver. */
export const COURTESY_CLOSE_REASON = {
  code: "courtesy_after_resolve",
  label: "Agradecimiento tras resolver",
} as const;

/** Ventana corta tras «Resolver» en la que un agradecimiento no abre trabajo. */
export const COURTESY_WINDOW_MS = 12 * 60 * 60 * 1000;

/**
 * Motivos con los que una persona da por resuelta la conversación. Los cierres de sistema o en lote
 * (spam, fuera de plazo, críticos archivados, acciones locales) no cuentan: tras ellos un «gracias»
 * sigue siendo trabajo que alguien debe ver.
 */
const PERSON_RESOLVED_CODES = new Set([
  "answered",
  "request_completed",
  "duplicate",
  "no_response",
  "transferred_external",
  "other",
]);

function timestampOf(interaction: Interaction): number {
  const value = Date.parse(interaction.createdAt);
  return Number.isFinite(value) ? value : 0;
}

/** Llave del alcance de «Resolver»; `undefined` si el mensaje no es de un cliente. */
export function resolutionScopeKey(interaction: Interaction): string | undefined {
  if (interaction.direction !== "inbound") return undefined;
  const person = inboxPersonKey(interaction);
  if (interaction.type === "comment") {
    const post = postKeyFor(interaction) ?? interaction.metricoolRef?.threadId ?? interaction.id;
    return `comment\u0000${post}\u0000${person}`;
  }
  return `${interaction.type}\u0000${person}`;
}

/** Mensajes importados o cargados a mano: nunca son trabajo operativo. */
function isOperational(interaction: Interaction): boolean {
  return interaction.source !== "planilla" && !interaction.metricoolRef?.whatsapp?.history;
}

/**
 * Los otros mensajes abiertos de la misma conversación que «Resolver» cierra junto con `target`.
 * Solo los que llegaron hasta `throughAt` (lo último que la persona tenía en pantalla), para no
 * cerrar a ciegas un mensaje que entró mientras decidía.
 */
export function conversationSiblings(
  interactions: Interaction[],
  target: Interaction,
  throughAt?: string,
): Interaction[] {
  const key = resolutionScopeKey(target);
  if (!key) return [];
  const limit = Math.max(timestampOf(target), throughAt ? Date.parse(throughAt) || 0 : Date.now());
  return interactions.filter((item) => item.id !== target.id
    && item.accountId === target.accountId
    && OPEN_CASE_STATUSES.has(item.status)
    && isOperational(item)
    && timestampOf(item) <= limit
    && resolutionScopeKey(item) === key);
}

// --- Cortesía ---------------------------------------------------------------------------------

function plain(text: string): string {
  return text
    .toLocaleLowerCase("es-CL")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    // «graciaaas», «okkk», «perfectooo»: las letras repetidas se cuentan una vez.
    .replace(/([a-z])\1+/g, "$1");
}

/** Palabras que por sí solas no agregan nada pendiente. Se comparan ya normalizadas con `plain`. */
const COURTESY_WORDS = new Set([
  "gracias", "gracia", "grax", "grs", "muchas", "muchisimas", "mil", "agradezco", "agradecido", "agradecida",
  "agradecidos", "ok", "oki", "okey", "okay", "okis", "vale", "listo", "lista", "listos", "perfecto", "perfecta",
  "genial", "excelente", "buenisimo", "buenisima", "bueno", "buena", "super", "bacan", "bkn", "dale", "ya",
  "si", "entendido", "entendida", "saludos", "slds", "igualmente", "amable", "amables", "muy", "tan", "son",
  "es", "usted", "ustedes", "por", "todo", "la", "el", "su", "tu", "ayuda", "atencion", "info", "informacion",
  "respuesta", "de", "nada", "a", "ti", "te", "les", "lo", "thanks", "thank", "you", "thx", "ty", "nice",
  "great", "cool", "un", "abrazo", "besos", "bendiciones", "feliz", "dia", "tarde", "noche", "buen", "buenas",
  "y", "que", "esten", "bien",
]);

/** Palabras que hacen de un mensaje un agradecimiento o una confirmación (no solo relleno). */
const COURTESY_CORE = new Set([
  "gracias", "gracia", "grax", "grs", "agradezco", "agradecido", "agradecida", "agradecidos", "ok", "oki",
  "okey", "okay", "okis", "vale", "listo", "lista", "listos", "perfecto", "perfecta", "genial", "excelente",
  "buenisimo", "buenisima", "super", "bacan", "bkn", "dale", "entendido", "entendida", "thanks", "thank",
  "thx", "ty", "nice", "great", "cool",
]);

/** Emojis de agradecimiento, aprobación o cariño (con sus variantes de tono de piel). */
const COURTESY_EMOJI = /(?:👍|🙏|❤|♥|💙|💚|💜|🤍|🖤|🧡|💛|💕|💖|😊|🙂|😀|😁|😄|😃|🥰|😍|🤗|👌|🙌|💪|✨|🫶|😉|☺|👏|🤝|😘|🌹|🌷|🎉)/gu;
const EMOJI_MODIFIERS = /[\u{1F3FB}-\u{1F3FF}️‍]/gu;

/**
 * ¿El mensaje es solo cortesía («gracias», «ok», «👍», «muchas gracias por la ayuda!»)? Corto, sin
 * preguntas, sin palabras fuera de la lista y sin palabras gatillo de críticos. Cualquier otra
 * cosa («gracias pero aún no llega», «ok y el envío?») abre un caso como siempre.
 */
export function isCourtesyOnly(text: string | undefined): boolean {
  const raw = (text ?? "").trim();
  if (!raw || raw.length > 80 || /[?¿]/.test(raw) || criticalTriggerOf(raw)) return false;
  const withoutEmoji = raw.replace(EMOJI_MODIFIERS, "").replace(COURTESY_EMOJI, " ");
  const hasEmoji = withoutEmoji !== raw.replace(EMOJI_MODIFIERS, "");
  const words = plain(withoutEmoji)
    .replace(/[.,;:!¡~*\-_()"'«»]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length > 10) return false;
  if (words.some((word) => !COURTESY_WORDS.has(word))) return false;
  return hasEmoji || words.some((word) => COURTESY_CORE.has(word));
}

export interface CourtesyClosure {
  interactionId: string;
  /** El mensaje que la persona resolvió y cuyo cierre abre la ventana. */
  resolvedInteractionId: string;
  resolvedAt: string;
}

function personResolution(interaction: Interaction): number | undefined {
  if (interaction.status !== "resolved") return undefined;
  const reason = interaction.statusReason;
  if (!reason?.changedBy || reason.changedBy.userId === SYSTEM_ACTOR.userId || !PERSON_RESOLVED_CODES.has(reason.code)) return undefined;
  const at = Date.parse(reason.changedAt);
  return Number.isFinite(at) ? at : undefined;
}

/**
 * Mensajes nuevos (`candidateIds`) que son solo cortesía y llegaron dentro de la ventana tras una
 * conversación que una persona resolvió. Nunca cierra un mensaje sensible o crítico, uno con una
 * marca manual de nivel, ni uno cuya conversación todavía tiene otro mensaje abierto.
 */
export function courtesyClosures(
  interactions: Interaction[],
  candidateIds: Iterable<string>,
): CourtesyClosure[] {
  const candidates = new Set(candidateIds);
  if (!candidates.size) return [];
  const byScope = new Map<string, Interaction[]>();
  const wanted = new Set<string>();
  for (const item of interactions) {
    if (!candidates.has(item.id)) continue;
    const key = resolutionScopeKey(item);
    if (key) wanted.add(key);
  }
  for (const item of interactions) {
    const key = resolutionScopeKey(item);
    if (!key || !wanted.has(key) || !isOperational(item)) continue;
    const list = byScope.get(key) ?? [];
    list.push(item);
    byScope.set(key, list);
  }

  const closures: CourtesyClosure[] = [];
  for (const item of interactions) {
    if (!candidates.has(item.id) || item.direction !== "inbound" || !OPEN_CASE_STATUSES.has(item.status)) continue;
    if (!isOperational(item) || !isCourtesyOnly(item.text) || isSensitiveCase(item)) continue;
    if (item.metricoolRef?.levelOverride) continue;
    const scope = byScope.get(resolutionScopeKey(item)!) ?? [];
    const at = timestampOf(item);
    // Otro mensaje abierto de la conversación (anterior o simultáneo): la conversación sigue
    // abierta y el agradecimiento se lee junto con lo demás.
    if (scope.some((other) => other.id !== item.id && OPEN_CASE_STATUSES.has(other.status)
      && !(candidates.has(other.id) && isCourtesyOnly(other.text)))) continue;
    // El mensaje previo que decide: el último que no fue a su vez un cierre de cortesía.
    const previous = scope
      .filter((other) => other.id !== item.id && timestampOf(other) <= at
        && other.statusReason?.code !== COURTESY_CLOSE_REASON.code)
      .sort((left, right) => timestampOf(right) - timestampOf(left))[0];
    if (!previous) continue;
    const resolvedAt = personResolution(previous);
    if (resolvedAt === undefined || at < resolvedAt || at - resolvedAt > COURTESY_WINDOW_MS) continue;
    closures.push({
      interactionId: item.id,
      resolvedInteractionId: previous.id,
      resolvedAt: new Date(resolvedAt).toISOString(),
    });
  }
  return closures;
}

/**
 * Cierra como «Agradecimiento tras resolver» los mensajes de cortesía detectados. Queda en el
 * historial (actor sistema, con el mensaje cuyo cierre abrió la ventana) y se puede reabrir como
 * cualquier caso resuelto. Devuelve los ids cerrados.
 */
export function applyCourtesyClosures(
  store: Pick<DataStore, "interactions">,
  candidateIds: Iterable<string>,
  now = new Date(),
): string[] {
  const closures = courtesyClosures(store.interactions, candidateIds);
  if (!closures.length) return [];
  const byId = new Map(store.interactions.map((item) => [item.id, item]));
  const at = now.toISOString();
  const closed: string[] = [];
  for (const closure of closures) {
    const item = byId.get(closure.interactionId);
    if (!item || !OPEN_CASE_STATUSES.has(item.status)) continue;
    item.status = "resolved";
    item.statusReason = {
      code: COURTESY_CLOSE_REASON.code,
      label: COURTESY_CLOSE_REASON.label,
      changedAt: at,
      changedBy: { ...SYSTEM_ACTOR },
    };
    item.audit.push({
      id: randomUUID(),
      at,
      action: "status_changed",
      actor: "system",
      detail: `${COURTESY_CLOSE_REASON.label}: solo agradece o confirma poco después de que una persona resolvió la conversación. Se puede reabrir.`,
      metadata: {
        status: "resolved",
        reasonCode: COURTESY_CLOSE_REASON.code,
        resolvedInteractionId: closure.resolvedInteractionId,
        resolvedAt: closure.resolvedAt,
      },
    });
    item.version = (Number.isInteger(item.version) && item.version > 0 ? item.version : 1) + 1;
    item.updatedAt = at;
    closed.push(item.id);
  }
  return closed;
}
