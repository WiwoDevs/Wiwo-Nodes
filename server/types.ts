import type { AccessRoleRecord, Permission } from "./permissions.js";

import type { AutomationState } from "./automation-types.js";

/** Redes que llegan por Metricool: son las únicas que una cuenta puede declarar como conectadas. */
export const METRICOOL_CHANNELS = [
  "instagram",
  "facebook",
  "x",
  "tiktok",
  "youtube",
  "linkedin",
  "google_business",
] as const;
export type MetricoolChannel = (typeof METRICOOL_CHANNELS)[number];
/**
 * Todos los canales de una interacción. `whatsapp` no pasa por Metricool: lo trae el worker de
 * WhatsApp (server/whatsapp-worker.ts) detrás de su propio adaptador.
 */
export const CHANNELS = [...METRICOOL_CHANNELS, "whatsapp"] as const;
export type Channel = (typeof CHANNELS)[number];

export const METRICOOL_INSTAGRAM_PROVIDERS = ["INSTAGRAMBUSINESS", "INSTAGRAM"] as const;
export type MetricoolInstagramProvider = (typeof METRICOOL_INSTAGRAM_PROVIDERS)[number];

export const METRICOOL_INBOX_PROVIDERS = [
  "INSTAGRAMBUSINESS",
  "INSTAGRAM",
  "TWITTER",
  "FACEBOOK",
  "GMB",
  "TIKTOKBUSINESS",
  "YOUTUBE",
  "LINKEDIN",
] as const;
export type MetricoolInboxProvider = (typeof METRICOOL_INBOX_PROVIDERS)[number];

export const INTERACTION_TYPES = ["dm", "comment", "review"] as const;
export type InteractionType = (typeof INTERACTION_TYPES)[number];

export const INTERACTION_CONTENT_KINDS = [
  "text",
  "story_reply",
  "story_mention",
  "reaction",
  "attachment",
  "unsupported",
  "deleted",
  "unavailable",
] as const;
export type InteractionContentKind = (typeof INTERACTION_CONTENT_KINDS)[number];

export interface InteractionContentContext {
  kind: InteractionContentKind;
  mediaUrls?: string[];
  permalink?: string;
  storyId?: string;
}

export const INTERACTION_STATUSES = [
  "new",
  "pending",
  "drafted",
  "replied",
  "escalated",
  "resolved",
] as const;
export type InteractionStatus = (typeof INTERACTION_STATUSES)[number];

export const SENTIMENTS = ["positive", "neutral", "negative"] as const;
export type Sentiment = (typeof SENTIMENTS)[number];

export const SAC_AUTOMATION_ROUTES = [
  "auto_reply",
  "draft",
  "human_review",
  "quarantine",
  "ignore",
] as const;
export type SacAutomationRoute = (typeof SAC_AUTOMATION_ROUTES)[number];

export type SacKnowledgeStatus =
  | "approved"
  | "missing"
  | "live_source_required"
  | "not_required";

export interface SacApprovedAnswer {
  id: string;
  intent: string;
  answer: string;
  sourceLabel: string;
  verifiedAt: string;
  expiresAt?: string;
  channels?: Channel[];
  interactionTypes?: InteractionType[];
}

export interface BrandSacPolicy {
  enabled: boolean;
  locale: string;
  tone: string;
  timeZone: string;
  businessHours?: Partial<Record<
    "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday" | "sunday",
    { start: string; end: string } | null
  >>;
  approvedAnswers: SacApprovedAnswer[];
}

export interface SacAutomationAssessment {
  protocolVersion: "sac-v1";
  evaluatedAt: string;
  intent: string;
  risk: "low" | "medium" | "high" | "critical";
  classificationConfidence: number;
  knowledge: {
    status: SacKnowledgeStatus;
    sourceIds: string[];
  };
  conversation: {
    key: string;
    messageCount: number;
    inboundCount: number;
    outboundCount: number;
    continuation: boolean;
  };
  replyWindow: {
    eligible: boolean;
    expiresAt: string;
  };
  recommendedRoute: SacAutomationRoute;
  effectiveRoute: SacAutomationRoute;
  reasonCodes: string[];
  proposal?: {
    text: string;
    templateId: string;
    sourceIds: string[];
  };
}

export const ACTOR_ROLES = ["viewer", "agent", "supervisor", "admin"] as const;
export type ActorRole = (typeof ACTOR_ROLES)[number];

/**
 * Rol asignable desde "Usuarios y roles": "admin", un rol de base ("viewer", "agent",
 * "supervisor"), el id de un rol propio, o "none" (sin acceso).
 */
export type AccessRole = string;

/**
 * Acceso de una persona administrado desde la app. `role` es la asignación hecha por un
 * admin (ausente = usa la regla del servidor); `lastSignInAt` registra el último ingreso.
 */
export interface UserAccessRecord {
  email: string;
  name: string | null;
  role?: AccessRole;
  assignedBy?: string;
  assignedAt?: string;
  lastSignInAt?: string;
  /** Ajustes personales sobre los permisos de su rol: permisos agregados y quitados. */
  permissionsAdd?: Permission[];
  permissionsRemove?: Permission[];
  permissionsUpdatedBy?: string;
  permissionsUpdatedAt?: string;
  /**
   * Clientes (brandIds) que un admin principal le ocultó a esta persona: no los ve en ninguna
   * parte (bandeja, Inicio, Clientes, Reportes). No aplica a los admins principales.
   */
  hiddenBrandIds?: string[];
  hiddenBrandsUpdatedBy?: string;
  hiddenBrandsUpdatedAt?: string;
  /**
   * Si esta persona puede usar WhatsApp (ver DM WhatsApp y enviar por WhatsApp). Ajuste
   * individual guardado en la base; ausente = activado. Solo un admin principal lo cambia.
   */
  whatsappEnabled?: boolean;
  whatsappUpdatedBy?: string;
  whatsappUpdatedAt?: string;
  /** Hasta cuándo leyó sus notificaciones (campana): lo posterior cuenta como no leído. */
  notificationsSeenAt?: string;
  /** «Mis cuentas»: ids de las cuentas que eligió atender; ausente = nunca eligió. */
  myAccountIds?: string[];
}

