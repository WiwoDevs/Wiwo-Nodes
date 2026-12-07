/**
 * Smart Display de SAC (pedido del usuario, noviembre 2026): una vista para pantalla en Resumen SAC
 * con las cuentas activas, los mensajes del período agrupados por tema y los casos críticos que
 * siguen abiertos, por cuenta.
 *
 * Grupos de tema (sin IA, sobre el texto y la clasificación que ya hace el protocolo SAC):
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
import { criticalTriggerOf } from "./critical-triggers.js";
import { isImportedHistory, type Brand, type Interaction } from "./types.js";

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
  /\bnadie (me )?(responde|contesta|ayuda|soluciona)/, /\bsin (respuesta|solucion)\b/, /\bdias habiles\b/, /\breclam/, /\bqueja/,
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

export function themeOf(interaction: Pick<Interaction, "text" | "category" | "sentiment" | "automation" | "metricoolRef">): SmartTheme {
  if (isSocialText(interaction.text)) return "social";
  const trigger = criticalTriggerOf(interaction.text);
  if (trigger) return SOCIAL_TRIGGERS.has(trigger) ? "social" : "sensible";
  const kind = interaction.metricoolRef?.contentContext?.kind;
  if (kind === "story_mention" || kind === "reaction" || kind === "unsupported" || kind === "unavailable") return "menciones";
  const category = interaction.automation?.intent || interaction.category || "";
  if (SENSITIVE_CATEGORIES.has(category)) return "sensible";
  if (category === "reclamo" || interaction.sentiment === "negative") return "reclamo";
  if (GENERAL_CATEGORIES.has(category)) return "general";
  if (POSITIVE_CATEGORIES.has(category)) return "positivo";
  const text = plain(interaction.text).trim();
  if (RECLAMO_PATTERNS.some((pattern) => pattern.test(text))) return "reclamo";
  if (GENERAL_PATTERNS.some((pattern) => pattern.test(text))) return "general";
  if (POSITIVE_PATTERNS.some((pattern) => pattern.test(text) || pattern.test(interaction.text))) return "positivo";
  // Un archivo sin texto (foto, audio, video) es una mención de contenido, no una consulta.
  if (kind === "attachment" && !/[\p{L}]{3}/u.test(text.replace(/\[(imagen|video|audio|sticker|documento|archivo adjunto)\]/g, ""))) return "menciones";
  return "otros";
}

/** Palabra gatillo de un mensaje abierto del cliente, o `undefined` si no es crítico. */
export function criticalReasonOf(interaction: Pick<Interaction, "direction" | "status" | "text">): string | undefined {
  if (interaction.direction !== "inbound" || !OPEN_STATUSES.has(interaction.status)) return undefined;
  return criticalTriggerOf(interaction.text);
}

export function isCritical(interaction: Pick<Interaction, "direction" | "status" | "text">): boolean {
  return criticalReasonOf(interaction) !== undefined;
}

export interface SmartDisplayData {
  from: string;
  to: string;
  accounts: { active: number; inSac: number; total: number };
  totals: { messages: number; dms: number; comments: number };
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

/**
 * Alerta de críticos (pedido del usuario, diciembre 2026: «una alerta que parpadee y que no se vaya
 * hasta que los mensajes se hayan respondido», para todos y todas las cuentas): los mismos críticos
 * abiertos del Smart Display (palabra gatillo, uno por conversación, el más reciente), de las
 * cuentas visibles y activas, sin registros a mano ni historial importado. Sin límite de antigüedad
 * (pedido del usuario, diciembre 2026: «que siga hasta que alguien lo responda»): un caso deja de
 * estar aquí solo cuando alguien lo responde o lo resuelve. Del más reciente al más antiguo.
 */
export function openCriticalCases(input: { brands: Brand[]; interactions: Interaction[] }): OpenCriticalCase[] {
  const brands = new Map(input.brands.filter((brand) => brand.active && brand.account.active).map((brand) => [brand.id, brand]));
  const latest = new Map<string, { item: Interaction; trigger: string }>();
  for (const item of input.interactions) {
    if (!brands.has(item.brandId) || item.source === "planilla" || isImportedHistory(item)) continue;
    const trigger = criticalReasonOf(item);
    if (!trigger) continue;
    const key = `${item.accountId}:${conversationKey(item)}`;
    const current = latest.get(key);
    if (!current || Date.parse(item.createdAt) > Date.parse(current.item.createdAt)) latest.set(key, { item, trigger });
  }
  return [...latest.values()]
    .sort((left, right) => Date.parse(right.item.createdAt) - Date.parse(left.item.createdAt) || right.item.id.localeCompare(left.item.id))
    .map(({ item, trigger }) => ({
      id: item.id,
      brandId: item.brandId,
      brandName: brands.get(item.brandId)?.name ?? item.brandId,
      accountId: item.accountId,
      channel: item.channel,
      type: item.type,
      customerName: item.customerName,
      trigger,
      createdAt: item.createdAt,
    }));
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
  /** Historial completo para los críticos abiertos (sin límite de antigüedad). */
  criticalInteractions?: Interaction[];
  from: Date;
  to: Date;
  now?: Date;
}): SmartDisplayData {
  const now = input.now ?? new Date();
  const brandIds = new Set(input.brands.map((brand) => brand.id));
  const inbound = input.interactions.filter((item) => brandIds.has(item.brandId)
    && item.direction === "inbound"
    && item.source !== "planilla"
    && !isImportedHistory(item));
  const inPeriod = inbound.filter((item) => {
    const at = Date.parse(item.createdAt);
    return at >= input.from.getTime() && at <= input.to.getTime();
  });
  const themes = { comments: emptyThemes(), dms: emptyThemes() };
  for (const item of inPeriod) {
    themes[item.type === "dm" ? "dms" : "comments"][themeOf(item)] += 1;
  }

  // Críticos abiertos, sin límite de antigüedad: uno por conversación (el más reciente). Lo
  // respondido o resuelto no se muestra.
  const criticalInbound = input.criticalInteractions
    ? input.criticalInteractions.filter((item) => brandIds.has(item.brandId)
      && item.direction === "inbound"
      && item.source !== "planilla"
      && !isImportedHistory(item))
    : inbound;
  const detections = new Map<string, { item: Interaction; trigger: string }>();
  for (const item of criticalInbound) {
    const trigger = criticalReasonOf(item);
    if (!trigger) continue;
    const key = `${item.accountId}:${conversationKey(item)}`;
    const current = detections.get(key);
    if (!current || Date.parse(item.createdAt) > Date.parse(current.item.createdAt)) detections.set(key, { item, trigger });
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
    },
    answered: (() => {
      const replied = inPeriod.filter((item) => item.status === "replied");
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
