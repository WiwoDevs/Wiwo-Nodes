import { voiceTranscriptOf } from "./voice-transcript.js";
import { createHash } from "node:crypto";
import { conversationKey } from "./sac-automation.js";
import { contactAvatarKey, isCacheableThumbnailUrl, postThumbnailKey, registeredPostThumbnail, registerPostThumbnail } from "./post-thumbnails.js";
import { PROMISE_OPEN_STATUSES } from "./promised-contact.js";
import { arrivedAfterHours } from "./business-hours.js";
import { detectNoise, type NoiseSignal } from "./noise-detection.js";
import { isLowValueDm, mentionAttachments } from "./low-value.js";
import { criticalReasonOf, themeOf, type SmartTheme } from "./smart-display.js";
import {
  isMetricoolContentUnavailable,
  metricoolContentContextForDisplay,
  metricoolContentForDisplay,
} from "./metricool-content.js";
import type {
  Channel,
  Interaction,
  InteractionContentContext,
  InteractionStatus,
  InteractionType,
} from "./types.js";
import { manualLevelOf } from "./types.js";
import { tagsOf } from "./case-tags.js";

const OPEN_STATUSES = new Set<InteractionStatus>(["new", "pending", "drafted", "escalated"]);
const GENERIC_HANDLES = new Set([
  "usuario",
  "user",
  "unknown",
  "desconocido",
  "cliente",
  "socialuser",
]);

export interface PublicPostContext {
  postId: string;
  permalink?: string;
  caption?: string;
  thumbnailUrl?: string;
  publishedAt?: string;
}

export type PublicInboxInteraction = Omit<Interaction, "metricoolRef" | "audit" | "internalNotes"> & {
  contentContext: InteractionContentContext;
  postContext?: PublicPostContext;
  /** Foto de perfil de la persona, si wiwo.sac tiene copia (la registra la lista de contactos). */
  customerAvatarUrl?: string;
  /** Posible spam o ruido (reglas o IA en sombra); solo señala, nunca descarta. */
  noise?: NoiseSignal;
  /** Tema del mensaje del cliente, el mismo del Smart Display (social, reclamo, sensible…). */
  theme?: SmartTheme;
  /** Caso crítico abierto (funa, polémica, amenaza, fraude, legal o salud). */
  critical?: boolean;
  /** Palabra gatillo que lo hizo crítico (server/critical-triggers.ts). */
  criticalReason?: string;
  /** Mención en historia, reacción o DM sin contenido: no es trabajo (server/low-value.ts). */
  lowValue?: boolean;
  /** Nombre de la persona del equipo que envió la última respuesta manual desde wiwo.sac. */
  respondedBy?: string;
  /** Lo que dijo el cliente en su nota de voz (Whisper en el VPS). */
  voiceTranscript?: string;
  /** Comentario respondido por privado (DM) por la IA vía WiWO Talk, o lo que habría enviado en práctica. */
  commentDm?: { at: string; text?: string; practice?: boolean; skippedReason?: string };
  /** Etiquetas libres que el equipo le puso al mensaje del cliente (para Reportes). */
  tags?: string[];
  /** Plazo de contacto que prometió la IA, mientras el caso espera a una persona. */
  aiPromise?: { at: string; dueAt: string; label: string };
  /**
   * Caso abierto que llegó fuera del horario de atención de la marca (server/business-hours.ts), con
   * el aviso fijo que envió el asistente (o habría enviado en modo práctica).
   */
  afterHours?: { noticeAt?: string; practiceText?: string };
};

/** Quién envió a mano la última respuesta de este caso (auditoría `reply_sent`). */
export function respondedByOf(interaction: Pick<Interaction, "audit">): string | undefined {
  for (let index = interaction.audit.length - 1; index >= 0; index -= 1) {
    const entry = interaction.audit[index];
    if (entry.action !== "reply_sent") continue;
    const name = entry.metadata?.respondedBy;
    return typeof name === "string" && name.trim() ? name.trim() : undefined;
  }
  return undefined;
}