export interface ActorContext {
  userId: string;
  displayName: string;
  tenantId: string;
  /** Nivel de referencia. Con un rol propio es el rol de base con que se creó. */
  role: ActorRole;
  /** Rol asignado (de base o propio); si falta, es `role`. */
  roleId?: string;
  roleName?: string;
  /** Permisos efectivos resueltos con el catálogo de roles vigente. */
  permissions?: Permission[];
  brandIds: string[] | "all";
  source: "local" | "trusted_headers" | "google" | "dev" | "service";
  /** Correo verificado de la sesión (solo inicio de sesión con Google o prueba local). */
  email?: string;
  /** Ajuste individual de WhatsApp (`user_access.whatsapp_enabled`); ausente = activado. */
  whatsappEnabled?: boolean;
  /** Foto de la cuenta de Google de la sesión; solo la usa `GET /api/me/picture`. */
  pictureUrl?: string;
}

/**
 * Triaje asistido por IA. Vive aparte de `category`/`sentiment` porque responde algo que
 * esas dos no pueden: si el mensaje es siquiera un caso de atención, y si contestarlo
 * exige información interna. El reporte SAC necesita ambas distinciones para no contar
 * reacciones sociales como casos.
 */
export interface SacTriage {
  categoria: string;
  esCasoSac: boolean;
  requiereDerivacion: boolean;
  confianza: number;
  clasificadoEn: string;
  /** "manual" cuando lo marcó una persona; si no, el modelo de IA que lo clasificó. */
  modelo: string;
  /** Persona que lo marcó a mano. */
  marcadoPor?: string;
}

/**
 * Clasificación de IA en modo sombra. Se guarda aparte de `sacTriage` para que no cuente en
 * Reportes hasta que su concordancia con las marcas manuales esté medida. Lo único que actúa
 * desde ya es `sensible`, y solo para escalar a revisión humana, nunca para quitarla.
 */
export const AI_NOISE_KINDS = ["ninguno", "reaccion_social", "etiquetas_concurso", "spam_promocional", "estafa_phishing"] as const;
export type AiNoiseKind = (typeof AI_NOISE_KINDS)[number];

export interface AiTriage {
  categoria: string;
  tonalidad: Sentiment;
  esCasoSac: boolean;
  requiereDerivacion: boolean;
  sensible: boolean;
  /** Categoría de revisión obligatoria que motivó `sensible`. */
  motivoSensible?: string;
  /** Tipo de ruido según la IA; ausente en clasificaciones anteriores a `sac-triage-v3`. */
  ruido?: AiNoiseKind;
  /**
   * Si la IA, leyendo el mensaje completo, lo considera crítico (amenaza legal real, funa,
   * fraude…). Ausente en clasificaciones anteriores a `sac-triage-v4`. Ver `criticalReasonOf`.
   */
  critico?: boolean;
  /** Motivo breve de `critico` en palabras de la IA («amenaza de demanda»). */
  motivoCritico?: string;
  confianza: number;
  clasificadoEn: string;
  proveedor: string;
  modelo: string;
  promptVersion: string;
}

export interface MetricoolAccountReference {
  userId: string;
  blogId: string;
  instagramProvider?: MetricoolInstagramProvider;
}

export type MetricoolInboxSurface = "conversations" | "comments" | "reviews";

export function metricoolProviderForChannel(
  channel: Channel,
  account: MetricoolAccountReference,
): MetricoolInboxProvider {
  if (channel === "instagram") return account.instagramProvider || "INSTAGRAMBUSINESS";
  if (channel === "facebook") return "FACEBOOK";
  if (channel === "x") return "TWITTER";
  if (channel === "tiktok") return "TIKTOKBUSINESS";
  if (channel === "youtube") return "YOUTUBE";
  if (channel === "linkedin") return "LINKEDIN";
  return "GMB";
}

export function metricoolProviderForSurface(
  channel: Channel,
  surface: MetricoolInboxSurface,
  account: MetricoolAccountReference,
): MetricoolInboxProvider {
  // Metricool expone los comentarios de Instagram bajo INSTAGRAM, mientras
  // que los mensajes directos de cuentas profesionales usan INSTAGRAMBUSINESS.
  if (channel === "instagram" && surface === "comments") return "INSTAGRAM";
  return metricoolProviderForChannel(channel, account);
}

export function channelForMetricoolProvider(provider: MetricoolInboxProvider): Channel {
  if (provider === "INSTAGRAM" || provider === "INSTAGRAMBUSINESS") return "instagram";
  if (provider === "FACEBOOK") return "facebook";
  if (provider === "TWITTER") return "x";
  if (provider === "TIKTOKBUSINESS") return "tiktok";
  if (provider === "YOUTUBE") return "youtube";
  if (provider === "LINKEDIN") return "linkedin";
  return "google_business";
}

export function metricoolInboxSurfacesForChannel(channel: Channel): MetricoolInboxSurface[] {
  if (channel === "whatsapp") return [];
  if (channel === "instagram" || channel === "facebook") return ["conversations", "comments"];
  if (channel === "x") return ["conversations"];
  if (channel === "google_business") return ["reviews"];
  return ["comments"];
}

export type MetricoolConfigurationSource = "none" | "stored" | "env" | "fallback";

export interface PublicMetricoolAccountState {
  referenceStored: boolean;
  tokenConfigured: boolean;
  liveReady: boolean;
  source: MetricoolConfigurationSource;
  configurationLocked: boolean;
  instagramProvider: MetricoolInstagramProvider;
}

