/**
 * Smart Display de SAC (pedido del usuario, noviembre 2026): una vista para pantalla en Resumen SAC
 * con las cuentas activas, los mensajes del período agrupados por tema y los casos críticos que
 * siguen abiertos, por cuenta.
 *
 * Grupos de tema (sobre el texto y la clasificación del protocolo SAC; para Reclamo también la IA en
 * sombra, ver `aiComplaintOpinion`):
 * - social: funas, polémicas, boicots, denuncias públicas, discriminación;
 * - reclamo: reclamos y mensajes negativos;
 * - sensible: legal, fraude, pagos, salud, seguridad, amenazas, datos personales;
 * - general: preguntas sobre producto, precio, stock, despacho, pedidos, horarios, tiendas, contacto;
 * - positivo: saludos, agradecimientos y felicitaciones;
 * - menciones: menciones en historias, reacciones y archivos sin texto;
 * - otros: lo demás.
 *
 * Crítico = mensaje del cliente abierto (sin responder ni resolver) que contiene una palabra gatillo
 * (`server/critical-triggers.ts`: demanda, ley, funa, incumplimiento, estafa, Sernac…). Ya no lo es
 * por la categoría, el riesgo del protocolo ni la marca «sensible» de la IA (pedido del usuario,
 * diciembre 2026: salían críticos casos comunes).
 * Cuenta solo mensajes entrantes; nunca registros cargados a mano ni historial importado.
 *
 * En vivo (pedido del usuario, diciembre 2026: «que sea más persistente»): la web lo recalcula a los
 * pocos segundos de cada cambio de la bandeja. Cada cuenta muestra las palabras que dispararon sus
 * críticos abiertos; lo ya respondido o resuelto deja de verse (el usuario no lo quiere a la vista).
 * El tema también usa las palabras gatillo: una funa siempre cae en Social y una demanda o estafa en
 * Sensibles aunque el protocolo no las haya clasificado así.
 */
import { conversationKey } from "./sac-automation.js";
import { ruleText } from "./voice-transcript.js";
import { criticalTriggerOf } from "./critical-triggers.js";
import { isImportedHistory, manualLevelOf, type Brand, type Channel, type Interaction } from "./types.js";
import { inNetworkScope, isAnsweredReceived, isReceivedMessage } from "./figures.js";

export type SmartTheme = "social" | "reclamo" | "sensible" | "general" | "positivo" | "menciones" | "otros";
export const SMART_THEMES: SmartTheme[] = ["social", "reclamo", "sensible", "general", "positivo", "menciones", "otros"];

const SOCIAL_PATTERNS = [
  /\bfuna/, /\bfunar/, /\bpolemic/, /\bboicot/, /\bescandal/, /\bverguenza/, /\bvergonzos/, /\bdenunci/,
  /\bviral/, /\bracis/, /\bmachis/, /\bdiscrimin/, /\bacoso/, /\bmaltrat/, /\babus/, /\bno compren/,
  /\bnunca mas compro/, /\bcancelad/, /\bindignant/, /\bpesimos?\b.*\bempresa/, /\bexpuest/, /\bxenofob/, /\bhomofob/,
];
const SENSITIVE_CATEGORIES = new Set(["amenaza", "fraude", "seguridad", "legal", "salud", "datos_personales", "pago"]);
const GENERAL_CATEGORIES = new Set(["precio", "stock", "despacho", "seguimiento_pedido", "horarios", "ubicacion", "contacto", "consulta", "producto", "informacion"]);
const POSITIVE_CATEGORIES = new Set(["saludo", "agradecimiento", "felicitacion"]);
const OPEN_STATUSES = new Set(["new", "pending", "drafted", "escalated"]);

/**
 * Opinión de la IA en sombra sobre si el mensaje es un reclamo (pedido del usuario, diciembre 2026:
 * «que la IA detecte mensajes que sí son reclamos»). Solo mueve el tema Reclamo, y con él la
 * prioridad Alta; nunca la revisión humana, lo crítico, lo sensible ni los Reportes.
 * - `complaint`: la IA lo ve como reclamo o crítica negativa (confianza ≥ 0,7) aunque las reglas no.
 * - `not_complaint`: la IA está segura (≥ 0,85) de que es otra cosa con tono no negativo; corrige lo
 *   que las reglas tomaron por reclamo. Nunca en reseñas (las estrellas mandan).
 * Sin clasificación de la IA (marca no autorizada o IA apagada) decide solo la regla.
 */