export interface InboxContactLatest {
  id: string;
  direction: Interaction["direction"];
  text: string;
  createdAt: string;
  status: InteractionStatus;
  type: InteractionType;
  contentContext: InteractionContentContext;
  postContext?: PublicPostContext;
  /** El último mensaje es una mención, reacción o adjunto de una mención: la vista previa usa el caso. */
  lowValue?: boolean;
  /** Lo que dijo el cliente si su último mensaje es una nota de voz transcrita. */
  voiceTranscript?: string;
}

export interface InboxContactSummary {
  contactKey: string;
  brandId: string;
  accountId: string;
  channel: Channel;
  customerName: string;
  customerHandle: string;
  /** Foto de perfil de la persona, servida desde la copia de wiwo.sac (/api/media/image/:key). */
  customerAvatarUrl?: string;
  replyTarget?: PublicInboxInteraction;
  /** Sin caso pendiente y con la cuenta como último en escribir: el último mensaje del cliente. */
  latestInboundId?: string;
  latest: InboxContactLatest;
  /** Último mensaje del cliente: desde ahí corre el plazo de respuesta de Meta. */
  latestInboundAt?: string;
  messageCount: number;
  pendingCount: number;
  dmCount: number;
  commentCount: number;
  reviewCount: number;
  threadCount: number;
  assignmentConflict: boolean;
  /** Mensajes abiertos de esta persona señalados como posible spam o ruido. */
  noiseCount: number;
  /** Solo mandó menciones, reacciones o DMs sin contenido: la Bandeja SAC no muestra la fila. */
  onlyLowValue?: boolean;
  /** WhatsApp: mensajes del cliente que nadie del equipo ha abierto desde la última respuesta. */
  unreadCount?: number;
  /**
   * Su mensaje crítico abierto más reciente (palabra gatillo), aunque no sea el caso a responder ni
   * esté en plazo. Es la regla única de críticos: Bandeja (pestaña Críticos), alerta de la barra y
   * Smart Display cuentan personas con este campo (pedido del usuario, diciembre 2026: los números
   * no coincidían). El posible spam detectado por reglas no cuenta.
   */
  critical?: { id: string; reason: string; at: string; type: InteractionType };
  /**
   * Persona con DMs y comentarios cuya fila se rige por un comentario (o una reseña): su
   * conversación por DM, para que aparezca en Mensajes directos (antes desaparecía de ahí porque la
   * fila tomaba el tipo del comentario pendiente; reporte del usuario, diciembre 2026).
   */
  dm?: InboxContactSurface;
  /**
   * Lo simétrico: persona cuya fila se rige por un DM pero que también comentó. El selector de
   * Comentarios cuenta con esto a quien tiene comentarios por responder (revisión de diciembre 2026:
   * contaba solo las filas cuyo caso principal era un comentario).
   */
  comment?: InboxContactSurface;
}

/** Lo mismo que una fila de persona, limitado a sus DMs. */
export interface InboxContactSurface {
  replyTarget?: PublicInboxInteraction;
  latestInboundId?: string;
  latest: InboxContactLatest;
  latestInboundAt?: string;
  messageCount: number;
  pendingCount: number;
  noiseCount: number;
}

/** No leídos de un chat de WhatsApp: lo del cliente después de lo último del equipo, sin abrir. */
export function whatsappUnreadCount(ordered: Interaction[]): number {
  let unread = 0;
  for (const interaction of ordered) {
    if (interaction.direction === "outbound") break;
    const reference = interaction.metricoolRef?.whatsapp;
    if (reference && !reference.history && !reference.readAt) unread += 1;
  }
  return unread;
}

export interface InboxPostSummary {
  postKey: string;
  brandId: string;
  accountId: string;
  channel: Channel;
  postContext: PublicPostContext;
  publishedAt?: string;
  latestCommentAt: string;
  sortAt: string;
  sortSource: "published_at" | "latest_comment_at";
  commentCount: number;
  pendingCount: number;
  teamReplyCount: number;
  participantCount: number;
  latestComment: PublicInboxInteraction;
  replyTarget?: PublicInboxInteraction;
  /** Comentarios abiertos señalados como posible spam o ruido (no son el siguiente a responder). */
  noisePendingCount: number;
  /**
   * Criticidad de los comentarios abiertos, con las mismas reglas que los mensajes: crítico por
   * palabra gatillo (server/critical-triggers.ts), alta por reclamo o tono negativo. Así la lista
   * de Comentarios marca y ordena por prioridad sin abrir cada publicación.
   */
  criticalPendingCount: number;
  /** Palabras gatillo de los críticos abiertos (funa, demanda…), sin repetir. */
  criticalReasons: string[];
  highPendingCount: number;
}