export interface BrandAccount {
  id: string;
  brandId: string;
  name: string;
  handle: string;
  channels: Channel[];
  active: boolean;
  /**
   * Redes de esta cuenta que el equipo usa hoy en SAC (marca "En SAC" de Clientes). Es solo una
   * etiqueta para filtrar: las demás siguen sincronizando y conservan su historial. `undefined`
   * significa que nunca se marcó (la precarga de server/sac-usage.ts solo corre en ese caso).
   */
  sacChannels?: Channel[];
  metricool?: MetricoolAccountReference;
}

export type BrandWorkbookField =
  | "createdAt"
  | "link"
  | "customerName"
  | "text"
  | "channel"
  | "type"
  | "category"
  | "sentiment"
  | "status";

export interface BrandWorkbookConfig {
  source: "google_sheets";
  spreadsheetId: string;
  spreadsheetUrl: string;
  title: string;
  recordsSheet: string;
  criteriaSheet?: string;
  dashboardSheet?: string;
  headerRow: number;
  headers: string[];
  mapping: Partial<Record<BrandWorkbookField, number>>;
  dataRows: number;
  schemaHash: string;
  connectedAt: string;
  connectedBy: string;
}

export type BrandQaWorkbookField =
  | "id"
  | "question"
  | "intent"
  | "answer"
  | "category"
  | "channel"
  | "status"
  | "verifiedAt"
  | "expiresAt"
  | "sourceLabel"
  | "approvedBy";

export interface BrandQaWorkbookConfig {
  source: "google_sheets";
  spreadsheetId: string;
  spreadsheetUrl: string;
  title: string;
  sheetName: string;
  headerRow: number;
  headers: string[];
  mapping: Partial<Record<BrandQaWorkbookField, number>>;
  dataRows: number;
  approvedRows: number;
  schemaHash: string;
  connectedAt: string;
  connectedBy: string;
}

export type BrandResourceKind = "records" | "qa" | "brand_guide" | "policy" | "asset" | "other";

export interface BrandResource {
  id: string;
  name: string;
  url: string;
  kind: BrandResourceKind;
  addedAt: string;
  addedBy: string;
}

export interface Brand {
  id: string;
  name: string;
  color: string;
  active: boolean;
  sacPolicy?: BrandSacPolicy;
  workbook?: BrandWorkbookConfig;
  qaWorkbook?: BrandQaWorkbookConfig;
  resources?: BrandResource[];
  account: BrandAccount;
}

export interface PublicBrand extends Omit<Brand, "account"> {
  account: Omit<BrandAccount, "metricool"> & {
    metricoolConfigured: boolean;
    metricool: PublicMetricoolAccountState;
  };
}

export interface InteractionAuditEntry {
  id: string;
  at: string;
  action:
    | "ingested"
    | "classified"
    | "automation_evaluated"
    | "draft_created"
    | "draft_deleted"
    | "delivery_reconciled"
    | "reply_sent"
    | "escalated"
    | "status_changed"
    | "assigned"
    | "unassigned"
    | "note_added";
  actor: "system" | "workflow" | "agent";
  detail: string;
  metadata?: Record<string, string | number | boolean>;
}

export type ReplyDeliveryStatus =
  | "pending"
  | "sending"
  | "sent"
  | "failed"
  | "uncertain"
  | "cancelled"
  | "demo_simulated";

export interface ReplyDeliveryActor {
  userId: string;
  displayName: string;
}

export interface ReplyDelivery {
  id: string;
  interactionId: string;
  brandId: string;
  accountId: string;
  bodyText: string;
  approvedByHuman: boolean;
  requestedBy: ReplyDeliveryActor;
  idempotencyKey: string;
  requestId: string;
  status: ReplyDeliveryStatus;
  version: number;
  attemptCount: number;
  createdAt: string;
  updatedAt: string;
  lastAttemptAt?: string;
  nextAttemptAt?: string;
  leaseExpiresAt?: string;
  sentAt?: string;
  providerResponseRef?: string;
  errorCode?: string;
  reconciledAt?: string;
  reconciledBy?: ReplyDeliveryActor;
  reconciliationNote?: string;
}

export interface ReplyDeliveryFilters {
  interactionId?: string;
  accountId?: string;
  brandIds?: string[];
  status?: ReplyDeliveryStatus;
  automaticOnly?: boolean;
  limit?: number;
  oldestFirst?: boolean;
}

export interface PrepareReplyDeliveryInput {
  id: string;
  interactionId: string;
  brandId: string;
  accountId: string;
  bodyText: string;
  approvedByHuman: boolean;
  requestedBy: ReplyDeliveryActor;
  idempotencyKey: string;
  requestId: string;
  createdAt: string;
}

export interface SettleReplyDeliveryInput {
  status: "sent" | "failed" | "uncertain" | "demo_simulated";
  providerResponseRef?: string;
  errorCode?: string;
  at: string;
}

export interface DeferReplyDeliveryInput {
  errorCode: string;
  nextAttemptAt: string;
  at: string;
}

export interface ReconcileReplyDeliveryInput {
  outcome: "sent" | "failed" | "cancelled";
  expectedVersion: number;
  actor: ReplyDeliveryActor;
  note: string;
  at: string;
}

export interface InteractionAssignee {
  userId: string;
  displayName: string;
}

export interface InteractionInternalNote {
  id: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: string;
}

export interface InteractionStatusReason {
  code: string;
  label: string;
  note?: string;
  changedAt: string;
  changedBy: {
    userId: string;
    displayName: string;
  };
}