const AI_ADD_CONFIDENCE = 0.7;
const AI_REMOVE_CONFIDENCE = 0.85;
const AI_COMPLAINT_CATEGORIES = new Set(["reclamo", "critica"]);
const AI_GENERAL_CATEGORIES = new Set([
  "consulta_producto", "precio", "stock", "despacho", "seguimiento_pedido", "postventa",
  "pago_facturacion", "horarios_ubicacion", "contacto", "consulta_general",
]);

export function aiComplaintOpinion(interaction: Pick<Interaction, "aiTriage"> & { type?: Interaction["type"] }): "complaint" | "not_complaint" | undefined {
  const ai = interaction.aiTriage;
  if (!ai || ai.ruido) return undefined;
  const says = AI_COMPLAINT_CATEGORIES.has(ai.categoria) || ai.tonalidad === "negative";
  if (says) return ai.confianza >= AI_ADD_CONFIDENCE ? "complaint" : undefined;
  if (interaction.type === "review") return undefined;
  return ai.confianza >= AI_REMOVE_CONFIDENCE ? "not_complaint" : undefined;
}

function plain(text: string): string {
  return text.toLocaleLowerCase("es-CL").normalize("NFD").replace(/[̀-ͯ]/g, "");
}

export function isSocialText(text: string): boolean {
  const value = plain(text);
  return SOCIAL_PATTERNS.some((pattern) => pattern.test(value));
}

/** Reclamos que el protocolo no clasificó (servicio, demoras, sin respuesta, sin solución). */
const RECLAMO_PATTERNS = [
  /\bpesim/, /\bel peor\b|\bde lo peor\b|\blos peores\b/, /\bmal servicio\b|\bmala atencion\b|\bpesima atencion\b/,
  /\bno (me )?(han|ha) (dado|respondido|contestado|llegado|devuelto|solucionado|resuelto)/, /\bno (me )?(contesta|contestan|responde|responden)\b/,
  /\bnadie (me )?(responde|contesta|ayuda|soluciona)/, /\bsin (respuesta|solucion)\b/, /\b(?:pasaron|han pasado|pasado|van|llevo|llevamos|mas de|ya son)\s+(?:\w+\s+){0,2}dias habiles\b/, /\breclam/, /\bqueja/,
  /\bdecepcion/, /\bno se han puesto en contacto\b/, /\btodavia no (me )?(llega|llego|responden)/, /\breembols/, /\bdevolucion/,
];

/** El texto suena a reclamo (reembolso, devolución, no llegó, nadie responde…), sea cual sea la categoría. */
export function isComplaintText(text: string): boolean {
  const value = plain(text).trim();
  return RECLAMO_PATTERNS.some((pattern) => pattern.test(value)) || /\bno (me )?(ha |han )?llega(do|ron)?\b|\bnunca (me )?llego\b/.test(value);
}

/** Consultas sobre producto, compra, precio, envío, tiendas… aunque el protocolo no las haya clasificado. */
const GENERAL_PATTERNS = [
  /\?/, /\b(cuanto|cuánto|donde|cuando|como|cual|que precio|precio|valor|cuesta|sale|stock|disponib|tienen|venden|hay )/,
  /\b(talla|tallas|numero|color|modelo|medida|producto|catalogo|coleccion|compra|comprar|pedido|orden|envio|despacho|retiro|delivery|tienda|sucursal|local|horario|abren|cierran)/,
  /\b(info|informacion|consulta|cotiz|necesito|quiero|quisiera|me interesa|reserv|matricula|admision|postul|arriendo|bodega|pasaje|viaje|ruta|boleto)/,
];
const POSITIVE_PATTERNS = [
  /^(hola|holi|buenas|buenos dias|buenas tardes|buenas noches)\b/, /\b(gracias|agradec|felicit|excelente|me encanta|me encantan|hermos|lind[oa]s?|precios[oa]|genial|bacan|maravill|amo |te amo|los amo|top)\b/,
  /[❤😍🔥👏🙌💜💙💚🥰😊🤩✨💯]/u,
];

/** Palabras gatillo que son de exposición pública (van a Social); las demás (legales, fraude…) a Sensibles. */
const SOCIAL_TRIGGERS = new Set(["funa", "exponer", "boicot", "discriminación", "acoso", "denuncia"]);