/**
 * Alta prioridad, igual que en la web (mapPriority): el tema Reclamo, que ya reúne el tono negativo,
 * la categoría reclamo y la opinión de la IA (que puede agregarlo o corregirlo).
 */
function isHighPriority(interaction: Interaction): boolean {
  const manual = manualLevelOf(interaction);
  if (manual) return manual === "high";
  return themeOf(interaction) === "reclamo";
}

function safePublicUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

function safeIsoTimestamp(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : undefined;
}

function normalizedHandle(value: string | undefined): string | undefined {
  const handle = (value ?? "").trim().normalize("NFKC").replace(/^@/, "").toLocaleLowerCase("es-CL");
  if (!handle || GENERIC_HANDLES.has(handle)) return undefined;
  return handle;
}

export function inboxPersonKey(interaction: Interaction): string {
  const prefix = `${interaction.accountId}\u0000${interaction.channel}`;
  const reference = interaction.metricoolRef;
  if (reference?.actorId) return `${prefix}\u0000actor\u0000${reference.actorId}`;
  if (interaction.type === "dm" && reference?.conversationId) {
    return `${prefix}\u0000dm-conversation\u0000${reference.conversationId}`;
  }
  if (interaction.direction === "outbound" && reference?.recipient) {
    return `${prefix}\u0000recipient\u0000${reference.recipient}`;
  }
  const handle = normalizedHandle(interaction.customerHandle);
  if (handle) return `${prefix}\u0000${interaction.type}\u0000handle\u0000${handle}`;
  return `${prefix}\u0000${interaction.type}\u0000interaction\u0000${interaction.id}`;
}

export function contactKeyFor(interaction: Interaction): string {
  return createHash("sha256").update(inboxPersonKey(interaction)).digest("base64url");
}

export function publicPostContext(interaction: Interaction): PublicPostContext | undefined {
  if (interaction.type !== "comment") return undefined;
  const post = interaction.metricoolRef?.post;
  const postId = post?.id || interaction.metricoolRef?.postId;
  if (!postId) return undefined;
  // Las imágenes de las CDNs de las redes se sirven desde la copia que guarda wiwo.sac
  // (/api/media/post-thumbnail/:key): el enlace de Meta vence a los pocos días.
  const original = safePublicUrl(post?.mediaUrl);
  let thumbnailUrl = original;
  if (isCacheableThumbnailUrl(original)) {
    const key = postThumbnailKey(interaction.accountId, postId);
    registerPostThumbnail(key, interaction.brandId, original, {
      network: interaction.channel,
      postId,
      ...(post?.publishedAt ? { publishedAt: post.publishedAt } : {}),
    });
    thumbnailUrl = `/api/media/post-thumbnail/${key}`;
  }
  return {
    postId,
    permalink: safePublicUrl(post?.url),
    caption: post?.text,
    thumbnailUrl,
    publishedAt: safeIsoTimestamp(post?.publishedAt),
  };
}