export interface Interaction {
  id: string;
  externalId: string;
  brandId: string;
  accountId: string;
  channel: Channel;
  type: InteractionType;
  direction: "inbound" | "outbound";
  customerName: string;
  customerHandle: string;
  text: string;
  category: string;
  sentiment: Sentiment;
  confidence: number;
  status: InteractionStatus;
  /**
   * `planilla`: cargado desde la bitácora manual del equipo, no desde el inbox de Metricool.
   * `whatsapp`: recibido por un número de WhatsApp vinculado (worker de WhatsApp).
   */
  source: "demo" | "metricool" | "planilla" | "whatsapp";
  version: number;
  createdAt: string;
  updatedAt: string;
  assignedTo?: InteractionAssignee;
  internalNotes: InteractionInternalNote[];
  statusReason?: InteractionStatusReason;
  automation?: SacAutomationAssessment;
  responseText?: string;
  respondedAt?: string;
  /**
   * Referencia del proveedor. Para WhatsApp, `conversationId`, `recipient` y `actorId` llevan la
   * clave del chat (así la bandeja agrupa por persona igual que con Metricool) y `whatsapp` dice
   * por qué número entró o salió.
   */
  metricoolRef?: {
    provider?: MetricoolInboxProvider;
    whatsapp?: WhatsAppMessageRef;
    conversationId?: string;
    recipient?: string;
    objectId?: string;
    commentId?: string;
    postId?: string;
    actorId?: string;
    threadId?: string;
    parentCommentId?: string;
    /** Foto de perfil de la persona (`imageProfileUrl` del participante en Metricool). */
    customerPictureUrl?: string;
    /** Asistente IA de la marca sobre este mensaje del cliente (respuesta enviada o traspaso a una persona). */
    aiAgent?: InteractionAiAgentState;
    /**
     * Aviso fijo de fuera de horario que envió el asistente (o habría enviado en modo práctica). Va
     * aparte de `aiAgent` para que la IA igual pueda atender el mensaje cuando vuelva el horario.
     */
    afterHours?: { at: string; sent?: boolean; practiceText?: string };
    /** Transcripción de la nota de voz del cliente (Whisper, server/transcription.ts). */
    voiceTranscript?: import("./voice-transcript.js").VoiceTranscript;
    /** Cuándo se avisó por correo que este mensaje es un caso crítico (server/critical-alerts.ts). */
    criticalEmailedAt?: string;
    /**
     * Nivel que una persona del equipo le puso a mano al mensaje (pedido del usuario, diciembre
     * 2026: «los agentes podrían calificar si son críticos o no, cambiar el nivel»). Gana sobre las
     * palabras gatillo y la IA (`criticalReasonOf`, `manualLevelOf`); sin él decide la regla.
     */
    levelOverride?: InteractionLevelOverride;
    /**
     * Etiquetas libres que el equipo le puso al mensaje del cliente para Reportes y el Excel
     * (pedido del usuario, diciembre 2026; `server/case-tags.ts`). Normalizadas en minúsculas.
     */
    tags?: InteractionTags;
    contentContext?: InteractionContentContext;
    post?: {
      id: string;
      url?: string;
      text?: string;
      mediaUrl?: string;
      publishedAt?: string;
    };
  };
  audit: InteractionAuditEntry[];
  /** Triaje IA; ausente mientras la interacción no se haya clasificado. */
  sacTriage?: SacTriage;
  /** Clasificación de IA en sombra (no cuenta en Reportes; ver `AiTriage`). */
  aiTriage?: AiTriage;
}

/** Mensaje de WhatsApp: número (línea) por el que entró y su id en WhatsApp. */
export interface WhatsAppMessageRef {
  /**
   * De dónde viene: sin valor, un número vinculado en wiwo.sac (Baileys); `wiwo_talk`, una
   * conexión de WiWO Talk (HighLevel), y entonces `lineId` es el id de la conexión y `chatId` el
   * id del contacto en HighLevel.
   */
  provider?: "wiwo_talk";
  lineId: string;
  /** Chat al que se responde (JID de la persona, o el contacto de HighLevel en WiWO Talk). */
  chatId: string;
  messageId: string;
  /** WiWO Talk: conversación de HighLevel (para marcarla leída y conciliar). */
  talkConversationId?: string;
  /**
   * Mensaje antiguo importado del teléfono (historial al vincular o "Cargar anteriores"). Se ve
   * en la conversación, pero no es un caso: no cuenta en Reportes, Clientes ni METRIQ.
   */
  history?: true;
  /** Foto, video, audio, sticker o documento (copia de la API, `/api/media/whatsapp/:key`). */
  media?: import("./whatsapp/media.js").WhatsAppMediaRef;
  /** Texto del mensaje al que responde (cita). */
  quotedText?: string;
  /** Mensajes salientes: hasta dónde llegó (WhatsApp lo informa con los tics). */
  status?: WhatsAppDeliveryState;
  /** Reacciones con emoji (del cliente o de la cuenta). */
  reactions?: Array<{ emoji: string; fromMe: boolean; at: string }>;
  /** El cliente editó el mensaje (el texto ya es el editado). */
  editedAt?: string;
  /** El cliente lo borró para todos. */
  deletedAt?: string;
  /** Persona del equipo que lo envió desde wiwo.sac. */
  sentBy?: string;
  /** Alguien del equipo abrió el chat (y WhatsApp lo marcó como leído). */
  readAt?: string;
}

/** Estado de entrega de un mensaje saliente de WhatsApp: solo avanza. */
export const WHATSAPP_DELIVERY_STATES = ["sent", "delivered", "read", "played"] as const;
export type WhatsAppDeliveryState = (typeof WHATSAPP_DELIVERY_STATES)[number];

/** Historial antiguo de WhatsApp importado: contexto de la conversación, nunca un caso. */
/**
 * Comentario eliminado de wiwo.sac por una persona (`deleted_local`): sigue guardado (para que la
 * sincronización no lo vuelva a traer), pero no cuenta en cifras, Reportes ni METRIQ.
 */
export type InteractionLevel = "critical" | "high" | "normal";
export interface InteractionLevelOverride {
  level: InteractionLevel;
  at: string;
  byId: string;
  by: string;
}

export interface InteractionTags {
  values: string[];
  at: string;
  byId: string;
  by: string;
}

/** Nivel puesto a mano, solo mientras el mensaje es del cliente. */
export function manualLevelOf(interaction: Partial<Pick<Interaction, "direction" | "metricoolRef">>): InteractionLevel | undefined {
  return interaction.direction === "inbound" ? interaction.metricoolRef?.levelOverride?.level : undefined;
}