export function themeOf(interaction: Pick<Interaction, "text" | "category" | "sentiment" | "automation" | "metricoolRef"> & Partial<Pick<Interaction, "aiTriage" | "type">>): SmartTheme {
  // Con nota de voz transcrita, las reglas leen también lo que dijo el cliente.
  const spoken = ruleText(interaction);
  if (isSocialText(spoken)) return "social";
  const trigger = criticalTriggerOf(spoken);
  // La IA que leyó el mensaje y dijo con confianza que no es crítico quita el tema que dio la palabra.
  const aiDismissed = interaction.aiTriage?.critico === false && interaction.aiTriage.confianza >= AI_CRITICAL_REMOVE_CONFIDENCE;
  if (trigger && !aiDismissed) return SOCIAL_TRIGGERS.has(trigger) ? "social" : "sensible";
  const kind = interaction.metricoolRef?.contentContext?.kind;
  if (kind === "story_mention" || kind === "reaction" || kind === "unsupported" || kind === "unavailable") return "menciones";
  const category = interaction.automation?.intent || interaction.category || "";
  if (SENSITIVE_CATEGORIES.has(category)) return "sensible";
  const ai = aiComplaintOpinion(interaction);
  if (ai === "complaint") return "reclamo";
  const rulesMayComplain = ai !== "not_complaint";
  if (rulesMayComplain && (category === "reclamo" || interaction.sentiment === "negative")) return "reclamo";
  if (GENERAL_CATEGORIES.has(category)) return "general";
  if (POSITIVE_CATEGORIES.has(category)) return "positivo";
  if (ai === "not_complaint" && interaction.aiTriage) {
    if (interaction.aiTriage.categoria === "agradecimiento") return "positivo";
    if (AI_GENERAL_CATEGORIES.has(interaction.aiTriage.categoria)) return "general";
  }
  const text = plain(spoken).trim();
  if (rulesMayComplain && RECLAMO_PATTERNS.some((pattern) => pattern.test(text))) return "reclamo";
  if (GENERAL_PATTERNS.some((pattern) => pattern.test(text))) return "general";
  if (POSITIVE_PATTERNS.some((pattern) => pattern.test(text) || pattern.test(spoken))) return "positivo";
  // Un archivo sin texto (foto, audio, video) es una mención de contenido, no una consulta.
  if (kind === "attachment" && !/[\p{L}]{3}/u.test(text.replace(/\[(imagen|video|audio|sticker|documento|archivo adjunto)\]/g, ""))) return "menciones";
  return "otros";
}

/** Confianza con la que la IA confirma un crítico sin palabra gatillo, o descarta uno que la tiene. */
const AI_CRITICAL_ADD_CONFIDENCE = 0.75;
const AI_CRITICAL_REMOVE_CONFIDENCE = 0.7;

/**
 * Motivo de un mensaje abierto del cliente que es crítico, o `undefined` si no lo es.
 *
 * Las palabras gatillo (`server/critical-triggers.ts`) deciden mientras la IA no haya leído el
 * mensaje. Con la opinión de la IA en sombra (`aiTriage.critico`, desde `sac-triage-v4`; pedido del
 * usuario, diciembre 2026: «la IA debería poder leer los mensajes y analizar mejor el tipo de
 * criticidad»): si dice que no es crítico con confianza ≥ 0.7, la palabra gatillo no basta; si dice
 * que sí con confianza ≥ 0.75, es crítico aunque no haya palabra gatillo, con su motivo. Lo que la
 * IA marca como ruido nunca es crítico por la IA.
 */
export function criticalReasonOf(interaction: Pick<Interaction, "direction" | "status" | "text"> & Partial<Pick<Interaction, "metricoolRef" | "aiTriage">>): string | undefined {
  if (interaction.direction !== "inbound" || !OPEN_STATUSES.has(interaction.status)) return undefined;
  // Lo que una persona decidió a mano gana sobre las palabras y la IA.
  const manual = manualLevelOf(interaction);
  if (manual) return manual === "critical" ? "marcado por el equipo" : undefined;
  const trigger = criticalTriggerOf(ruleText(interaction));
  const ai = interaction.aiTriage;
  if (!ai || ai.critico === undefined) return trigger;
  if (!ai.critico) return trigger && ai.confianza < AI_CRITICAL_REMOVE_CONFIDENCE ? trigger : undefined;
  if (trigger) return trigger;
  if (ai.ruido && ai.ruido !== "ninguno") return undefined;
  return ai.confianza >= AI_CRITICAL_ADD_CONFIDENCE ? (ai.motivoCritico || "según la IA") : undefined;
}