export function publicInboxInteraction(
  interaction: Interaction,
  noise?: NoiseSignal,
  mentionFiles?: ReadonlySet<string>,
): PublicInboxInteraction {
  const {
    metricoolRef: _metricoolRef,
    audit: _audit,
    internalNotes: _internalNotes,
    ...publicInteraction
  } = interaction;
  const text = metricoolContentForDisplay(interaction.text);
  const nonActionableContent = isMetricoolContentUnavailable(text);
  const automation = nonActionableContent ? undefined : interaction.automation;
  const hasHumanResponse = interaction.audit.some((entry) =>
    entry.actor === "agent" && (entry.action === "draft_created" || entry.action === "reply_sent"));
  const responseText = nonActionableContent && !hasHumanResponse
    ? undefined
    : interaction.responseText;
  const avatarKey = contactAvatarKey(interaction.accountId, contactKeyFor(interaction));
  return {
    ...publicInteraction,
    ...(registeredPostThumbnail(avatarKey) ? { customerAvatarUrl: `/api/media/image/${avatarKey}` } : {}),
    text,
    contentContext: metricoolContentContextForDisplay(text, interaction.metricoolRef?.contentContext),
    responseText,
    automation: automation ? {
      ...automation,
      conversation: {
        ...automation.conversation,
        key: createHash("sha256").update(automation.conversation.key).digest("base64url"),
      },
    } : undefined,
    postContext: publicPostContext(interaction),
    ...(noise ? { noise } : {}),
    ...(isLowValueDm(interaction, mentionFiles) ? { lowValue: true } : {}),
    ...(respondedByOf(interaction) ? { respondedBy: respondedByOf(interaction) } : {}),
    ...(interaction.direction === "inbound" && voiceTranscriptOf(interaction) ? { voiceTranscript: voiceTranscriptOf(interaction) } : {}),
    ...(interaction.direction === "inbound" ? { theme: themeOf(interaction), ...(criticalReasonOf(interaction) ? { critical: true, criticalReason: criticalReasonOf(interaction) } : {}) } : {}),
    ...(tagsOf(interaction).length ? { tags: tagsOf(interaction) } : {}),
    ...(manualLevelOf(interaction) ? { levelOverride: { level: manualLevelOf(interaction)!, by: interaction.metricoolRef!.levelOverride!.by, at: interaction.metricoolRef!.levelOverride!.at } } : {}),
    // Plazo que la IA le prometió al cliente, mientras el caso sigue esperando a una persona.
    ...(() => {
      const promise = interaction.metricoolRef?.aiAgent?.promise;
      return promise && interaction.direction === "inbound" && PROMISE_OPEN_STATUSES.has(interaction.status)
        ? { aiPromise: { at: promise.at, dueAt: promise.dueAt, label: promise.label } }
        : {};
    })(),
    // Llegó fuera del horario de atención y el caso sigue abierto.
    ...(() => {
      if (interaction.direction !== "inbound" || !PROMISE_OPEN_STATUSES.has(interaction.status)) return {};
      const notice = interaction.metricoolRef?.afterHours;
      if (!notice && !arrivedAfterHours(interaction.brandId, interaction.createdAt)) return {};
      return {
        afterHours: {
          ...(notice?.sent ? { noticeAt: notice.at } : {}),
          ...(notice?.practiceText ? { practiceText: notice.practiceText } : {}),
        },
      };
    })(),
    // Lo que salió (o saldría en práctica) y, en los posts elegidos, por qué no respondió. Los
    // motivos «silenciosos» (apagado, post no elegido, comentario anterior) no se muestran.
    ...(() => {
      const state = interaction.metricoolRef?.aiAgent?.commentDm;
      if (!state || (!state.text && (!state.skippedReason || state.quiet))) return {};
      return {
        commentDm: {
          at: state.at,
          ...(state.text ? { text: state.text } : {}),
          ...(state.practice ? { practice: true } : {}),
          ...(!state.text && state.skippedReason ? { skippedReason: state.skippedReason } : {}),
        },
      };
    })(),
  };
}

function timestamp(interaction: Interaction): number {
  const value = Date.parse(interaction.createdAt);
  return Number.isFinite(value) ? value : 0;
}

function replyPriority(interaction: Interaction): [number, number, number, string] {
  const statusWeights: Record<InteractionStatus, number> = {
    escalated: 4,
    drafted: 3,
    pending: 2,
    new: 1,
    replied: 0,
    resolved: 0,
  };
  const status = statusWeights[interaction.status];
  const risk = { critical: 4, high: 3, medium: 2, low: 1 }[interaction.automation?.risk ?? "low"];
  return [risk, status, timestamp(interaction), interaction.id];
}