export function isLocallyDeleted(interaction: Partial<Pick<Interaction, "status" | "statusReason">>): boolean {
  return interaction.status === "resolved" && interaction.statusReason?.code === "deleted_local";
}

export function isImportedHistory(interaction: Pick<Interaction, "metricoolRef">): boolean {
  return interaction.metricoolRef?.whatsapp?.history === true;
}

export const WHATSAPP_LINE_STATUSES = [
  "pending_link",
  "connecting",
  "connected",
  "disconnected",
  "logged_out",
  "unlinked",
  "error",
] as const;
export type WhatsAppLineStatus = (typeof WHATSAPP_LINE_STATUSES)[number];

/**
 * Número de WhatsApp asociado a una marca. Se guarda solo la configuración y el último estado
 * conocido: la sesión (credenciales de WhatsApp Web) vive en el worker, fuera del repo, y el QR
 * o código de vinculación solo en la memoria de la API.
 */
/**
 * Conexión con una subcuenta de WiWO Talk (HighLevel con marca blanca) para atender su WhatsApp
 * desde wiwo.sac. Cada marca puede tener la suya: las claves viven cifradas en la base, nunca en
 * variables de entorno ni en el navegador.
 */
export interface WiwoTalkConnection {
  id: string;
  brandId: string;
  label: string;
  /** Location ID de la subcuenta en HighLevel. */
  locationId: string;
  /** Nombre de la subcuenta, leído de HighLevel al conectar. */
  locationName?: string;
  /** Token de integración privada y secreto del webhook, cifrados (CredentialVault). */
  encryptedSecrets: string;
  /** Últimos 4 caracteres del token, para reconocerlo sin mostrarlo. */
  tokenHint: string;
  status: WiwoTalkConnectionStatus;
  /** Código del último error (sin datos de clientes). */
  lastError?: string;
  lastErrorAt?: string;
  lastSyncAt?: string;
  lastWebhookAt?: string;
  /** Fecha del mensaje más nuevo ya conciliado: la conciliación lee solo lo posterior. */
  syncCursor?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Token de integración privada de la agencia de WiWO Talk: solo lista sus subcuentas (Location ID y
 * nombre) para conectarlas una a una. Cifrado en la base; no da acceso a conversaciones.
 */
export interface WiwoTalkAgency {
  companyId: string;
  /** Token cifrado (CredentialVault). */
  encryptedToken: string;
  tokenHint: string;
  updatedBy: string;
  updatedAt: string;
}

/**
 * Conexión con wiwo.me (Live): la llave que un admin pega en Configuración. Cifrada en la base; el
 * navegador solo ve su final.
 */
export interface WiwoMeConnection {
  /** Llave cifrada (CredentialVault). */
  encryptedKey: string;
  keyHint: string;
  connectedBy: string;
  connectedAt: string;
  lastResult: WiwoMeLastResult;
}

/** Último envío a wiwo.me: solo fechas y conteos. */
export interface WiwoMeLastResult {
  checkedAt?: string;
  /** Último día cerrado con mensajes respondidos, y cuántos fueron. */
  day?: string;
  replied?: number;
  /** Metas de empresa de wiwo.me que recibieron ese día (0 = ninguna vinculada). */
  goals?: number;
  error?: "invalid_key" | "unreachable";
}

export const WIWO_TALK_CONNECTION_STATUSES = ["active", "error", "paused"] as const;
export type WiwoTalkConnectionStatus = (typeof WIWO_TALK_CONNECTION_STATUSES)[number];

export interface WhatsAppLine {
  id: string;
  brandId: string;
  label: string;
  /** Lo que pidió un admin principal: que el número esté vinculado o desvinculado. */
  desiredState: "linked" | "unlinked";
  /** Sube con cada pedido de vincular o desvincular, para que el worker actúe una sola vez. */
  generation: number;
  /** Número para vincular con código en vez de QR (solo dígitos, con código de país). */
  pairingPhone?: string;
  /**
   * Al vincular, pedirle al teléfono su historial completo e importarlo como historial (no como
   * casos). WhatsApp solo lo entrega al vincular: cambiarlo exige volver a vincular.
   */
  importHistory?: boolean;
  status: WhatsAppLineStatus;
  /** Número vinculado, en formato internacional (+56…), informado por WhatsApp. */
  phoneNumber?: string;
  /** Nombre del perfil en WhatsApp. */
  displayName?: string;
  linkedAt?: string;
  lastConnectedAt?: string;
  lastError?: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
}

export interface ConversationMessage {
  id: string;
  direction: "inbound" | "outbound";
  text: string;
  createdAt: string;
  channel: Channel;
  type: InteractionType;
  status: InteractionStatus;
  responseText?: string;
  contentContext: InteractionContentContext;
  postContext?: {
    postId: string;
    permalink?: string;
    caption?: string;
    thumbnailUrl?: string;
    publishedAt?: string;
  };
  /** Detalle propio de WhatsApp para el chat. */
  whatsapp?: {
    status?: WhatsAppDeliveryState;
    quotedText?: string;
    reactions?: Array<{ emoji: string; fromMe: boolean }>;
    edited?: boolean;
    deleted?: boolean;
    sentBy?: string;
  };
  /** Asistente IA: respondió (con su nombre), lo pasó a una persona (motivo) o, en modo práctica, qué habría respondido. */
  aiAgent?: { repliedBy?: string; handoffReason?: string; practiceText?: string; automationName?: string };
  /** Persona del equipo que respondió a mano este mensaje del cliente desde wiwo.sac. */
  respondedBy?: string;
  /** Lo que dijo el cliente en su nota de voz (Whisper en el VPS). */
  voiceTranscript?: string;
}

export interface WorkflowNode {
  id: string;
  type:
    | "schedule"
    | "metricool"
    | "normalize"
    | "deduplicate"
    | "classify"
    | "guardrail"
    | "reply"
    | "excel"
    | "escalate";
  label: string;
  enabled: boolean;
  position: { x: number; y: number };
  config: Record<string, string | number | boolean | string[]>;
}

export type WorkflowConnectorType = "smoothstep" | "bezier" | "straight";

export interface WorkflowEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  connectorType?: WorkflowConnectorType;
}