export function isCritical(interaction: Pick<Interaction, "direction" | "status" | "text"> & Partial<Pick<Interaction, "metricoolRef" | "aiTriage">>): boolean {
  return criticalReasonOf(interaction) !== undefined;
}

export interface SmartDisplayData {
  from: string;
  to: string;
  accounts: { active: number; inSac: number; total: number };
  /** Mensajes recibidos en el período (regla de server/figures.ts). `comments` incluye reseñas; `reviews` las separa. */
  totals: { messages: number; dms: number; comments: number; reviews: number };
  /** Mensajes recibidos en el período que ya quedaron respondidos (por el equipo o la IA). */
  answered: { total: number; dms: number; comments: number };
  themes: Record<"comments" | "dms", Record<SmartTheme, number>>;
  critical: {
    /** Conversaciones con un crítico abierto (sin límite de antigüedad). */
    total: number;
    dms: number;
    comments: number;
    /** Cuentas con críticos abiertos y las palabras que los dispararon. */
    accounts: Array<{ brandId: string; accountId: string; name: string; dms: number; comments: number; triggers: string[]; latestAt: string }>;
  };
  generatedAt: string;
}

const emptyThemes = (): Record<SmartTheme, number> => ({ social: 0, reclamo: 0, sensible: 0, general: 0, positivo: 0, menciones: 0, otros: 0 });

/** Un caso crítico abierto para la alerta de la barra superior (sin el texto del mensaje). */
export interface OpenCriticalCase {
  id: string;
  brandId: string;
  brandName: string;
  accountId: string;
  channel: Interaction["channel"];
  type: Interaction["type"];
  customerName: string;
  /** Palabra gatillo que lo hizo crítico. */
  trigger: string;
  createdAt: string;
}

/** Lo que necesita openCriticalCases de cada fila de la bandeja (InboxContactSummary). */
interface CriticalContact {
  brandId: string;
  accountId: string;
  channel: Interaction["channel"];
  customerName: string;
  critical?: { id: string; reason: string; at: string; type: Interaction["type"] };
}

/**
 * Alerta de críticos (pedido del usuario, diciembre 2026: «una alerta que parpadee y que no se vaya
 * hasta que los mensajes se hayan respondido», para todos y todas las cuentas). Una persona por fila
 * de la Bandeja con un crítico abierto (`critical` de groupInboxContacts: palabra gatillo, el más
 * reciente, sin el spam detectado por reglas), de las cuentas visibles y activas. Es la misma regla
 * de la pestaña Críticos de la Bandeja y del Smart Display, para que los números coincidan. Sin
 * límite de antigüedad: un caso deja de estar aquí solo cuando alguien lo responde, lo resuelve o
 * lo archiva. Del más reciente al más antiguo.
 */
export function openCriticalCases(input: { brands: Brand[]; contacts: CriticalContact[] }): OpenCriticalCase[] {
  const brands = new Map(input.brands.filter((brand) => brand.active && brand.account.active).map((brand) => [brand.id, brand]));
  return input.contacts
    .filter((contact) => contact.critical && brands.has(contact.brandId))
    .map((contact) => ({
      id: contact.critical!.id,
      brandId: contact.brandId,
      brandName: brands.get(contact.brandId)?.name ?? contact.brandId,
      accountId: contact.accountId,
      channel: contact.channel,
      type: contact.critical!.type,
      customerName: contact.customerName,
      trigger: contact.critical!.reason,
      createdAt: contact.critical!.at,
    }))
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt) || right.id.localeCompare(left.id));
}

/**
 * Cifras del Smart Display. `brands` son las cuentas visibles del alcance (ya filtradas por En SAC
 * si corresponde); `interactions` las de esas cuentas. Los temas cuentan lo recibido en el período;
 * los críticos, todo lo que sigue abierto, sin límite de antigüedad (`criticalInteractions`: el
 * historial operativo completo de esas cuentas; sin él se usan `interactions`).
 */