function comparePriority(left: Interaction, right: Interaction): number {
  const leftRank = replyPriority(left);
  const rightRank = replyPriority(right);
  for (let index = 0; index < leftRank.length; index += 1) {
    const leftValue = leftRank[index]!;
    const rightValue = rightRank[index]!;
    if (leftValue === rightValue) continue;
    return leftValue > rightValue ? -1 : 1;
  }
  return 0;
}

export function interactionsForContact(interactions: Interaction[], selected: Interaction): Interaction[] {
  const key = inboxPersonKey(selected);
  return interactions.filter((interaction) => inboxPersonKey(interaction) === key);
}

function inboxPostIdentity(interaction: Interaction): string | undefined {
  if (interaction.type !== "comment") return undefined;
  const postId = interaction.metricoolRef?.post?.id || interaction.metricoolRef?.postId;
  if (!postId) return undefined;
  return [interaction.brandId, interaction.accountId, interaction.channel, postId].join("\u0000");
}

export function postKeyFor(interaction: Interaction): string | undefined {
  const identity = inboxPostIdentity(interaction);
  return identity
    ? createHash("sha256").update(identity).digest("base64url")
    : undefined;
}

export function interactionsForInboxPost(interactions: Interaction[], postKey: string): Interaction[] {
  return interactions
    .filter((interaction) => postKeyFor(interaction) === postKey)
    .sort((left, right) => timestamp(left) - timestamp(right) || left.id.localeCompare(right.id));
}

export function pendingCommentsForInboxPost(interactions: Interaction[], postKey: string): Interaction[] {
  return interactionsForInboxPost(interactions, postKey).filter((interaction) =>
    interaction.direction === "inbound" && OPEN_STATUSES.has(interaction.status));
}

function mergedPostContext(ordered: Interaction[]): PublicPostContext | undefined {
  const contexts = ordered.flatMap((interaction) => {
    const context = publicPostContext(interaction);
    return context ? [context] : [];
  });
  const first = contexts[0];
  if (!first) return undefined;
  const publishedAt = contexts
    .map((context) => context.publishedAt)
    .filter((value): value is string => Boolean(value))
    .sort((left, right) => Date.parse(right) - Date.parse(left))[0];
  return {
    postId: first.postId,
    permalink: contexts.find((context) => context.permalink)?.permalink,
    caption: contexts.find((context) => context.caption)?.caption,
    thumbnailUrl: contexts.find((context) => context.thumbnailUrl)?.thumbnailUrl,
    publishedAt,
  };
}

export function groupInboxPosts(
  interactions: Interaction[],
  noise: Map<string, NoiseSignal> = detectNoise(interactions),
): InboxPostSummary[] {
  const groups = new Map<string, Interaction[]>();
  for (const interaction of interactions) {
    const identity = inboxPostIdentity(interaction);
    if (!identity) continue;
    const group = groups.get(identity) ?? [];
    group.push(interaction);
    groups.set(identity, group);
  }

  return [...groups.values()].flatMap((group) => {
    const ordered = [...group].sort((left, right) =>
      timestamp(right) - timestamp(left) || right.id.localeCompare(left.id));
    const inbound = ordered.filter((interaction) => interaction.direction === "inbound");
    if (!inbound.length) return [];
    const pending = inbound.filter((interaction) => OPEN_STATUSES.has(interaction.status));
    // El siguiente a responder es un comentario real: el spam queda al final de la fila.
    const realPending = pending.filter((interaction) => !noise.has(interaction.id));
    const latestComment = inbound[0]!;
    const postContext = mergedPostContext(ordered);
    const postKey = postKeyFor(latestComment);
    if (!postContext || !postKey) return [];
    const publishedAt = postContext.publishedAt;
    const latestCommentAt = latestComment.createdAt;
    return [{
      postKey,
      brandId: latestComment.brandId,
      accountId: latestComment.accountId,
      channel: latestComment.channel,
      postContext,
      publishedAt,
      latestCommentAt,
      sortAt: publishedAt ?? latestCommentAt,
      sortSource: publishedAt ? "published_at" as const : "latest_comment_at" as const,
      commentCount: inbound.length,
      pendingCount: pending.length,
      teamReplyCount: ordered.length - inbound.length,
      participantCount: new Set(inbound.map(inboxPersonKey)).size,
      latestComment: publicInboxInteraction(latestComment, noise.get(latestComment.id)),
      replyTarget: pending.length
        ? (() => {
            const target = [...(realPending.length ? realPending : pending)].sort(comparePriority)[0]!;
            return publicInboxInteraction(target, noise.get(target.id));
          })()
        : undefined,
      noisePendingCount: pending.length - realPending.length,
      ...(() => {
        const reasons = pending.map((interaction) => criticalReasonOf(interaction)).filter((reason): reason is string => Boolean(reason));
        return {
          criticalPendingCount: reasons.length,
          criticalReasons: [...new Set(reasons)],
          highPendingCount: pending.filter((interaction) => !criticalReasonOf(interaction) && isHighPriority(interaction)).length,
        };
      })(),
    }];
  }).sort((left, right) =>
    Date.parse(right.sortAt) - Date.parse(left.sortAt)
    || Date.parse(right.latestCommentAt) - Date.parse(left.latestCommentAt)
    || right.postKey.localeCompare(left.postKey));
}