export interface Workflow {
  id: string;
  name: string;
  version: number;
  publishedVersion: number;
  publishedAt?: string;
  publishedBy?: string;
  enabled: boolean;
  pollIntervalMinutes: number;
  autoReplyEnabled: boolean;
  autoReplyAccountIds: string[];
  minimumConfidence: number;
  requireHumanFor: string[];
  businessHoursOnly: boolean;
  updatedAt: string;
  lastRunAt?: string;
  lastRunStatus?: "success" | "partial" | "failed";
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

export interface WorkflowVersion {
  id: string;
  workflowId: string;
  version: number;
  status: "draft" | "published" | "archived";
  snapshot: Workflow;
  createdAt: string;
  createdBy: string;
  changeNote?: string;
}

export interface RunAuditStep {
  id: string;
  node: string;
  status: "success" | "skipped" | "warning" | "failed";
  detail: string;
  count?: number;
  at: string;
}

export interface WorkflowRun {
  id: string;
  kind: "simulation" | "sync";
  startedAt: string;
  finishedAt: string;
  status: "success" | "partial" | "failed";
  workflowVersion: number;
  requestedBy?: string;
  retryOf?: string;
  demoMode: boolean;
  accountIds: string[];
  totals: {
    fetched: number;
    created: number;
    duplicates: number;
    drafted: number;
    replied: number;
    escalated: number;
    errors: number;
  };
  auditTrail: RunAuditStep[];
}

export interface StoredIdempotencyRecord {
  key: string;
  scope: string;
  requestHash: string;
  statusCode: number;
  response: unknown;
  createdAt: string;
}

export type WorkflowJobStatus = "queued" | "running" | "retry" | "succeeded" | "dead";

export interface WorkflowJob {
  id: string;
  scheduleKey: string;
  kind: "sync" | "automation";
  workflowId?: string;
  triggerMode?: "manual" | "webhook" | "schedule" | "subworkflow" | "retry";
  input?: Array<Record<string, unknown>>;
  status: WorkflowJobStatus;
  accountIds: string[];
  limit: number;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string;
  createdAt: string;
  updatedAt: string;
  lockedAt?: string;
  lockedBy?: string;
  runId?: string;
  lastError?: string;
}

export interface DataStore {
  version: 1;
  createdAt: string;
  updatedAt: string;
  brands: Brand[];
  interactions: Interaction[];
  deliveries: ReplyDelivery[];
  workflow: Workflow;
  workflowVersions: WorkflowVersion[];
  runs: WorkflowRun[];
  jobs: WorkflowJob[];
  idempotency: StoredIdempotencyRecord[];
  automation: AutomationState;
  /** Solo JSON local; en PostgreSQL vive en la tabla `user_access`. */
  userAccess?: UserAccessRecord[];
  /** Solo JSON local; en PostgreSQL vive en la tabla `access_roles`. */
  accessRoles?: AccessRoleRecord[];
  /** Solo JSON local; en PostgreSQL vive en la tabla `whatsapp_lines`. */
  whatsappLines?: WhatsAppLine[];
  wiwoTalkConnections?: WiwoTalkConnection[];
  wiwoTalkAgency?: WiwoTalkAgency | null;
  /** Solo JSON local; en PostgreSQL vive en la tabla `wiwo_me_connection`. */
  wiwoMeConnection?: WiwoMeConnection | null;
  /** Solo JSON local; en PostgreSQL vive en la tabla `brand_ai_agents`. */
  aiAgents?: BrandAiAgent[];
  /** Solo JSON local; en PostgreSQL vive en la tabla `comment_dm_connections`. */
  commentDmConnections?: CommentDmConnection[];
  /** Solo JSON local; en PostgreSQL vive en la tabla `mention_profiles` (Reportes → Menciones). */
  mentionProfiles?: import("./brand-mentions.js").MentionProfile[];
  /** Solo JSON local; en PostgreSQL vive en la tabla `whatsapp_delivery_options`. */
  whatsappDeliveryOptions?: Array<{ deliveryId: string; options: import("./whatsapp/media.js").WhatsAppDeliveryOptions }>;
}

/**
 * Configuración operativa del store: marcas/cuentas y workflow SAC con sus versiones.
 * Es lo único que necesitan las rutas de Cuentas y del editor de workflow, de modo que
 * leerla o modificarla nunca toca las interacciones (decenas de miles en producción).
 */
export type CatalogStore = Pick<DataStore, "brands" | "workflow" | "workflowVersions">;

/** Conteos baratos para readiness: no requieren materializar las interacciones. */
export interface StoreRecordCounts {
  brands: number;
  interactions: number;
  deliveries: number;
}

export interface InteractionFilters {
  brandId?: string;
  brandIds?: string[];
  /** Orígenes que no se listan (la operación excluye "planilla": registros cargados a mano). */
  excludeSources?: Interaction["source"][];
  accountId?: string;
  channel?: Channel;
  type?: InteractionType;
  status?: InteractionStatus;
  sentiment?: Sentiment;
  assignment?: "assigned" | "unassigned";
  assigneeId?: string;
  search?: string;
  from?: string;
  to?: string;
}

export interface InteractionStats {
  generatedAt: string;
  /** Todas las interacciones del filtro, también lo que envió la cuenta. */
  total: number;
  /**
   * Mensajes recibidos (regla única de server/figures.ts). dms, comments, reviews, pending,
   * replied, escalated, byChannel y los tiempos de respuesta son de este conjunto.
   */
  received: number;
  dms: number;
  comments: number;
  reviews: number;
  /** Recibidos abiertos (sin responder ni resolver, también en revisión humana y fuera de plazo). */
  pending: number;
  replied: number;
  escalated: number;
  automatedResponses: number;
  automationEvaluated: number;
  automationScope: number;
  autoReplyCandidates: number;
  humanReviewRequired: number;
  knowledgeBlocked: number;
  responseRate: number;
  averageResponseMinutes: number | null;
  /** Mediana en minutos. Representa mejor la operación que el promedio, que arrastra la cola larga. */
  medianResponseMinutes: number | null;
  /** Casos respondidos que sustentan las cifras de tiempo. */
  responseSampleSize: number;
  byChannel: Record<Channel, number>;
  byStatus: Record<InteractionStatus, number>;
  byBrand: Array<{
    brandId: string;
    brandName: string;
    total: number;
    /** Mensajes recibidos de la marca; dms, comments, reviews, pending y replied son de este conjunto. */
    received: number;
    dms: number;
    comments: number;
    reviews: number;
    pending: number;
    replied: number;
    /** Tiempo de respuesta propio de la marca; null cuando aún no tiene casos respondidos. */
    medianResponseMinutes: number | null;
    averageResponseMinutes: number | null;
    responseSampleSize: number;
    /** Mediana contando solo el horario de atención de la marca; null si no tiene horario. */
    businessMedianResponseMinutes: number | null;
  }>;
}

/**
 * Asistente IA por marca (pedido del usuario, noviembre 2026): su personalidad, sus mensajes por
 * defecto y si responde solo los mensajes directos. Lo ajustan supervisores y admins. Responde
 * hasta que el caso necesita a una persona (lo pide el cliente, es delicado o no sabe), y entonces
 * se lo pasa al equipo. Ver `server/ai-agent.ts`.
 */
export interface BrandAiAgentPersona {
  /** Cómo se presenta (p. ej. «Sofi de Converse»); vacío = habla como la marca. */
  name: string;
  /** Tono en palabras (p. ej. «cercano, juvenil, con humor»). */
  tone: string;
  formality: "tu" | "usted";
  emojis: boolean;
  /** Saludo para la primera respuesta de una conversación. */
  greeting: string;
  /** Despedida o firma, opcional. */
  signOff: string;
  /** Lo que la IA puede contar además del QA aprobado (horarios, envíos, tallas…). */
  knowledge: string;
  /** Palabras o temas que nunca usa. */
  neverSay: string[];
  /** Sitio web de la marca (para «Leer el sitio con IA»). */
  website?: string;
}

export interface BrandAiAgentDefaultMessage {
  id: string;
  /** Para qué sirve (p. ej. «Fuera de horario», «Seguimiento de pedido»). */
  label: string;
  text: string;
}

export interface BrandAiAgent {
  brandId: string;
  /**
   * Resumen del sitio de la marca que el servidor vuelve a leer cada día a las 23:59 (Chile), aparte
   * de «Lo que puede contar» (`server/site-knowledge-refresh.ts`). Solo lo escribe el servidor.
   */
  siteKnowledge?: { text: string; readAt: string; pagesRead: number; pagesTotal: number; error?: string; failedAt?: string };
  /** Responde solo. Apagado, la personalidad igual mejora las sugerencias. */
  enabled: boolean;
  /** Desde cuándo responde solo: nunca contesta mensajes anteriores. */
  enabledAt?: string;
  /** Redes de mensajes directos donde responde (por ahora Instagram y Facebook). */
  channels: Channel[];
  persona: BrandAiAgentPersona;
  handoff: {
    /** Frases que piden a una persona (además de las de siempre: «persona real», «humano», «ejecutivo»…). */
    keywords: string[];
    /** Lo que dice al pasar la conversación al equipo; vacío = no dice nada. */
    message: string;
    /** Respuestas de la IA por conversación en 24 h antes de pasarla al equipo. */
    maxAiReplies: number;
  };
  defaultMessages: BrandAiAgentDefaultMessage[];
  /** Cuándo responde según el tema (pedido del usuario, diciembre 2026). Sin definir: AGENT_TIMING_DEFAULTS. */
  timing?: BrandAiAgentTiming;
  /** Casos delicados: antes de pasarlos al equipo, pide al cliente los datos para revisarlos. */
  dataRequest?: BrandAiAgentDataRequest;
  /** Horario de atención de la marca (server/business-hours.ts). Sin definir: sin horario. */
  hours?: BrandBusinessHours;
  /** Respuesta privada (DM) a comentarios de posts elegidos, por WiWO Talk. */
  commentDm?: CommentDmConfig;
  /** Automatizaciones por palabras clave (Operación SAC → Automatizaciones; server/automations.ts). */
  automations?: BrandAutomation[];
  updatedBy?: string;
  updatedAt?: string;
}

/**
 * Automatización por palabras clave (pedido del usuario, diciembre 2026, inspirada en Vistasocial):
 * cuando un mensaje directo o un comentario dice alguna palabra clave, responde sola con IA (siguiendo
 * una instrucción) o con un texto fijo. Usa la personalidad y el conocimiento del Asistente IA de la
 * marca; lo delicado y quien pide una persona nunca se responden por automatización.
 */
export interface BrandAutomation {
  id: string;
  name: string;
  active: boolean;
  /** Desde cuándo está activa: nunca responde mensajes anteriores. */
  activeSince?: string;
  /** Mensajes directos, o comentarios respondidos por privado (WiWO Talk). */
  surface: "dm" | "comment";
  channels: Channel[];
  /** Responde si el mensaje dice alguna; vacío = cualquier mensaje. */
  keywords: string[];
  action: "ai" | "text";
  /** Para «ai»: qué debe hacer la IA (rol, propósito, datos que pide…). */
  instruction: string;
  /** Para «text»: el texto fijo ({nombre} = nombre del cliente). */
  text: string;
  createdAt: string;
  createdBy?: string;
  updatedAt?: string;
  updatedBy?: string;
}

/**
 * Cuánto espera la IA antes de responder. Lo urgente (reclamos, temas delicados, críticos o quien
 * pide una persona) se atiende casi al instante; lo demás (producto, precio, stock, saludos…) espera
 * un tiempo al azar entre el mínimo y el máximo, para dar espacio al equipo y sonar natural.
 */
export interface BrandAiAgentTiming {
  generalMinMinutes: number;
  generalMaxMinutes: number;
  /**
   * Casos que una persona tomó pero no respondió: pasados estos minutos, la IA responde las consultas
   * generales (nunca lo delicado). 0 = la IA nunca toca casos asignados.
   */
  assignedFallbackMinutes: number;
}

/** Un tramo de atención de un día, en hora de Chile («09:00» a «18:00»; «24:00» = medianoche). */
export interface BusinessHoursRange {
  open: string;
  close: string;
}

/**
 * Horario de atención por marca (pedido del usuario, diciembre 2026): un tramo por día, de lunes
 * (índice 0) a domingo (6), en hora de Chile, sin feriados. Ver `server/business-hours.ts`.
 */
export interface BrandBusinessHours {
  enabled: boolean;
  /** Siete días, lunes primero; null = ese día no se atiende. */
  days: Array<BusinessHoursRange | null>;
  /** Aviso fijo fuera de horario; vacío = se arma con el horario y el trato de la marca. */
  afterHoursMessage: string;
  /** Fuera de horario la IA responde como siempre (sin aviso); apagado, solo envía el aviso. */
  aiAnswersAfterHours: boolean;
}

export const AGENT_DATA_FIELDS = ["nombre", "correo", "telefono", "rut", "pedido"] as const;
export type AgentDataField = (typeof AGENT_DATA_FIELDS)[number];

export interface BrandAiAgentDataRequest {
  enabled: boolean;
  /** Datos que pide (en este orden). */
  fields: AgentDataField[];
  /** Mensaje propio; vacío = se arma con los datos elegidos y el trato de la marca. */
  message: string;
}

/** Un post elegido para responder sus comentarios por mensaje privado. */
export interface CommentDmPost {
  /** Id del post en Metricool (`metricoolRef.postId`). */
  postId: string;
  /** Texto corto para reconocerlo (inicio del texto del post). */
  label: string;
  postUrl?: string;
  /** Qué ofrece o cómo responder (p. ej. «20% en Speciali hasta el domingo»). */
  instructions: string;
  /** Enlaces que la IA puede enviar (producto, campaña). Solo https. */
  links: string[];
  /** Solo comentarios que digan alguna de estas palabras; vacío = todos. */
  keywords: string[];
  /** Vigencia (ISO). Fuera de ella no responde. */
  startsAt?: string;
  endsAt?: string;
  active: boolean;
}

export interface CommentDmConfig {
  enabled: boolean;
  /** Desde cuándo responde: nunca comentarios anteriores. */
  enabledAt?: string;
  /**
   * Todas las publicaciones (como Vistasocial): responde en cualquier post con lo que la marca
   * puede contar y el texto del post. Los posts de `posts` siguen usando su oferta propia y los
   * pausados no se responden. Por defecto solo los posts elegidos.
   */
  allPosts?: boolean;
  /** En «todas las publicaciones»: solo comentarios que digan alguna; vacío = todos. */
  allKeywords?: string[];
  posts: CommentDmPost[];
}

/**
 * Conexión de una marca con su subcuenta de WiWO Talk para la respuesta privada a comentarios.
 * Separada de las conexiones de WhatsApp: no trae chats, solo recibe el aviso del workflow
 * «comentario → DM» y escribe la respuesta en un campo del contacto. Token y secreto van cifrados.
 */
export interface CommentDmConnection {
  brandId: string;
  locationId: string;
  locationName?: string;
  /** Token de integración privada y secreto del webhook (CredentialVault). */
  encryptedSecrets: string;
  tokenHint: string;
  /** Campo del contacto donde wiwo.sac deja la respuesta («respuesta_ia»). */
  fieldId?: string;
  fieldKey?: string;
  status: "active" | "error";
  lastError?: string;
  lastErrorAt?: string;
  lastWebhookAt?: string;
  /** Qué pasó con el último aviso: enviado, en práctica u omitido (con el motivo). */
  lastResult?: { at: string; outcome: "sent" | "practice" | "skipped"; reason?: string };
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** Lo que hizo el asistente con un mensaje del cliente (en `metricoolRef.aiAgent`). */
export interface InteractionAiAgentState {
  repliedAt?: string;
  /** Nombre con que respondió (la persona o la marca). */
  personaName?: string;
  handoffAt?: string;
  /** Motivo en palabras para el equipo (p. ej. «Pidió hablar con una persona»). */
  handoffReason?: string;
  /** Modo práctica: el servidor no permite envíos automáticos y la IA solo dejó su respuesta. */
  practiceText?: string;
  /** Pidió al cliente sus datos (caso delicado) antes de pasarlo al equipo. */
  askedData?: boolean;
  /**
   * Plazo de contacto que la IA le prometió al cliente («te contactaremos en 30 minutos»). Si vence
   * con el caso abierto, se avisa al responsable y a los supervisores (promised-contact-alerts.ts).
   */
  promise?: {
    at: string;
    dueAt: string;
    label: string;
    /** Cuándo se enviaron los correos del vencimiento (una sola vez). */
    emailedAt?: string;
  };
  /** La respondió una automatización (Operación SAC → Automatizaciones). */
  automationId?: string;
  automationName?: string;
  /** Respuesta privada (DM) a este comentario por WiWO Talk. */
  commentDm?: {
    at: string;
    /** La respuesta privada salió por una automatización. */
    automationId?: string;
    automationName?: string;
    /** Lo que se dejó para enviar (o lo que habría enviado en modo práctica). */
    text?: string;
    practice?: boolean;
    /** Por qué no respondió (fuera de vigencia, sin palabra clave, delicado…). */
    skippedReason?: string;
    /** El motivo no se muestra en el comentario (apagado, post no elegido, comentario anterior). */
    quiet?: boolean;
  };
}