export function buildSmartDisplay(input: {
  brands: Brand[];
  allBrands: Brand[];
  interactions: Interaction[];
  /**
   * Críticos abiertos ya calculados con la regla de la Bandeja (openCriticalCases). Sin ellos se
   * detectan sobre `interactions`, uno por conversación.
   */
  criticalCases?: OpenCriticalCase[];
  /**
   * Redes «En SAC» por cuenta (`sacNetworkScope`): los recibidos, respondidos y temas cuentan solo
   * esas redes, igual que el tablero de Mensajes recibidos. Los críticos siguen por cuenta, como
   * la Bandeja y el Inicio.
   */
  networkScope?: Map<string, Set<Channel>>;
  from: Date;
  to: Date;
  now?: Date;
}): SmartDisplayData {
  const now = input.now ?? new Date();
  const brandIds = new Set(input.brands.map((brand) => brand.id));
  const inbound = input.interactions.filter((item) => brandIds.has(item.brandId) && isReceivedMessage(item));
  const inPeriod = inbound.filter((item) => {
    const at = Date.parse(item.createdAt);
    return at >= input.from.getTime() && at <= input.to.getTime() && inNetworkScope(item, input.networkScope);
  });
  const themes = { comments: emptyThemes(), dms: emptyThemes() };
  for (const item of inPeriod) {
    themes[item.type === "dm" ? "dms" : "comments"][themeOf(item)] += 1;
  }

  // Críticos abiertos, sin límite de antigüedad: uno por conversación (el más reciente). Lo
  // respondido o resuelto no se muestra.
  const detections = new Map<string, { item: Pick<Interaction, "brandId" | "accountId" | "type" | "createdAt">; trigger: string }>();
  if (input.criticalCases) {
    for (const item of input.criticalCases) {
      if (brandIds.has(item.brandId)) detections.set(item.id, { item, trigger: item.trigger });
    }
  } else {
    for (const item of inbound) {
      const trigger = criticalReasonOf(item);
      if (!trigger) continue;
      const key = `${item.accountId}:${conversationKey(item)}`;
      const current = detections.get(key);
      if (!current || Date.parse(item.createdAt) > Date.parse(current.item.createdAt)) detections.set(key, { item, trigger });
    }
  }
  const byAccount = new Map<string, SmartDisplayData["critical"]["accounts"][number]>();
  for (const { item, trigger } of detections.values()) {
    const brand = input.brands.find((candidate) => candidate.id === item.brandId);
    const row = byAccount.get(item.accountId) ?? {
      brandId: item.brandId,
      accountId: item.accountId,
      name: brand?.name ?? item.brandId,
      dms: 0,
      comments: 0,
      triggers: [],
      latestAt: item.createdAt,
    };
    if (item.type === "dm") row.dms += 1;
    else row.comments += 1;
    if (!row.triggers.includes(trigger)) row.triggers.push(trigger);
    if (Date.parse(item.createdAt) > Date.parse(row.latestAt)) row.latestAt = item.createdAt;
    byAccount.set(item.accountId, row);
  }
  const criticalAccounts = [...byAccount.values()].sort((left, right) =>
    (right.dms + right.comments) - (left.dms + left.comments)
    || Date.parse(right.latestAt) - Date.parse(left.latestAt));


  const visible = input.allBrands.filter((brand) => brand.active && brand.account.active);
  return {
    from: input.from.toISOString(),
    to: input.to.toISOString(),
    accounts: {
      active: input.brands.length,
      inSac: visible.filter((brand) => brand.account.sacChannels?.length).length,
      total: visible.length,
    },
    totals: {
      messages: inPeriod.length,
      dms: inPeriod.filter((item) => item.type === "dm").length,
      comments: inPeriod.filter((item) => item.type !== "dm").length,
      reviews: inPeriod.filter((item) => item.type === "review").length,
    },
    answered: (() => {
      const replied = inPeriod.filter(isAnsweredReceived);
      const dms = replied.filter((item) => item.type === "dm").length;
      return { total: replied.length, dms, comments: replied.length - dms };
    })(),
    themes,
    critical: {
      total: detections.size,
      dms: criticalAccounts.reduce((sum, row) => sum + row.dms, 0),
      comments: criticalAccounts.reduce((sum, row) => sum + row.comments, 0),
      accounts: criticalAccounts,
    },
    generatedAt: now.toISOString(),
  };
}