/**
 * Lo abierto de una persona. Las menciones en historias, reacciones y DMs sin contenido
 * (server/low-value.ts) no son trabajo: no suman a `pendingCount` y solo son el caso a responder
 * cuando no queda nada más abierto (la fila sigue mostrándolas, marcadas `lowValue`).
 */
function openWorkOf(ordered: Interaction[], noise: Map<string, NoiseSignal>, mentionFiles: ReadonlySet<string>) {
  const openInbound = ordered.filter((interaction) =>
    interaction.direction === "inbound" && OPEN_STATUSES.has(interaction.status));
  const workOpen = openInbound.filter((interaction) => !isLowValueDm(interaction, mentionFiles));
  const realOpen = workOpen.filter((interaction) => !noise.has(interaction.id));
  const replyTarget = [...(realOpen.length ? realOpen : workOpen.length ? workOpen : openInbound)].sort(comparePriority)[0];
  return { openInbound, workOpen, realOpen, replyTarget };
}

function contactSurface(
  ordered: Interaction[],
  noise: Map<string, NoiseSignal>,
  mentionFiles: ReadonlySet<string>,
): InboxContactSurface | undefined {
  const latest = ordered[0];
  if (!latest) return undefined;
  const { workOpen, realOpen, replyTarget } = openWorkOf(ordered, noise, mentionFiles);
  const display = ordered.find((interaction) => interaction.direction === "inbound") ?? latest;
  return {
    replyTarget: replyTarget ? publicInboxInteraction(replyTarget, noise.get(replyTarget.id), mentionFiles) : undefined,
    ...(!replyTarget && latest.direction === "outbound" && display.direction === "inbound"
      ? { latestInboundId: display.id }
      : {}),
    latestInboundAt: ordered.find((interaction) => interaction.direction === "inbound")?.createdAt,
    latest: contactLatest(latest, mentionFiles),
    messageCount: ordered.length,
    pendingCount: workOpen.length,
    noiseCount: workOpen.length - realOpen.length,
  };
}

function contactLatest(latest: Interaction, mentionFiles: ReadonlySet<string>): InboxContactLatest {
  return {
    id: latest.id,
    direction: latest.direction,
    text: metricoolContentForDisplay(latest.text),
    createdAt: latest.createdAt,
    status: latest.status,
    type: latest.type,
    contentContext: metricoolContentContextForDisplay(latest.text, latest.metricoolRef?.contentContext),
    postContext: publicPostContext(latest),
    ...(isLowValueDm(latest, mentionFiles) ? { lowValue: true } : {}),
    ...(latest.direction === "inbound" && voiceTranscriptOf(latest) ? { voiceTranscript: voiceTranscriptOf(latest) } : {}),
  };
}

export function groupInboxContacts(
  interactions: Interaction[],
  noise: Map<string, NoiseSignal> = detectNoise(interactions),
): InboxContactSummary[] {
  const mentionFiles = mentionAttachments(interactions);
  const groups = new Map<string, Interaction[]>();
  for (const interaction of interactions) {
    const key = inboxPersonKey(interaction);
    const group = groups.get(key) ?? [];
    group.push(interaction);
    groups.set(key, group);
  }

  return [...groups.values()].map((group) => {
    const ordered = [...group].sort((left, right) => timestamp(right) - timestamp(left) || right.id.localeCompare(left.id));
    const latest = ordered[0]!;
    const { openInbound, workOpen, realOpen, replyTarget } = openWorkOf(ordered, noise, mentionFiles);
    const display = ordered.find((interaction) => interaction.direction === "inbound") ?? latest;
    const assignmentSource = openInbound.length ? openInbound : ordered;
    const criticalItem = openInbound.find((interaction) =>
      noise.get(interaction.id)?.origen !== "reglas" && criticalReasonOf(interaction));
    const assignmentStates = new Set(assignmentSource.map((interaction) => interaction.assignedTo?.userId ?? "unassigned"));
    const contactKey = contactKeyFor(latest);
    // Foto de perfil: se registran los enlaces de todos sus mensajes; gana el que vence después.
    const avatarKey = contactAvatarKey(latest.accountId, contactKey);
    let hasAvatar = false;
    for (const interaction of ordered) {
      const url = interaction.metricoolRef?.customerPictureUrl;
      if (!isCacheableThumbnailUrl(url)) continue;
      registerPostThumbnail(avatarKey, interaction.brandId, url);
      hasAvatar = true;
    }
    return {
      contactKey,
      ...(hasAvatar ? { customerAvatarUrl: `/api/media/image/${avatarKey}` } : {}),
      brandId: latest.brandId,
      accountId: latest.accountId,
      channel: latest.channel,
      customerName: display.customerName,
      customerHandle: display.customerHandle,
      replyTarget: replyTarget ? publicInboxInteraction(replyTarget, noise.get(replyTarget.id), mentionFiles) : undefined,
      // Sin nada pendiente y con la cuenta como último en escribir: el chat se abre en el último
      // mensaje del cliente, para poder seguir la conversación desde ahí.
      ...(!replyTarget && latest.direction === "outbound" && display.direction === "inbound"
        ? { latestInboundId: display.id }
        : {}),
      latestInboundAt: ordered.find((interaction) => interaction.direction === "inbound")?.createdAt,
      latest: contactLatest(latest, mentionFiles),
      messageCount: ordered.length,
      pendingCount: workOpen.length,
      dmCount: ordered.filter((interaction) => interaction.type === "dm").length,
      commentCount: ordered.filter((interaction) => interaction.type === "comment").length,
      reviewCount: ordered.filter((interaction) => interaction.type === "review").length,
      threadCount: new Set(ordered.map(conversationKey)).size,
      assignmentConflict: assignmentStates.size > 1,
      noiseCount: workOpen.length - realOpen.length,
      ...(display.direction === "inbound"
        && ordered.every((interaction) => interaction.direction !== "inbound" || isLowValueDm(interaction, mentionFiles))
        ? { onlyLowValue: true }
        : {}),
      ...(latest.channel === "whatsapp" ? { unreadCount: whatsappUnreadCount(ordered) } : {}),
      ...(criticalItem ? {
        critical: { id: criticalItem.id, reason: criticalReasonOf(criticalItem)!, at: criticalItem.createdAt, type: criticalItem.type },
      } : {}),
      ...((replyTarget?.type ?? latest.type) !== "dm" && ordered.some((interaction) => interaction.type === "dm")
        ? { dm: contactSurface(ordered.filter((interaction) => interaction.type === "dm"), noise, mentionFiles) }
        : {}),
      ...((replyTarget?.type ?? latest.type) !== "comment" && ordered.some((interaction) => interaction.type === "comment")
        ? { comment: contactSurface(ordered.filter((interaction) => interaction.type === "comment"), noise, mentionFiles) }
        : {}),
    };
  }).sort((left, right) =>
    Date.parse(right.latest.createdAt) - Date.parse(left.latest.createdAt)
    || right.latest.id.localeCompare(left.latest.id));
}
