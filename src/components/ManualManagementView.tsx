import { ClassificationTags } from "./ClassificationTags";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArrowClockwise,
  SidebarSimple,
  ArrowCounterClockwise,
  ArrowLeft,
  ArrowSquareOut,
  Buildings,
  ChatCenteredText,
  ChatCircleDots,
  DotsThree,
  EyeSlash,
  Prohibit,
  Trash,
  CheckCircle,
  ImageSquare,
  MagnifyingGlass,
  NotePencil,
  PaperPlaneTilt,
  Paperclip,
  Sparkle,
  UserFocus,
  UserPlus,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import type {
  BrandAccount,
  ConversationMessage,
  Interaction,
  InteractionDetail,
  InteractionLevel,
  InteractionKind,
  InteractionPostContext,
  ManualPostSummary,
  SocialPlatform,
  StatusReasonCatalog,
  WhatsAppAttachment,
  WhatsAppDeliveryState,
} from "../types";
import {
  interactionKindLabel,
  platformLabel,
  SocialPlatformIcon,
} from "./SocialPlatformIcon";
import { ContentContext } from "./ContentContext";
import { PostThumbnail, safeThumbnailUrl } from "./PostThumbnail";
import { ProfileAvatar } from "./ProfileAvatar";
import { CustomerProfileLink } from "./CustomerProfileLink";
import { AccountFilter } from "./AccountFilter";
import { confirmAction } from "../lib/confirm";
import { lowValueRank } from "../lib/low-value";
import { activeChatFilterCount, postPriorityRank, readChatFilters, saveChatFilters, sortChatEntries, groupPostCommentsByPerson, type ChatFilters } from "../lib/chat-filters";
import { ChatFiltersMenu } from "./ChatFiltersMenu";
import { ThinkingOrb, BusyOrb } from "./ThinkingOrb";
import { EmojiPicker } from "./EmojiPicker";
import { AiReplySuggestion } from "./AiReplySuggestion";
import { ApprovedRepliesPicker } from "./ApprovedRepliesPicker";
import { InternalNotesButton } from "./InternalNotesButton";
import { ChatMoreMenu } from "./ChatMoreMenu";
import { ConversationSummaryButton } from "./ConversationSummaryButton";
import type { CommentLocalAction } from "../lib/api";
import { resolveScopeHint } from "../lib/resolve-scope";
import { LevelSelect } from "./LevelSelect";
import { CaseTags } from "./CaseTags";
import { isTypingTarget, modalIsOpen } from "../lib/shortcuts";
import { registerComposer } from "../lib/composer-bridge";

type ManualSurfaceId = "all" | `${SocialPlatform}:${InteractionKind}`;

/** Tics de WhatsApp en palabras (como en la app: un tic, dos tics, leído). */
const WHATSAPP_STATUS_LABEL: Record<WhatsAppDeliveryState, string> = {
  sent: "✓ Enviado",
  delivered: "✓✓ Entregado",
  read: "✓✓ Leído",
  played: "✓✓ Escuchado",
};
type StatusAction = "resolved" | "escalated";

interface ManualSurfaceTab {
  id: ManualSurfaceId;
  platform?: SocialPlatform;
  kind?: InteractionKind;
  label: string;
  count: number;
}

interface ManualInboxEntry {
  key: string;
  contactKey: string;
  target: Interaction;
  latest: Interaction;
  items: Interaction[];
  postKey?: string;
  postId?: string;
  postSortAt?: string;
  postSortSource?: "published_at" | "latest_comment_at";
  messageCount: number;
  pendingCount: number;
  participantCount?: number;
  postSummary?: ManualPostSummary;
  /** WhatsApp: mensajes del cliente que nadie del equipo abrió todavía. */
  unreadCount?: number;
}

/**
 * Menú «Más acciones» de un comentario: ocultar, marcar como spam o eliminar, solo dentro de
 * wiwo.sac (pedido del usuario, diciembre 2026). Va junto a la tarjeta, no dentro de su botón.
 */
function CommentActionsMenu({ customerName, disabled, onAction }: {
  customerName: string;
  disabled?: boolean;
  onAction: (action: CommentLocalAction) => void;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // El menú va en <body> (la lista de comentarios tiene su propio scroll y lo cortaría): se ubica
  // bajo el botón o, si no cabe, sobre él; se cierra al desplazar la lista o cambiar el tamaño.
  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const trigger = triggerRef.current?.getBoundingClientRect();
      const menu = menuRef.current;
      if (!trigger || !menu) return;
      const height = menu.offsetHeight;
      const width = menu.offsetWidth;
      const below = trigger.bottom + 4 + height <= window.innerHeight - 8;
      setPosition({
        top: below ? trigger.bottom + 4 : Math.max(8, trigger.top - 4 - height),
        left: Math.max(8, Math.min(trigger.right - width, window.innerWidth - width - 8)),
      });
    };
    place();
    const close = () => setOpen(false);
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("resize", close);
    document.addEventListener("scroll", close, true);
    menuRef.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("resize", close);
      document.removeEventListener("scroll", close, true);
      setPosition(null);
    };
  }, [open]);
  const choose = async (action: CommentLocalAction) => {
    setOpen(false);
    if (action === "delete") {
      const confirmed = await confirmAction({
        title: `¿Eliminar el comentario de ${customerName} de wiwo.sac?`,
        message: "Deja de verse aquí y de contar en las cifras y Reportes de wiwo.sac. No se borra de Instagram ni Facebook: sigue publicado en la red.",
        confirmLabel: "Eliminar de wiwo.sac",
        tone: "danger",
      });
      if (!confirmed) {
        triggerRef.current?.focus();
        return;
      }
    }
    onAction(action);
  };
  const onMenuKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    }
    if (event.key === "Tab") setOpen(false);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [])];
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    }
  };
  return (
    <div
      className="comment-actions"
      ref={rootRef}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          setOpen(false);
          triggerRef.current?.focus();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="comment-actions__trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Más acciones para el comentario de ${customerName}`}
        title="Ocultar, spam o eliminar (solo en wiwo.sac)"
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <DotsThree size={18} weight="bold" aria-hidden="true" />
      </button>
      {open ? createPortal(
        <div
          ref={menuRef}
          className="comment-actions__menu"
          role="menu"
          aria-label="Acciones del comentario"
          onKeyDown={onMenuKeyDown}
          style={position ? { top: position.top, left: position.left } : { visibility: "hidden", top: 0, left: 0 }}
        >
          <button type="button" role="menuitem" onClick={() => void choose("hide")}>
            <EyeSlash size={16} aria-hidden="true" />
            <span><strong>Ocultar</strong><small>Lo cierra sin responder</small></span>
          </button>
          <button type="button" role="menuitem" onClick={() => void choose("spam")}>
            <Prohibit size={16} aria-hidden="true" />
            <span><strong>Marcar como spam</strong><small>No cuenta como caso SAC</small></span>
          </button>
          <button type="button" role="menuitem" className="is-danger" onClick={() => void choose("delete")}>
            <Trash size={16} aria-hidden="true" />
            <span><strong>Eliminar de wiwo.sac</strong><small>Sale de cifras y Reportes</small></span>
          </button>
          <p>Solo en wiwo.sac: no se borra de la red social.</p>
        </div>,
        document.body,
      ) : null}
    </div>
  );
}

export interface ManualManagementViewProps {
  /**
   * Superficie que atiende esta vista. Responder un DM y responder un comentario son
   * trabajos distintos: el primero es una conversación privada por contacto, el segundo
   * es público y se agrupa por publicación. Sin valor, la vista muestra ambas.
   */
  surfaceKind?: "dm" | "comment";
  /** Título y bajada propios (DM WhatsApp usa la misma vista que Gestión DMs). */
  heading?: { title: string; description: string };
  /** Controles extra junto al selector de cuenta (p. ej. Números de WhatsApp). */
  headerActions?: ReactNode;
  /** Dónde se recuerdan los filtros de la lista (uno por vista: `manual-dms`, `manual-whatsapp`…). */
  filtersScope?: string;
  /** Mensaje cuando no hay ninguna cuenta para elegir. */
  emptyAccounts?: { title: string; detail: string };
  /** WhatsApp: pedir al teléfono los mensajes anteriores del chat abierto. */
  onLoadOlderMessages?: (detail: InteractionDetail) => void | Promise<void>;
  isLoadingOlderMessages?: boolean;
  accounts: BrandAccount[];
  /** Casos por atender de esta superficie por cuenta (en plazo y total), para el selector. */
  pendingCounts?: Record<string, { inWindow: number; total: number }>;
  interactions: Interaction[];
  selectedAccountId: string | null;
  /**
   * «Mis cuentas (N)»: cuentas cuyos chats (y publicaciones) se ven juntos en la lista. Con este
   * valor `selectedAccountId` es "mine"; cada fila muestra su marca y cada respuesta sale de la
   * cuenta de ese chat.
   */
  combinedAccountIds?: string[];
  selectedInteractionId?: string | null;
  selectedContactKey?: string | null;
  detail: InteractionDetail | null;
  isLoadingDetail?: boolean;
  isSaving?: boolean;
  isRefreshing?: boolean;
  canWrite?: boolean;
  canRefresh?: boolean;
  /** Persona que usa la vista: su caso asignado se muestra como «Tú». */
  currentUserId?: string;
  lastUpdatedAt?: string;
  refreshIssue?: string | null;
  statusReasons: StatusReasonCatalog;
  onSelectAccount: (account: BrandAccount) => void | Promise<void>;
  /** Elegir «Mis cuentas (N)» en el selector. */
  onSelectMine?: () => void | Promise<void>;
  /** Cuántas cuentas marcó la persona en total (el mismo N de «Mis cuentas» del Inicio). */
  myAccountTotal?: number;
  onSelectInteraction: (interaction: Interaction) => void | Promise<void>;
  /** «Actualizar cuenta»: lee ahora la cuenta abierta (o, con «Mis cuentas», todas las marcadas). */
  onRefreshAccounts?: (accounts: BrandAccount[]) => void | Promise<void>;
  /** Última lectura en vivo de esta cuenta en Metricool (cada ~15 s). Ya no se muestra (pedido del usuario, diciembre 2026). */
  liveCheckedAt?: string | null;
  onSaveDraft: (detail: InteractionDetail, text: string) => void | Promise<void>;
  onSendReply: (
    detail: InteractionDetail,
    text: string,
    options?: { attachmentKey?: string; quote?: boolean },
  ) => boolean | Promise<boolean>;
  /** WhatsApp: sube un archivo para enviarlo con la respuesta (hasta 16 MB). */
  onUploadAttachment?: (detail: InteractionDetail, file: File) => Promise<WhatsAppAttachment>;
  /** WhatsApp: el chat está a la vista; lo del cliente queda leído (tics azules). */
  onMarkRead?: (detail: InteractionDetail) => void | Promise<void>;
  /** WhatsApp: si el cliente está escribiendo o grabando ahora. */
  onLoadPresence?: (detail: InteractionDetail) => Promise<"composing" | "recording" | null>;
  /** WhatsApp: mostrar u ocultar "escribiendo…" al cliente mientras se redacta. */
  onTyping?: (detail: InteractionDetail, state: "composing" | "paused") => void;
  onResolve: (detail: InteractionDetail, reasonCode: string, reasonNote?: string) => boolean | Promise<boolean>;
  /** Mensajes y comentarios son una sección: este selector cambia entre las dos vistas. */
  sectionSwitch?: {
    active: "dm" | "comment";
    counts: { dm: number; comment: number };
    onChange: (kind: "dm" | "comment") => void;
  };
  /** Nivel a mano del mensaje que se responde (Crítico, Alta, Normal; `null` = automático). */
  onChangeLevel?: (detail: InteractionDetail, level: InteractionLevel | null) => void | Promise<void>;
  /** Etiquetas libres del mensaje que se responde, para Reportes. */
  onChangeTags?: (detail: InteractionDetail, tags: string[]) => void | Promise<void>;
  /** Ocultar, marcar como spam o eliminar un comentario solo dentro de wiwo.sac. */
  onCommentAction?: (interaction: Interaction, action: CommentLocalAction) => boolean | Promise<boolean>;
  onEscalate: (detail: InteractionDetail, reasonCode: string, reasonNote?: string) => boolean | Promise<boolean>;
  /** Nota interna del caso desde el chat; sin él no se muestra el botón. */
  onAddInternalNote?: (detail: InteractionDetail, text: string) => boolean | Promise<boolean>;
  onChangeAssignment: (detail: InteractionDetail) => void | Promise<void>;
  onOpenFullDetail?: (interaction: Interaction) => void | Promise<void>;
  onDraftDirtyChange?: (dirty: boolean) => void;
  postSummaries?: ManualPostSummary[];
  selectedPostKey?: string | null;
  postComments?: Interaction[];
  postCommentsPostKey?: string | null;
  isLoadingPosts?: boolean;
  isLoadingPostComments?: boolean;
  onSelectPost?: (post: ManualPostSummary) => void | Promise<void>;
  onClearSelection?: () => void;
  onRetryPostComments?: () => void;
  postCommentsError?: string | null;
  /** Descartar el spam señalado de una publicación (inbox.triage + inbox.assign_others). */
  canDiscardNoise?: boolean;
  onDiscardNoise?: (scope: { accountId?: string; type?: "dm" | "comment"; postKey?: string }) => void | Promise<void>;
}

const PENDING_STATUSES = new Set(["pending", "needs_review"]);

function normalizeSearch(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase("es-CL")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function timestamp(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatDateTime(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("es-CL", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(parsed);
}

/** Usuario para mostrar bajo el nombre: no se muestra si es un ID numérico o repite el nombre. */
function visibleHandle(handle: string, name: string): string | undefined {
  const clean = handle.replace(/^@/, "");
  if (!clean || /^\d+$/.test(clean)) return undefined;
  return clean.toLocaleLowerCase("es-CL") === name.replace(/^@/, "").toLocaleLowerCase("es-CL") ? undefined : `@${clean}`;
}

function countLabel(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function safeHttpsUrl(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

function surfaceKinds(platform: SocialPlatform): InteractionKind[] {
  if (platform === "instagram" || platform === "facebook") return ["dm", "comment"];
  if (platform === "x" || platform === "whatsapp") return ["dm"];
  if (platform === "google_business") return ["review"];
  return ["comment"];
}

function surfaceLabel(kind: InteractionKind): string {
  if (kind === "dm") return "DMs";
  if (kind === "comment") return "Comentarios";
  return "Reseñas";
}

function interactionIsPending(interaction: Interaction): boolean {
  // Menciones en historias, reacciones y DMs sin contenido no son pendientes (server/low-value.ts).
  return (PENDING_STATUSES.has(interaction.status) && !interaction.lowValue)
    || (interaction.conversationSummary?.pendingCount ?? 0) > 0;
}

function isOpenInboundComment(interaction: Interaction): boolean {
  return interaction.kind === "comment"
    && interaction.direction === "inbound"
    && PENDING_STATUSES.has(interaction.status);
}

function interactionPriority(interaction: Interaction): number {
  if (interaction.priority === "urgent") return 3;
  if (interaction.priority === "high") return 2;
  return 1;
}

function chooseReplyTarget(items: Interaction[]): Interaction {
  const isCommentGroup = items.some((interaction) => interaction.kind === "comment");
  const actionable = items.filter((interaction) =>
    (isCommentGroup ? isOpenInboundComment(interaction) : interactionIsPending(interaction))
    && interaction.conversationSummary?.hasReplyTarget !== false);
  if (isCommentGroup && actionable.length) {
    return [...actionable].sort((left, right) =>
      timestamp(left.receivedAt) - timestamp(right.receivedAt)
      || left.id.localeCompare(right.id))[0]!;
  }
  return [...(actionable.length ? actionable : items)].sort((left, right) =>
    interactionPriority(right) - interactionPriority(left)
    || timestamp(right.receivedAt) - timestamp(left.receivedAt)
    || right.id.localeCompare(left.id))[0]!;
}

function publishedAtFor(context?: InteractionPostContext): string | undefined {
  const value = (context as (InteractionPostContext & { publishedAt?: unknown }) | undefined)?.publishedAt;
  return typeof value === "string" && timestamp(value) > 0 ? value : undefined;
}

function buildEntries(interactions: Interaction[], tab: ManualSurfaceTab): ManualInboxEntry[] {
  const groups = new Map<string, Interaction[]>();
  for (const interaction of interactions) {
    if (tab.platform && interaction.platform !== tab.platform) continue;
    if (tab.kind && interaction.kind !== tab.kind) continue;
    const contactKey = interaction.contactKey || interaction.id;
    const isComment = interaction.kind === "comment";
    const postId = isComment ? interaction.postContext?.postId : undefined;
    const key = isComment
      ? postId ? `post\u0000${interaction.platform}\u0000${postId}` : `${contactKey}\u0000comment\u0000${interaction.id}`
      : contactKey;
    const group = groups.get(key) ?? [];
    group.push(interaction);
    groups.set(key, group);
  }

  return [...groups.entries()].map(([key, items]) => {
    const ordered = [...items].sort((left, right) =>
      timestamp(right.receivedAt) - timestamp(left.receivedAt)
      || right.id.localeCompare(left.id));
    const latest = ordered[0]!;
    const target = chooseReplyTarget(ordered);
    const publishedAt = target.kind === "comment"
      ? ordered.map((interaction) => publishedAtFor(interaction.postContext)).find(Boolean)
      : undefined;
    return {
      key,
      contactKey: target.contactKey || target.id,
      target,
      latest,
      items: ordered,
      postId: target.kind === "comment" ? target.postContext?.postId : undefined,
      postSortAt: publishedAt ?? latest.receivedAt,
      postSortSource: publishedAt ? ("published_at" as const) : ("latest_comment_at" as const),
      messageCount: Math.max(
        ordered.length,
        ...ordered.map((interaction) => interaction.conversationSummary?.messageCount ?? 1),
      ),
      pendingCount: target.kind === "comment"
        ? ordered.filter(isOpenInboundComment).length
        : Math.max(
          ordered.filter(interactionIsPending).length,
          ...ordered.map((interaction) => interaction.conversationSummary?.pendingCount ?? 0),
        ),
      unreadCount: Math.max(0, ...ordered.map((interaction) => interaction.conversationSummary?.unreadCount ?? 0)),
    };
  }).sort((left, right) =>
    // En los chats, una persona cuyo último mensaje es una mención en historia, una reacción o un
    // evento sin contenido va al final: casi nunca se responde (pedido del usuario, noviembre 2026).
    (left.postId ? 0 : lowValueRank(left.latest)) - (right.postId ? 0 : lowValueRank(right.latest))
    || timestamp(right.postId ? right.postSortAt ?? right.latest.receivedAt : right.latest.receivedAt)
    - timestamp(left.postId ? left.postSortAt ?? left.latest.receivedAt : left.latest.receivedAt)
    || right.latest.id.localeCompare(left.latest.id));
}

function entriesFromPostSummaries(
  summaries: ManualPostSummary[],
  selectedPostKey: string | null,
  selectedPostComments: Interaction[],
): ManualInboxEntry[] {
  return summaries.map((summary) => {
    const loadedItems = summary.postKey === selectedPostKey ? selectedPostComments : [];
    const seedItems = [summary.replyTarget, summary.latestComment]
      .filter((interaction): interaction is Interaction => Boolean(interaction));
    const uniqueItems = [...new Map(
      [...loadedItems, ...seedItems].map((interaction) => [interaction.id, interaction]),
    ).values()];
    const ordered = [...uniqueItems].sort((left, right) =>
      timestamp(left.receivedAt) - timestamp(right.receivedAt)
      || left.id.localeCompare(right.id));
    const target = summary.replyTarget
      ?? ordered.find(isOpenInboundComment)
      ?? summary.latestComment;
    return {
      key: `post-summary\u0000${summary.postKey}`,
      contactKey: target.contactKey || target.id,
      target,
      latest: summary.latestComment,
      items: ordered,
      postKey: summary.postKey,
      postId: summary.postContext.postId,
      postSortAt: summary.sortAt,
      postSortSource: summary.sortSource,
      messageCount: summary.commentCount,
      pendingCount: summary.pendingCount,
      participantCount: summary.participantCount,
      postSummary: summary,
    };
  }).sort((left, right) =>
    timestamp(right.postSortAt ?? right.latest.receivedAt)
    - timestamp(left.postSortAt ?? left.latest.receivedAt)
    || right.key.localeCompare(left.key));
}

/**
 * Criticidad de una publicación con las mismas etiquetas que los mensajes: `Crítico · <palabras>`
 * con cuántos comentarios abiertos lo son, o `Alta` (reclamo o tono negativo). Cuenta todos los
 * comentarios abiertos de la publicación (el servidor), o los cargados si son más recientes.
 */
function PostClassificationTags({ entry }: { entry: ManualInboxEntry }) {
  const open = entry.items.filter(isOpenInboundComment);
  const loadedCritical = open.filter((item) => item.critical);
  const critical = Math.max(entry.postSummary?.criticalPendingCount ?? 0, loadedCritical.length);
  const reasons = [...new Set([
    ...(entry.postSummary?.criticalReasons ?? []),
    ...loadedCritical.map((item) => item.criticalReason).filter((reason): reason is string => Boolean(reason)),
  ])];
  const high = Math.max(entry.postSummary?.highPendingCount ?? 0, open.filter((item) => !item.critical && item.priority === "high").length);
  if (!critical && !high) return null;
  return (
    <span className="classification-tags">
      {critical ? (
        <span
          className="classification-tag classification-tag--critical"
          title={`${countLabel(critical, "comentario crítico", "comentarios críticos")} sin responder${reasons.length ? `: ${reasons.join(", ")}` : ""}`}
        >
          {critical > 1 ? `${critical} críticos` : "Crítico"}{reasons.length ? ` · ${reasons.slice(0, 2).join(", ")}` : ""}
        </span>
      ) : null}
      {high ? (
        <span className="classification-tag classification-tag--high" title={`${countLabel(high, "comentario", "comentarios")} con reclamo o tono negativo`}>
          Alta{high > 1 ? ` · ${high}` : ""}
        </span>
      ) : null}
    </span>
  );
}

function statusLabel(interaction: Interaction): string {
  if (interaction.status === "automated") return "Respondido";
  if (interaction.status === "answered_by_team") return "Respondido por el equipo";
  if (interaction.status === "needs_review") return "Revisión humana";
  if (interaction.status === "resolved") return "Resuelto";
  return "Pendiente";
}

function priorityLabel(priority: Interaction["priority"]): string {
  if (priority === "urgent") return "Urgente";
  if (priority === "high") return "Alta";
  return "Normal";
}

const CONFIRMED_CONVERSATIONS_KEY = "wiwo-nodes:confirmed-conversations";

function readConfirmedConversations(): Set<string> {
  try {
    const stored = JSON.parse(sessionStorage.getItem(CONFIRMED_CONVERSATIONS_KEY) || "[]");
    return new Set(Array.isArray(stored) ? stored.filter((item): item is string => typeof item === "string") : []);
  } catch {
    return new Set();
  }
}

function detailIsClosed(detail: InteractionDetail): boolean {
  return detail.direction === "outbound"
    || ["answered_by_team", "automated", "resolved"].includes(detail.status);
}

function timelineFor(detail: InteractionDetail): ConversationMessage[] {
  const postId = detail.postContext?.postId;
  const filtered = detail.conversationHistory.filter((message) => {
    if (message.platform !== detail.platform || message.kind !== detail.kind) return false;
    if (detail.kind !== "comment" || !postId) return true;
    return message.postContext?.postId === postId;
  });
  const includesTarget = filtered.some((message) => message.id === detail.id);
  const messages = includesTarget ? filtered : [
    ...filtered,
    {
      id: detail.id,
      direction: detail.direction,
      text: detail.text,
      createdAt: detail.receivedAt,
      platform: detail.platform,
      kind: detail.kind,
      status: detail.rawStatus,
      contentContext: detail.contentContext,
      postContext: detail.postContext,
    },
  ];
  return messages.sort((left, right) =>
    timestamp(left.createdAt) - timestamp(right.createdAt)
    || left.id.localeCompare(right.id));
}

function PostPreview({ context }: { context?: InteractionPostContext }) {
  const permalink = safeHttpsUrl(context?.permalink);
  const thumbnail = safeThumbnailUrl(context?.thumbnailUrl);
  return (
    <section className={`manual-inbox-post-preview${thumbnail ? "" : " manual-inbox-post-preview--no-media"}`} aria-label="Publicación comentada">
      <div className="manual-inbox-post-preview__media">
        <PostThumbnail url={thumbnail} iconSize={30} />
      </div>
      <div className="manual-inbox-post-preview__copy">
        <span>Publicación original</span>
        <strong>{context?.caption?.trim() || "Vista previa no entregada por Metricool"}</strong>
        <small>
          {context?.publishedAt
            ? `Publicado ${formatDateTime(context.publishedAt)}`
            : "Fecha de publicación no disponible"}
        </small>
      </div>
      {permalink ? (
        <a
          className="manual-inbox-post-preview__link"
          href={permalink}
          target="_blank"
          rel="noopener noreferrer"
          referrerPolicy="no-referrer"
        >
          <ArrowSquareOut size={16} weight="bold" aria-hidden="true" />
          Abrir publicación
        </a>
      ) : (
        <small className="manual-inbox-post-preview__unavailable">Enlace no disponible</small>
      )}
    </section>
  );
}

export function ManualManagementView({
  accounts,
  pendingCounts,
  interactions,
  selectedAccountId,
  combinedAccountIds,
  selectedInteractionId = null,
  selectedContactKey = null,
  detail,
  isLoadingDetail = false,
  isSaving = false,
  isRefreshing = false,
  canWrite = true,
  canRefresh = true,
  currentUserId,
  lastUpdatedAt,
  refreshIssue = null,
  statusReasons,
  onSelectAccount,
  onSelectMine,
  myAccountTotal,
  onSelectInteraction,
  onRefreshAccounts,
  onSaveDraft,
  onSendReply,
  onResolve,
  onCommentAction,
  onChangeLevel,
  onChangeTags,
  sectionSwitch,
  onEscalate,
  onAddInternalNote,
  onChangeAssignment,
  onOpenFullDetail,
  onDraftDirtyChange,
  postSummaries,
  selectedPostKey = null,
  postComments = [],
  postCommentsPostKey = null,
  isLoadingPosts = false,
  isLoadingPostComments = false,
  onSelectPost,
  onClearSelection,
  onRetryPostComments,
  postCommentsError = null,
  canDiscardNoise = false,
  onDiscardNoise,
  surfaceKind,
  heading,
  headerActions,
  filtersScope,
  emptyAccounts,
  onLoadOlderMessages,
  isLoadingOlderMessages = false,
  onUploadAttachment,
  onMarkRead,
  onLoadPresence,
  onTyping,
}: ManualManagementViewProps) {
  // Desde 1280 px la fila de cuenta y redes va en la barra superior (#topbar-slot); más angosto queda arriba del chat.
  const [topbarSlot, setTopbarSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const wide = window.matchMedia("(min-width: 1280px)");
    const update = () => setTopbarSlot(wide.matches ? document.getElementById("topbar-slot") : null);
    update();
    wide.addEventListener("change", update);
    return () => wide.removeEventListener("change", update);
  }, []);
  const [customerPresence, setCustomerPresence] = useState<"composing" | "recording" | null>(null);
  // "Escribiendo…" del equipo: cuándo se avisó por última vez y a qué chat.
  const typingSent = useRef<{ detail: InteractionDetail; at: number } | null>(null);
  // WhatsApp: adjunto ya subido y si se cita el mensaje del cliente.
  const [attachment, setAttachment] = useState<WhatsAppAttachment | null>(null);
  const [isUploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [quoteCustomer, setQuoteCustomer] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Filtros de la lista (menú «Filtros»): estado, red y orden, recordados por navegador y vista.
  // Lo predeterminado sigue siendo «Solo pendientes».
  const scopeKey = filtersScope ?? surfaceKind ?? "manual";
  const [filters, setFilters] = useState<ChatFilters>(() => readChatFilters(scopeKey));
  const [activeSurfaceId, setActiveSurfaceId] = useState<ManualSurfaceId>(() => filters.surface as ManualSurfaceId);
  const [query, setQuery] = useState("");
  // Lista de chats oculta para dar todo el ancho a la conversación (pedido del usuario, diciembre
  // 2026). Se recuerda por navegador y solo aplica con un chat abierto.
  const [listHidden, setListHidden] = useState(() => {
    try { return window.localStorage.getItem("wiwo-nodes-chat-list-hidden") === "1"; } catch { return false; }
  });
  const toggleListHidden = () => setListHidden((current) => {
    const next = !current;
    try { window.localStorage.setItem("wiwo-nodes-chat-list-hidden", next ? "1" : "0"); } catch { /* sin almacenamiento */ }
    return next;
  });
  const [draftText, setDraftText] = useState("");
  const statusFormRef = useRef<HTMLFormElement>(null);
  const draftRef = useRef<HTMLTextAreaElement>(null);
  // Conversaciones en las que la persona ya confirmó enviar en esta sesión del navegador.
  const confirmedConversations = useRef<Set<string>>(readConfirmedConversations());
  const rememberConfirmedConversation = (conversation: string) => {
    confirmedConversations.current.add(conversation);
    try {
      sessionStorage.setItem(CONFIRMED_CONVERSATIONS_KEY, JSON.stringify([...confirmedConversations.current].slice(-200)));
    } catch {
      // Sin almacenamiento de sesión: se recuerda solo mientras la vista esté abierta.
    }
  };
  const [isDraftDirty, setDraftDirty] = useState(false);
  const [statusAction, setStatusAction] = useState<StatusAction | null>(null);
  const [reasonCode, setReasonCode] = useState("");
  const [reasonNote, setReasonNote] = useState("");
  const activeDetailIdRef = useRef<string | null>(null);
  const draftDirtyRef = useRef(false);

  const selectedAccount = accounts.find((account) => account.id === selectedAccountId);
  // Cuentas que se ven en la lista: la elegida o, con «Mis cuentas», todas las marcadas.
  const combined = Boolean(combinedAccountIds);
  const scopeAccounts = useMemo(
    () => combinedAccountIds
      ? accounts.filter((account) => combinedAccountIds.includes(account.id))
      : selectedAccount ? [selectedAccount] : [],
    [accounts, combinedAccountIds, selectedAccount],
  );
  const scopeIds = useMemo(() => new Set(scopeAccounts.map((account) => account.id)), [scopeAccounts]);
  const hasScope = scopeAccounts.length > 0;
  const accountById = useMemo(() => new Map(accounts.map((account) => [account.id, account])), [accounts]);
  // Las reseñas acompañan a los comentarios: ambas son respuestas públicas sobre contenido.
  // Así ninguna superficie queda inalcanzable al separar las vistas.
  const allowedKinds = useMemo<InteractionKind[]>(
    () => surfaceKind === "dm" ? ["dm"]
      : surfaceKind === "comment" ? ["comment", "review"]
        : ["dm", "comment", "review"],
    [surfaceKind],
  );
  const accountInteractions = useMemo(
    () => hasScope
      ? interactions
        // Persona con DMs y comentarios cuya fila general es un comentario: en los DMs se ve su chat.
        .map((interaction) => surfaceKind === "dm" && interaction.kind !== "dm" && interaction.dmView ? interaction.dmView : interaction)
        .filter((interaction) => scopeIds.has(interaction.accountId)
          && allowedKinds.includes(interaction.kind))
      : [],
    [allowedKinds, hasScope, interactions, scopeIds, surfaceKind],
  );
  const visibleDetail = detail && scopeIds.has(detail.accountId)
    && allowedKinds.includes(detail.kind)
    && (activeSurfaceId === "all" || activeSurfaceId === `${detail.platform}:${detail.kind}`)
    ? detail
    : null;

  const surfaceTabs = useMemo<ManualSurfaceTab[]>(() => {
    if (!hasScope) return [{ id: "all", label: "Todos", count: 0 }];
    const configuredPlatforms = scopeAccounts.flatMap((account) => account.channels)
      .filter((channel) => channel.status !== "disconnected")
      .map((channel) => channel.platform);
    const platforms = [...new Set([
      ...configuredPlatforms,
      ...accountInteractions.map((interaction) => interaction.platform),
    ])];
    const tabs: ManualSurfaceTab[] = [];
    for (const platform of platforms) {
      for (const kind of surfaceKinds(platform).filter((item) => allowedKinds.includes(item))) {
        const count = kind === "comment" && postSummaries
          ? postSummaries
            .filter((post) => scopeIds.has(post.accountId) && post.platform === platform)
            .reduce((total, post) => total + post.commentCount, 0)
          : accountInteractions.filter((interaction) =>
            interaction.platform === platform && interaction.kind === kind).length;
        tabs.push({
          id: `${platform}:${kind}`,
          platform,
          kind,
          // Con la superficie fija basta el nombre de la red; repetirla sería ruido.
          label: surfaceKind ? platformLabel(platform) : `${platformLabel(platform)} · ${surfaceLabel(kind)}`,
          count,
        });
      }
    }
    return [
      { id: "all", label: "Todos", count: tabs.reduce((total, tab) => total + tab.count, 0) },
      ...tabs,
    ];
  }, [accountInteractions, allowedKinds, hasScope, postSummaries, scopeAccounts, scopeIds, surfaceKind]);

  // Al cambiar de vista o de cuenta se vuelve a lo recordado (la red cae en "Todos" si la cuenta no la tiene).
  useEffect(() => {
    const remembered = readChatFilters(scopeKey);
    setFilters(remembered);
    setActiveSurfaceId(remembered.surface as ManualSurfaceId);
    setQuery("");
  }, [scopeKey, selectedAccountId]);

  useEffect(() => {
    if (!surfaceTabs.some((tab) => tab.id === activeSurfaceId)) setActiveSurfaceId("all");
  }, [activeSurfaceId, surfaceTabs]);

  const activeTab = surfaceTabs.find((tab) => tab.id === activeSurfaceId) ?? surfaceTabs[0]!;
  // Con la vista fijada en comentarios, incluso "Todos" agrupa por publicación.
  const isCommentSurface = surfaceKind === "comment" || activeTab.kind === "comment";
  const hasWhatsAppChats = accountInteractions.some((interaction) => interaction.platform === "whatsapp");
  const effectiveStatus = filters.status === "unread" && !hasWhatsAppChats ? "pending" : filters.status;
  // WhatsApp también tiene plazo (7 días de gestión), así que «plazo que vence antes» vale en todas.
  const sortOrder = filters.sort;
  const unreadChats = useMemo(() => new Set(accountInteractions
    .filter((interaction) => (interaction.conversationSummary?.unreadCount ?? 0) > 0)
    .map((interaction) => interaction.contactKey || interaction.id)).size, [accountInteractions]);
  const entries = useMemo(() => {
    const normalizedQuery = normalizeSearch(query);
    const matchingPostSummaries = isCommentSurface && postSummaries
      ? postSummaries.filter((post) =>
        scopeIds.has(post.accountId)
        && (!activeTab.platform || post.platform === activeTab.platform))
      : undefined;
    const sourceEntries = matchingPostSummaries
      ? entriesFromPostSummaries(
        matchingPostSummaries,
        selectedPostKey,
        postCommentsPostKey === selectedPostKey ? postComments : [],
      )
      : buildEntries(accountInteractions, activeTab);
    const filtered = sourceEntries.filter((entry) => {
      if (effectiveStatus === "pending" && entry.pendingCount === 0) return false;
      if (effectiveStatus === "unread" && !entry.unreadCount) return false;
      if (!normalizedQuery) return true;
      const searchable = normalizeSearch(entry.items.map((interaction) => [
        interaction.customerName,
        interaction.customerHandle,
        interaction.brandName,
        interaction.preview,
        interaction.postContext?.caption || "",
      ].join(" ")).join(" ") + ` ${entry.postSummary?.postContext.caption ?? ""}`);
      return searchable.includes(normalizedQuery);
    });
    // Orden elegido; lo de poco valor y el posible spam quedan al final en cualquier orden.
    return sortChatEntries(filtered.map((entry) => ({
      entry,
      target: entry.target,
      latest: entry.latest,
      items: entry.items,
      pendingCount: entry.pendingCount,
      isPost: Boolean(entry.postId),
      sortAt: entry.postId ? entry.postSortAt ?? entry.latest.receivedAt : entry.latest.receivedAt,
      noisePendingCount: entry.postSummary?.noisePendingCount,
      ...(entry.postSummary ? { priorityRank: postPriorityRank(entry.postSummary) } : {}),
    })), sortOrder).map((item) => item.entry);
  }, [
    accountInteractions,
    activeTab,
    effectiveStatus,
    isCommentSurface,
    sortOrder,
    postComments,
    postCommentsPostKey,
    postSummaries,
    query,
    scopeIds,
    selectedPostKey,
  ]);

  const selectedListInteraction = accountInteractions.find((interaction) =>
    interaction.id === selectedInteractionId)
    ?? (!isCommentSurface
      ? accountInteractions.find((interaction) =>
        Boolean(selectedContactKey && interaction.contactKey === selectedContactKey))
      : undefined);
  const selectedEntry = entries.find((entry) =>
    entry.items.some((interaction) => interaction.id === selectedInteractionId)
    || Boolean(entry.postKey && selectedPostKey && entry.postKey === selectedPostKey)
    || Boolean(!entry.postId && selectedContactKey
      && entry.items.some((interaction) => interaction.contactKey === selectedContactKey)));
  const selectedContext = visibleDetail?.postContext
    ?? selectedListInteraction?.postContext
    ?? selectedEntry?.postSummary?.postContext
    ?? selectedEntry?.target.postContext;
  const selectedCommentPeople = useMemo(() => {
    if (!isCommentSurface || !selectedEntry) return [];
    const source = selectedEntry.postKey
      && postCommentsPostKey === selectedEntry.postKey
      ? postComments
      : selectedEntry.items;
    // Separados por persona: quien tiene un crítico primero; el posible spam al final.
    return groupPostCommentsByPerson(source.filter(isOpenInboundComment), sortOrder);
  }, [isCommentSurface, postComments, postCommentsPostKey, selectedEntry, sortOrder]);
  const selectedPendingComments = useMemo(() => selectedCommentPeople.flatMap((person) => person.comments), [selectedCommentPeople]);
  // El comentario que se responde queda a la vista: al llegar desde un crítico (alerta, Inicio o
  // Bandeja) o al abrir la publicación no hay que buscarlo entre los demás.
  const commentListRef = useRef<HTMLOListElement>(null);
  const openCommentShown = isCommentSurface && selectedPendingComments.some((comment) => comment.id === visibleDetail?.id);
  useLayoutEffect(() => {
    if (openCommentShown) commentListRef.current?.querySelector<HTMLElement>("button.is-selected")?.scrollIntoView({ block: "nearest" });
  }, [openCommentShown, visibleDetail?.id]);
  // La red recordada en Filtros no debe esconder el mensaje que se acaba de abrir.
  useEffect(() => {
    if (detail && scopeIds.has(detail.accountId) && allowedKinds.includes(detail.kind)
      && activeTab.platform && activeTab.platform !== detail.platform) setActiveSurfaceId("all");
    // Solo al abrir otro mensaje: elegir una red después sigue filtrando.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.id]);
  const selectedPermalink = safeHttpsUrl(selectedContext?.permalink);
  const selectedPostThumbnail = safeThumbnailUrl(selectedContext?.thumbnailUrl);
  const selectedNoiseCount = selectedPendingComments.filter((comment) => comment.noise).length;
  const selectedCommentIsOpen = !isCommentSurface
    || Boolean(visibleDetail && selectedPendingComments.some((comment) => comment.id === visibleDetail.id));
  const postOrderDetail = entries.some((entry) => entry.postSortSource === "latest_comment_at")
    ? "ordenadas por último comentario"
    : "más nuevas primero";
  // Cuenta del chat abierto: con «Mis cuentas», la de ese chat (la respuesta sale de ella).
  const detailAccount = visibleDetail ? accountById.get(visibleDetail.accountId) : undefined;
  const timeline = useMemo(
    () => visibleDetail ? timelineFor(visibleDetail) : [],
    [visibleDetail],
  );
  // El mensaje que se responde solo se marca cuando hay más de uno del cliente sin responder:
  // con uno solo, el borde y el aviso no dicen nada nuevo (diciembre 2026).
  const markTarget = useMemo(
    () => timeline.filter((message) => message.direction === "inbound" && !["answered_by_team", "automated", "resolved"].includes(message.status)).length > 1,
    [timeline],
  );

  // WhatsApp: lo del cliente queda leído cuando el chat está a la vista (y cada vez que llega
  // algo nuevo mientras sigue abierto). Con la pestaña oculta espera a que se vuelva a mirar.
  const whatsappChat = visibleDetail?.platform === "whatsapp" ? visibleDetail : null;
  // Chat de WiWO Talk: se responde con texto; adjuntos, "Cargar anteriores" y "escribiendo…" son
  // solo de los números vinculados en wiwo.sac.
  const isTalkChat = Boolean(whatsappChat?.conversationHistory.some((message) => message.whatsapp?.provider === "wiwo_talk"));
  const latestCustomerMessageId = whatsappChat
    ? [...whatsappChat.conversationHistory].reverse().find((message) => message.direction === "inbound")?.id ?? whatsappChat.id
    : null;
  const readKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!whatsappChat || !onMarkRead || !latestCustomerMessageId) return;
    const key = `${whatsappChat.contactKey ?? whatsappChat.id}|${latestCustomerMessageId}`;
    const markIfVisible = () => {
      if (document.visibilityState !== "visible" || readKeyRef.current === key) return;
      readKeyRef.current = key;
      void onMarkRead(whatsappChat);
    };
    markIfVisible();
    document.addEventListener("visibilitychange", markIfVisible);
    return () => document.removeEventListener("visibilitychange", markIfVisible);
  }, [latestCustomerMessageId, onMarkRead, whatsappChat]);

  // WhatsApp: "escribiendo…" del cliente mientras el chat está abierto y a la vista.
  const whatsappChatId = whatsappChat?.id ?? null;
  useEffect(() => {
    setCustomerPresence(null);
    if (!whatsappChat || !onLoadPresence || isTalkChat) return;
    let cancelled = false;
    const poll = async () => {
      if (document.visibilityState !== "visible") return;
      const state = await onLoadPresence(whatsappChat).catch(() => null);
      if (!cancelled) setCustomerPresence(state);
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 2_500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // Se reinicia solo al cambiar de chat, no en cada refresco del detalle.
  }, [whatsappChatId, onLoadPresence, isTalkChat]);

  // Al cambiar de chat o salir de la vista, el cliente deja de ver "escribiendo…".
  useEffect(() => () => stopTyping(), [whatsappChatId]);
  const timelineListRef = useRef<HTMLOListElement>(null);
  // Como cualquier chat: al abrir, el mensaje que se responde queda al pie de la vista
  // (lo anterior arriba, al alcance del scroll), en vez de empezar por el más antiguo.
  useLayoutEffect(() => {
    const list = timelineListRef.current;
    if (!list) return;
    const align = () => {
      const target = list.querySelector<HTMLElement>(".is-target");
      // En pantallas angostas el historial no tiene scroll propio (se desplaza la página): se
      // lleva a la vista el mensaje que se responde.
      if (list.scrollHeight <= list.clientHeight + 1) {
        (target ?? list.lastElementChild as HTMLElement | null)?.scrollIntoView({ block: "center" });
        return;
      }
      if (!target) {
        list.scrollTop = list.scrollHeight;
        return;
      }
      list.scrollTop += target.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom + 12;
    };
    align();
    if (typeof ResizeObserver === "undefined") return;
    // El compositor y los adjuntos terminan de medirse después y cambian el alto visible:
    // se reajusta un momento, salvo que el operador ya haya movido el historial.
    let operatorMoved = false;
    const stopFollowing = () => { operatorMoved = true; };
    const observer = new ResizeObserver(() => { if (!operatorMoved) align(); });
    observer.observe(list);
    for (const message of Array.from(list.children)) observer.observe(message);
    const events = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const event of events) list.addEventListener(event, stopFollowing, { passive: true });
    const timer = window.setTimeout(() => observer.disconnect(), 2_000);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      for (const event of events) list.removeEventListener(event, stopFollowing);
    };
  }, [visibleDetail?.id, timeline.length]);
  const aiRecommendation = visibleDetail?.automation?.proposal?.text?.trim() || "";
  const caseClosed = visibleDetail ? detailIsClosed(visibleDetail) : true;
  // Un DM (también WhatsApp) es un chat siempre abierto (pedido del usuario, noviembre 2026):
  // respondido, automático o resuelto, se puede seguir escribiendo a la misma conversación. Ya no
  // hay «Resolver» ni «Reabrir caso»; escalar y borradores siguen siendo para casos abiertos.
  const followUpOpen = Boolean(visibleDetail
    && visibleDetail.kind === "dm"
    && visibleDetail.direction === "inbound"
    && ["answered_by_team", "automated", "resolved"].includes(visibleDetail.status));
  const composerLocked = caseClosed && !followUpOpen;
  const latestDelivery = visibleDetail?.deliveries[0];
  const deliveryBlocksSend = latestDelivery
    ? ["pending", "sending", "uncertain"].includes(latestDelivery.status)
    : false;
  const providerReplyWindowMs = !visibleDetail
    || !["instagram", "facebook"].includes(visibleDetail.platform)
    || visibleDetail.kind === "review"
    ? undefined
    : visibleDetail.kind === "comment" ? 24 * 60 * 60_000 : 7 * 24 * 60 * 60_000;
  const providerReplyDeadline = visibleDetail && providerReplyWindowMs !== undefined
    ? Date.parse(visibleDetail.receivedAt) + providerReplyWindowMs
    : Number.NaN;
  const providerReplyWindowExpired = Boolean(
    visibleDetail
    && providerReplyWindowMs !== undefined
    && (!Number.isFinite(providerReplyDeadline) || Date.now() > providerReplyDeadline),
  );

  const setDirty = (value: boolean) => {
    draftDirtyRef.current = value;
    setDraftDirty(value);
    onDraftDirtyChange?.(value);
  };

  useEffect(() => {
    const nextId = visibleDetail?.id ?? null;
    const changedDetail = nextId !== activeDetailIdRef.current;
    if (visibleDetail && (changedDetail || !draftDirtyRef.current)) {
      // La recomendación debe ser una ayuda explícita, no un borrador implícito. En un caso ya
      // respondido, `responseText` es lo que se envió: el compositor queda vacío para seguir
      // escribiendo, nunca con el mensaje anterior listo para mandarse dos veces.
      setDraftText(detailIsClosed(visibleDetail) ? "" : visibleDetail.responseText || "");
      setDirty(false);
    } else if (!visibleDetail && !draftDirtyRef.current) {
      setDraftText("");
      setDirty(false);
    }
    if (changedDetail) {
      setStatusAction(null);
      setReasonCode("");
      setReasonNote("");
      setAttachment(null);
      setUploadError(null);
      setQuoteCustomer(false);
    }
    activeDetailIdRef.current = nextId;
  }, [aiRecommendation, visibleDetail?.id, visibleDetail?.responseText, visibleDetail?.version]);

  const confirmDiscardDraft = async (): Promise<boolean> => {
    if (!draftDirtyRef.current) return true;
    return confirmAction({
      title: "¿Descartar la respuesta sin guardar?",
      message: "Hay una respuesta sin guardar. Si cambias de selección, se descarta.",
      confirmLabel: "Descartar y cambiar",
      cancelLabel: "Seguir editando",
      tone: "danger",
    });
  };

  const requestAccountChange = async (accountId: string) => {
    if (accountId === "mine") {
      if (combined || !onSelectMine || !(await confirmDiscardDraft())) return;
      setDirty(false);
      void onSelectMine();
      return;
    }
    const account = accounts.find((item) => item.id === accountId);
    if (!account || account.id === selectedAccountId || !(await confirmDiscardDraft())) return;
    setDirty(false);
    void onSelectAccount(account);
  };

  const requestInteractionChange = async (interaction: Interaction) => {
    if (interaction.id === selectedInteractionId || isSaving || !(await confirmDiscardDraft())) return;
    setDirty(false);
    void onSelectInteraction(interaction);
  };

  const requestEntryChange = async (entry: ManualInboxEntry) => {
    if (entry.postKey && entry.postKey === selectedPostKey) return;
    if (!entry.postKey && entry.target.id === selectedInteractionId) return;
    if (isSaving || !(await confirmDiscardDraft())) return;
    setDirty(false);
    if (entry.postSummary && onSelectPost) {
      void onSelectPost(entry.postSummary);
      return;
    }
    void onSelectInteraction(entry.target);
  };

  // Atajos de los chats, iguales a los del panel del caso (lista completa con «?»): J/K pasan a la
  // conversación o publicación siguiente/anterior de la lista y R lleva al campo de respuesta.
  const shortcutsRef = useRef({ entries, requestEntryChange, selectedInteractionId, selectedPostKey, selectedContactKey });
  shortcutsRef.current = { entries, requestEntryChange, selectedInteractionId, selectedPostKey, selectedContactKey };
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (isTypingTarget(event.target) || modalIsOpen()) return;
      const key = event.key.toLowerCase();
      if (key === "r") {
        if (!draftRef.current || draftRef.current.disabled) return;
        event.preventDefault();
        draftRef.current.focus();
        return;
      }
      if (key !== "j" && key !== "k") return;
      const state = shortcutsRef.current;
      if (!state.entries.length) return;
      const current = state.entries.findIndex((entry) => entry.items.some((interaction) => interaction.id === state.selectedInteractionId)
        || Boolean(entry.postKey && state.selectedPostKey && entry.postKey === state.selectedPostKey)
        || Boolean(!entry.postId && state.selectedContactKey && entry.items.some((interaction) => interaction.contactKey === state.selectedContactKey)));
      const next = current < 0 ? 0 : current + (key === "j" ? 1 : -1);
      const entry = state.entries[next];
      if (!entry) return;
      event.preventDefault();
      void state.requestEntryChange(entry);
      document.getElementById(`manual-entry-${next}`)?.scrollIntoView({ block: "nearest" });
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const rememberFilters = (next: ChatFilters) => {
    setFilters(next);
    saveChatFilters(scopeKey, next);
  };

  const requestSurfaceChange = async (surfaceId: ManualSurfaceId) => {
    if (surfaceId === activeSurfaceId || !(await confirmDiscardDraft())) return;
    setDirty(false);
    setActiveSurfaceId(surfaceId);
    rememberFilters({ ...filters, surface: surfaceId });
  };

  /** Cambios del menú «Filtros»: cambiar de red puede ocultar el chat abierto, así que pide confirmar el borrador. */
  const requestFiltersChange = async (next: ChatFilters) => {
    if (next.surface !== activeSurfaceId) {
      if (!(await confirmDiscardDraft())) return;
      setDirty(false);
      setActiveSurfaceId(next.surface as ManualSurfaceId);
    }
    rememberFilters(next);
  };

  const requestClearSelection = async () => {
    if (!onClearSelection || isSaving || !(await confirmDiscardDraft())) return;
    setDirty(false);
    onClearSelection();
  };

  /** Quita el "escribiendo…" que se le mostró al cliente, si se mostró. */
  const stopTyping = () => {
    const sent = typingSent.current;
    typingSent.current = null;
    if (sent && onTyping) onTyping(sent.detail, "paused");
  };

  const updateDraft = (value: string) => {
    setDraftText(value);
    setDirty(true);
    if (!onTyping || !visibleDetail || visibleDetail.platform !== "whatsapp" || isTalkChat || !canWrite) return;
    if (!value.trim()) {
      stopTyping();
      return;
    }
    // Una señal cada pocos segundos mientras se escribe; el worker la apaga sola si se deja de escribir.
    const last = typingSent.current;
    if (last && last.detail.id === visibleDetail.id && Date.now() - last.at < 4_000) return;
    typingSent.current = { detail: visibleDetail, at: Date.now() };
    onTyping(visibleDetail, "composing");
  };

  // El orbe puede escribir en este compositor (nunca enviar) mientras se puede responder aquí.
  const draftTextRef = useRef(draftText);
  draftTextRef.current = draftText;
  const updateDraftRef = useRef(updateDraft);
  updateDraftRef.current = updateDraft;
  const orbCanWrite = Boolean(visibleDetail && visibleDetail.direction === "inbound" && canWrite && !composerLocked);
  useEffect(() => {
    if (!orbCanWrite || !visibleDetail) return undefined;
    return registerComposer({
      interactionId: visibleDetail.id,
      accountId: visibleDetail.accountId,
      customerName: visibleDetail.customerName,
      getText: () => draftTextRef.current,
      setText: (text) => updateDraftRef.current(text.slice(0, 10_000)),
      focus: () => draftRef.current?.focus({ preventScroll: true }),
    });
  }, [orbCanWrite, visibleDetail?.id, visibleDetail?.accountId, visibleDetail?.customerName]);

  /** Inserta el emoji donde está el cursor (o reemplaza lo seleccionado) y deja el cursor después. */
  const insertEmoji = (emoji: string) => {
    const field = draftRef.current;
    const start = field?.selectionStart ?? draftText.length;
    const end = field?.selectionEnd ?? draftText.length;
    const next = `${draftText.slice(0, start)}${emoji}${draftText.slice(end)}`;
    if (next.length > 10_000) return;
    updateDraft(next);
    const caret = start + emoji.length;
    requestAnimationFrame(() => {
      field?.focus({ preventScroll: true });
      field?.setSelectionRange(caret, caret);
    });
  };

  const sendDisabled = !visibleDetail
    || !canWrite
    || isSaving
    || composerLocked
    || deliveryBlocksSend
    || !selectedCommentIsOpen
    || visibleDetail.direction !== "inbound"
    || isUploading
    // En WhatsApp un archivo solo (sin texto) también es un mensaje.
    || (!draftText.trim() && !attachment);
  /**
   * Envía lo escrito (botón o Ctrl/Cmd + Enter). Como en un chat, la confirmación aparece solo
   * la primera vez que se escribe en cada conversación durante la sesión del navegador; los
   * mensajes siguientes a esa misma persona salen directo (cada envío sigue auditado).
   */
  const sendFromComposer = async () => {
    if (!visibleDetail || sendDisabled) return;
    const text = draftText.trim();
    const conversation = visibleDetail.contactKey || `${visibleDetail.accountId}|${visibleDetail.customerHandle}`;
    if (!confirmedConversations.current.has(conversation)) {
      const confirmed = await confirmAction({
        title: `¿Enviar mensajes a ${visibleDetail.customerName}?`,
        message: "Se envían a esta conversación y cada envío queda auditado. Mientras tengas la sesión abierta, los siguientes mensajes a esta persona saldrán sin volver a preguntar.",
        confirmLabel: "Enviar",
      });
      if (!confirmed) return;
    }
    const whatsappOptions = visibleDetail.platform === "whatsapp" && (attachment || quoteCustomer)
      ? { ...(attachment ? { attachmentKey: attachment.key } : {}), ...(quoteCustomer ? { quote: true } : {}) }
      : undefined;
    // Al enviar, el worker ya muestra su propio "escribiendo…" antes de mandar el mensaje.
    typingSent.current = null;
    const sent = await onSendReply(visibleDetail, text, whatsappOptions);
    if (sent) {
      rememberConfirmedConversation(conversation);
      // Como en un chat: el cuadro queda vacío y listo para el siguiente mensaje.
      setDraftText("");
      setDirty(false);
      setAttachment(null);
      setQuoteCustomer(false);
    }
  };

  const pickAttachment = async (file: File | undefined) => {
    if (!file || !visibleDetail || !onUploadAttachment) return;
    if (file.size > 16 * 1024 * 1024) {
      setUploadError("El archivo supera los 16 MB.");
      return;
    }
    setUploading(true);
    setUploadError(null);
    try {
      setAttachment(await onUploadAttachment(visibleDetail, file));
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "No se pudo subir el archivo.");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const openStatusAction = (action: StatusAction) => {
    const options = statusReasons[action];
    setStatusAction(action);
    setReasonCode(options[0]?.code || "");
    setReasonNote("");
  };

  // Al abrir Resolver/Escalar, el formulario aparece al final del compositor: se lleva a la vista
  // (en pantallas bajas quedaba debajo del borde) y se enfoca el motivo.
  useEffect(() => {
    if (!statusAction) return;
    const form = statusFormRef.current;
    form?.scrollIntoView({ block: "nearest" });
    form?.querySelector<HTMLSelectElement>("select")?.focus({ preventScroll: true });
  }, [statusAction]);

  const statusOptions = statusAction ? statusReasons[statusAction] : [];
  const selectedReason = statusOptions.find((option) => option.code === reasonCode);

  // Cuentas ordenadas por casos en plazo (lo urgente primero), luego por pendientes y nombre.
  const accountOptions = [...accounts]
    .map((account) => ({ account, inWindow: pendingCounts?.[account.id]?.inWindow ?? 0, total: pendingCounts?.[account.id]?.total ?? 0 }))
    .sort((left, right) => right.inWindow - left.inWindow || right.total - left.total || left.account.name.localeCompare(right.account.name, "es"));
  // Selector con búsqueda (variante detallada): número verde = por responder en plazo; aparte, los vencidos.
  const accountInWindowCounts = Object.fromEntries(accountOptions.map(({ account, inWindow }) => [account.id, inWindow]));
  const accountExpiredCounts = pendingCounts
    ? Object.fromEntries(accountOptions.map(({ account, inWindow, total }) => [account.id, Math.max(0, total - inWindow)]))
    : undefined;
  const whatsappSurface = accounts.length > 0 && accounts.every((account) => account.channels.every((channel) => channel.platform === "whatsapp"));
  const pickerNoun = surfaceKind === "comment" ? "comentarios" : "mensajes";
  const pickerWindow = surfaceKind === "comment" ? "24 horas" : "7 días";

  const header = (
      <header className={`manual-inbox-header${topbarSlot ? " manual-inbox-header--topbar" : ""}`}>
        {/* El título ya está en la barra superior: aquí queda solo para lectores de pantalla
            (pedido del usuario, noviembre 2026: el encabezado repetido le quitaba espacio al chat). */}
        <div className="manual-inbox-header__copy sr-only">
          <h1 id="manual-inbox-title">
            {heading?.title ?? (surfaceKind === "dm" ? "Mensajes directos"
              : surfaceKind === "comment" ? "Comentarios"
                : "Gestión manual")}
          </h1>
          <span>
            {heading?.description ?? (surfaceKind === "dm"
              ? "Mensajes privados de Instagram y Facebook, por persona y con su historial completo."
              : surfaceKind === "comment"
                ? "Comentarios y reseñas de Instagram, Facebook y otras redes, agrupados por publicación."
                : "Revisa el contexto completo y confirma cada respuesta antes de enviarla.")}
          </span>
        </div>
        <div className="manual-inbox-account-picker">
          <AccountFilter
            accounts={accounts}
            value={selectedAccountId ?? ""}
            onChange={(id) => requestAccountChange(id)}
            inWindowCounts={accountInWindowCounts}
            expiredCounts={accountExpiredCounts}
            variant="detailed"
            pickMine={accounts.length > 1}
            mineOption={Boolean(onSelectMine)}
            mineTotal={myAccountTotal}
            countLabel={`Personas con ${pickerNoun} por responder dentro del plazo`}
            countCaption="por responder"
            intro={
              <>
                Elige la cuenta que vas a atender{onSelectMine ? <> (o «Mis cuentas» para ver juntas las que marcaste)</> : null}. El <span className="account-filter__intro-pill">número</span> cuenta las personas con {pickerNoun} por responder
                {whatsappSurface ? " dentro del plazo de gestión (7 días)" : ` dentro del plazo de Meta (${pickerWindow})`}; los vencidos ya están fuera de plazo.
              </>
            }
            hideAll
            sortByCount
            disabled={accounts.length === 0 || isSaving}
            label="Cuenta"
          />
          {hasScope && onRefreshAccounts && canRefresh ? (
            <button
              className="manual-inbox-refresh"
              type="button"
              onClick={() => void onRefreshAccounts(scopeAccounts)}
              disabled={!canRefresh || isRefreshing || isSaving}
              aria-busy={isRefreshing}
              title={!canRefresh ? "Requiere permisos de operación" : combined
                ? "Leer ahora los mensajes nuevos de tus cuentas (se hace solo, una cuenta por vez)"
                : "Leer ahora los mensajes nuevos de esta cuenta (se hace solo cada 15 s)"}
            >
              {isRefreshing ? <BusyOrb /> : <ArrowClockwise size={17} weight="bold" aria-hidden="true" />}
              {isRefreshing ? "Actualizando" : combined ? "Actualizar cuentas" : "Actualizar cuenta"}
            </button>
          ) : null}
          <div className="manual-inbox-refresh-status" aria-live="polite">
            {/* Sin «En vivo · revisado hh:mm:ss» (pedido del usuario, diciembre 2026): la lectura cada 15 s
                sigue igual; solo se avisa si falla. */}
            {refreshIssue ? <small className="is-warning"><WarningCircle size={14} weight="fill" aria-hidden="true" />{refreshIssue}</small> : null}
          </div>
          {headerActions}
        </div>
        {hasScope ? (
            <nav className="manual-inbox-surfaces" aria-label="Superficies de atención" role="tablist">
              {surfaceTabs.map((tab, index) => {
                const tabDomId = `manual-inbox-tab-${tab.id.replace(":", "-")}`;
                return (
                  <button
                    id={tabDomId}
                    className={`manual-inbox-surface${tab.id === activeSurfaceId ? " is-active" : ""}`}
                    type="button"
                    role="tab"
                    aria-selected={tab.id === activeSurfaceId}
                    aria-controls="manual-inbox-tabpanel"
                    tabIndex={tab.id === activeSurfaceId ? 0 : -1}
                    key={tab.id}
                    title={`${tab.label} · ${tab.count} en total`}
                    onClick={() => requestSurfaceChange(tab.id)}
                    onKeyDown={(event) => {
                      const direction = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
                      const targetIndex = event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? surfaceTabs.length - 1
                          : direction
                            ? (index + direction + surfaceTabs.length) % surfaceTabs.length
                            : index;
                      if (!direction && event.key !== "Home" && event.key !== "End") return;
                      event.preventDefault();
                      const nextTab = surfaceTabs[targetIndex];
                      if (!nextTab) return;
                      requestSurfaceChange(nextTab.id);
                      document.getElementById(`manual-inbox-tab-${nextTab.id.replace(":", "-")}`)?.focus();
                    }}
                  >
                    {tab.platform ? (
                      <SocialPlatformIcon platform={tab.platform} size={16} weight="fill" aria-hidden="true" />
                    ) : (
                      <ChatCircleDots size={16} weight="duotone" aria-hidden="true" />
                    )}
                    {/* Sin número a la vista (revisión de diciembre 2026): era el total sin etiqueta y se
                        confundía con «por responder»; queda en el título. */}
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </nav>
        ) : null}
      </header>
  );

  return (
    <section className="manual-inbox-view" aria-labelledby="manual-inbox-title">
      {topbarSlot ? createPortal(header, topbarSlot) : header}
      {/* Mensajes | Comentarios bajo el título (pedido del usuario, diciembre 2026): la cuenta queda
          junto al título en la barra superior. */}
      {sectionSwitch ? (
        <div className="manual-inbox-sectionbar">
          <div className="manual-section-switch" role="group" aria-label="Mensajes o comentarios">
            {(["dm", "comment"] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={sectionSwitch.active === kind}
                title={kind === "dm" ? "Mensajes directos de Instagram y Facebook" : "Comentarios y reseñas, por publicación"}
                onClick={() => { if (sectionSwitch.active !== kind) sectionSwitch.onChange(kind); }}
                disabled={isSaving}
              >
                {kind === "dm" ? "Mensajes" : "Comentarios"}
                {sectionSwitch.counts[kind] ? <small aria-label={`${sectionSwitch.counts[kind]} por responder`}>{sectionSwitch.counts[kind]}</small> : null}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {!hasScope ? (
        <div className="manual-inbox-required-state">
          <Buildings size={34} weight="duotone" aria-hidden="true" />
          <strong>{accounts.length === 0 && emptyAccounts ? emptyAccounts.title : "Selecciona una cuenta para comenzar"}</strong>
          <p>{accounts.length === 0 && emptyAccounts
            ? emptyAccounts.detail
            : "La separación por cuenta evita mezclar conversaciones, marcas y destinos de respuesta."}</p>
        </div>
      ) : (
        <>

          <div
            id="manual-inbox-tabpanel"
            className={`manual-inbox-grid${selectedEntry || visibleDetail ? " has-selection" : ""}${listHidden && visibleDetail ? " is-list-hidden" : ""}`}
            role="tabpanel"
            aria-labelledby={`manual-inbox-tab-${activeTab.id.replace(":", "-")}`}
          >
            <aside className="manual-inbox-column manual-inbox-column--contacts" aria-label="Conversaciones de la cuenta">
              {selectedAccount && selectedAccount.health !== "healthy" ? (
                <p className={`manual-inbox-health manual-inbox-health--${selectedAccount.health} manual-inbox-health--banner`} role="status">
                  <strong>{selectedAccount.health === "attention" ? "La cuenta requiere atención." : "La cuenta está desconectada."}</strong>{" "}
                  {selectedAccount.healthDetail ? <span>{selectedAccount.healthDetail} </span> : null}
                  <span>Se reconecta en Clientes.</span>
                </p>
              ) : null}

              <div className="manual-inbox-contact-tools">
                <label className="manual-inbox-search">
                  <MagnifyingGlass size={16} aria-hidden="true" />
                  <span className="manual-inbox-sr-only">Buscar publicaciones, personas o mensajes</span>
                  <input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={activeTab.kind === "comment" ? "Buscar publicaciones" : "Buscar persona o mensaje"}
                    aria-label={activeTab.kind === "comment" ? "Buscar publicaciones" : "Buscar persona o mensaje"}
                  />
                </label>
                <ChatFiltersMenu
                  value={{ status: effectiveStatus, surface: activeSurfaceId, sort: sortOrder }}
                  onChange={(next) => void requestFiltersChange(next)}
                  networks={surfaceTabs.map((tab) => ({ id: tab.id, label: tab.label, platform: tab.platform, count: tab.count }))}
                  showUnread={hasWhatsAppChats}
                  unreadCount={unreadChats}
                  posts={isCommentSurface}
                />
              </div>

              <div className="manual-inbox-contact-list" aria-busy={isLoadingPosts && isCommentSurface}>
                {isLoadingPosts && isCommentSurface ? (
                  <div className="manual-inbox-loading" role="status">
                    <ThinkingOrb size="lg" className="loading-orb" label="" />
                    <strong>Cargando publicaciones</strong>
                    <p>Ordenaremos los posts del más nuevo al más antiguo.</p>
                  </div>
                ) : entries.map((entry, entryIndex) => {
                  const selected = entry.items.some((interaction) => interaction.id === selectedInteractionId)
                    || Boolean(entry.postKey && selectedPostKey && entry.postKey === selectedPostKey)
                    || Boolean(!entry.postId && selectedContactKey
                      && entry.items.some((interaction) => interaction.contactKey === selectedContactKey));
                  const postContext = entry.postSummary?.postContext ?? entry.target.postContext;
                  const postThumbnail = entry.postId ? safeThumbnailUrl(postContext?.thumbnailUrl) : undefined;
                  const entryTitle = entry.postId
                    ? postContext?.caption?.trim() || `Publicación ${entry.postId}`
                    : entry.target.customerName;
                  const entrySubtitle = entry.postId
                    ? `${countLabel(entry.messageCount, "comentario", "comentarios")} · ${countLabel(entry.participantCount ?? new Set(entry.items.map((item) => item.customerHandle)).size, "persona", "personas")}`
                    : visibleHandle(entry.target.customerHandle, entry.target.customerName);
                  const entryDateTime = entry.postId ? entry.postSortAt ?? entry.latest.receivedAt : entry.latest.receivedAt;
                  // Con «Mis cuentas» cada fila dice de qué marca es.
                  const entryAccount = combined ? accountById.get(entry.target.accountId) : undefined;
                  const entryDateLabel = entry.postId
                    ? `${entry.postSortSource === "published_at" ? "Publicado" : "Actividad"} ${formatDateTime(entryDateTime)}`
                    : entry.latest.receivedAtLabel;
                  return (
                    <button
                      id={`manual-entry-${entryIndex}`}
                      className={`manual-inbox-contact${entry.postId ? " is-post-card" : ""}${selected ? " is-selected" : ""}`}
                      type="button"
                      key={entry.key}
                      onClick={() => requestEntryChange(entry)}
                      disabled={isSaving}
                      aria-current={selected ? "true" : undefined}
                      aria-label={entry.postId
                        ? `${entryTitle}. ${countLabel(entry.pendingCount, "comentario", "comentarios")} sin responder de ${entry.messageCount}`
                        : undefined}
                      title={entry.postId && entry.postSortSource === "latest_comment_at"
                        ? "Metricool no entregó la fecha de publicación; ordenado por el comentario más reciente."
                        : undefined}
                    >
                      <span className={`manual-inbox-contact__avatar${entry.postId ? " is-post" : ""}`} aria-hidden="true">
                        {entry.postId ? (
                          <PostThumbnail url={postThumbnail} />
                        ) : (
                          <ProfileAvatar
                            url={entry.target.customerAvatarUrl}
                            initials={entry.target.customerName.slice(0, 2).toLocaleUpperCase("es-CL")}
                          />
                        )}
                      </span>
                      <span className="manual-inbox-contact__body">
                        <span className="manual-inbox-contact__topline">
                          <strong>{entryTitle}</strong>
                          <time dateTime={entryDateTime}>{entryDateLabel}</time>
                          {entry.unreadCount ? (
                            <span className="manual-inbox-unread" title={countLabel(entry.unreadCount, "mensaje sin leer", "mensajes sin leer")}>
                              <span aria-hidden="true">{entry.unreadCount > 99 ? "99+" : entry.unreadCount}</span>
                              <span className="manual-inbox-sr-only">{countLabel(entry.unreadCount, "mensaje sin leer", "mensajes sin leer")}</span>
                            </span>
                          ) : null}
                        </span>
                        {entryAccount ? (
                          <span className="manual-inbox-contact__brand" title={`Cuenta: ${entryAccount.name}`}>
                            <span className="manual-inbox-contact__brand-photo" aria-hidden="true">
                              <ProfileAvatar url={`/api/media/brand-picture/${entryAccount.brandId ?? entryAccount.id}`} initials={entryAccount.initials || entryAccount.name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join("")} />
                            </span>
                            <span><span className="manual-inbox-sr-only">Cuenta </span>{entryAccount.name}</span>
                          </span>
                        ) : null}
                        {entrySubtitle ? <small>{entrySubtitle}</small> : null}
                        <p>
                          {entry.postId
                            ? <b>{entry.latest.customerName}: </b>
                            : (entry.latest.conversationSummary?.latestDirection ?? entry.latest.direction) === "outbound" ? <b>Equipo: </b> : null}
                          <ContentContext text={entry.latest.preview} context={entry.latest.contentContext} transcript={entry.latest.voiceTranscript} compact />
                        </p>
                        {entry.postId ? <PostClassificationTags entry={entry} /> : <ClassificationTags interaction={entry.target} />}
                        <span className="manual-inbox-contact__meta">
                          <span>
                            <SocialPlatformIcon platform={entry.target.platform} size={14} weight="fill" aria-hidden="true" />
                            {entry.postId
                              ? platformLabel(entry.target.platform)
                              : <span className="manual-inbox-sr-only">{interactionKindLabel(entry.target.kind)} de {platformLabel(entry.target.platform)}</span>}
                          </span>
                          {/* En un post el total de comentarios ya está en la línea de arriba. */}
                          {/* En un chat basta el ícono de la red (la pestaña ya dice el tipo), el total solo si hay más de
                              uno y lo pendiente como número (diciembre 2026). */}
                          {entry.postId || entry.messageCount <= 1 ? null : <span>{countLabel(entry.messageCount, "mensaje", "mensajes")}</span>}
                          {entry.postId
                            ? <em>{entry.pendingCount} sin responder</em>
                            : entry.pendingCount ? (
                              <em className="manual-inbox-contact__pending" title={countLabel(entry.pendingCount, "mensaje por responder", "mensajes por responder")}>
                                <span aria-hidden="true">{entry.pendingCount}</span>
                                <span className="manual-inbox-sr-only">{countLabel(entry.pendingCount, "pendiente", "pendientes")}</span>
                              </em>
                            ) : null}
                          {entry.postSummary?.noisePendingCount ? (
                            <em className="manual-inbox-noise" title="Comentarios abiertos con texto repetido, el mismo texto desde varias cuentas, solo etiquetas o spam">
                              {entry.postSummary.noisePendingCount} posible spam
                            </em>
                          ) : null}
                        </span>
                      </span>
                    </button>
                  );
                })}
                {!isLoadingPosts && entries.length === 0 ? (
                  <div className="manual-inbox-empty">
                    <CheckCircle size={28} weight="duotone" aria-hidden="true" />
                    <strong>{isCommentSurface ? "No hay publicaciones para este filtro" : "No hay conversaciones para este filtro"}</strong>
                    <p>{isCommentSurface
                      ? "Prueba otra cuenta, otra búsqueda o cambia los filtros para ver también los posts sin pendientes."
                      : "Prueba otra búsqueda o cambia los filtros para ver también las respondidas."}</p>
                    {activeChatFilterCount({ status: effectiveStatus, surface: activeSurfaceId, sort: sortOrder }) ? (
                      <button
                        type="button"
                        className="manual-inbox-empty__clear"
                        onClick={() => void requestFiltersChange({ status: "all", surface: "all", sort: "recent" })}
                      >
                        Limpiar filtros
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </aside>

            <section className="manual-inbox-column manual-inbox-column--conversation" aria-label="Conversación y respuesta manual">
              {isLoadingDetail || (isCommentSurface && isLoadingPostComments) ? (
                <div className="manual-inbox-loading" role="status">
                  <ThinkingOrb size="lg" className="loading-orb" label="" />
                  <strong>{isCommentSurface ? "Cargando comentarios del post" : "Cargando conversación exacta"}</strong>
                  <p>{isCommentSurface
                    ? "Estamos reuniendo únicamente los comentarios abiertos de esta publicación."
                    : "Las acciones permanecen bloqueadas hasta validar el caso y su versión."}</p>
                </div>
              ) : visibleDetail ? (
                <>
                  <header className="manual-inbox-conversation-header">
                    {onClearSelection ? (
                      <button className="manual-inbox-mobile-back" type="button" onClick={requestClearSelection}>
                        <ArrowLeft size={16} weight="bold" aria-hidden="true" />
                        Volver
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="manual-inbox-list-toggle"
                      onClick={toggleListHidden}
                      aria-pressed={listHidden}
                      aria-label={listHidden ? "Mostrar la lista de chats" : "Ocultar la lista de chats"}
                      title={listHidden ? "Mostrar la lista de chats" : "Ocultar la lista para ver el chat más grande"}
                    >
                      <SidebarSimple size={18} weight={listHidden ? "fill" : "regular"} aria-hidden="true" />
                    </button>
                    <div className="manual-inbox-conversation-header__identity">
                      <span className={`manual-inbox-conversation-header__avatar${isCommentSurface && selectedPostThumbnail ? " has-media" : ""}`} aria-hidden="true">
                        {isCommentSurface
                          ? <PostThumbnail url={selectedPostThumbnail} />
                          : (
                            <ProfileAvatar
                              url={visibleDetail.customerAvatarUrl ?? selectedEntry?.target.customerAvatarUrl}
                              initials={visibleDetail.customerName.slice(0, 2).toLocaleUpperCase("es-CL")}
                            />
                          )}
                      </span>
                      {/* En comentarios el texto del post ya está en su tarjeta de la izquierda: aquí solo
                          cuántos quedan y en qué orden se atienden. */}
                      <div>
                        <strong aria-live={isCommentSurface ? "polite" : undefined}>{isCommentSurface
                          ? selectedPendingComments.length
                            ? `${selectedPendingComments.length} sin responder · ${countLabel(selectedCommentPeople.length, "persona", "personas")}`
                            : "Publicación al día"
                          : <CustomerProfileLink interaction={visibleDetail}>{visibleDetail.customerName}</CustomerProfileLink>}</strong>
                        <small>{isCommentSurface
                          ? [combined ? detailAccount?.name : null, platformLabel(visibleDetail.platform), selectedCommentPeople.some((person) => person.criticalCount) || sortOrder === "priority" ? "críticos primero" : "los más antiguos primero"].filter(Boolean).join(" · ")
                          : [visibleHandle(visibleDetail.customerHandle, visibleDetail.customerName), platformLabel(visibleDetail.platform), combined ? detailAccount?.name : null].filter(Boolean).join(" · ")}</small>
                      </div>
                    </div>
                    <div className="manual-inbox-conversation-header__actions">
                      {isCommentSurface ? (
                        <ManualOwnerChip
                          owners={[visibleDetail, ...selectedPendingComments].map((interaction) => interaction.assignedTo)}
                          currentUserId={currentUserId}
                          scope="post"
                        />
                      ) : (
                        // Estado, responsable y Asignarme en una sola pieza (diciembre 2026).
                        <span className="manual-inbox-case-chip" role="group" aria-label="Estado y responsable del chat">
                          <span className={`manual-inbox-status manual-inbox-status--${visibleDetail.status}`}>
                            {statusLabel(visibleDetail)}
                          </span>
                          <ManualOwnerChip owners={[visibleDetail.assignedTo]} currentUserId={currentUserId} scope="chat" />
                          <button
                            type="button"
                            className="manual-inbox-case-chip__assign"
                            onClick={() => void onChangeAssignment(visibleDetail)}
                            disabled={!canWrite || isSaving || caseClosed}
                          >
                            {visibleDetail.assignedTo ? "Liberar" : "Asignarme"}
                          </button>
                        </span>
                      )}
                      <ConversationSummaryButton interactionId={visibleDetail.id} accountId={visibleDetail.accountId} iconOnly />
                      {isCommentSurface ? (
                        <>
                          {canDiscardNoise && onDiscardNoise && selectedEntry?.postKey && selectedNoiseCount ? (
                            <button
                              type="button"
                              className="manual-inbox-discard-noise"
                              disabled={isSaving}
                              onClick={() => void onDiscardNoise({ accountId: selectedEntry.target.accountId, type: "comment", postKey: selectedEntry.postKey })}
                              title="Cierra como spam los comentarios señalados de esta publicación; no borra nada en la red"
                            >
                              Descartar spam ({selectedNoiseCount})
                            </button>
                          ) : null}
                          {selectedPermalink ? (
                            <a
                              className="manual-inbox-post-link"
                              href={selectedPermalink}
                              target="_blank"
                              rel="noopener noreferrer"
                              referrerPolicy="no-referrer"
                              title={selectedContext?.publishedAt ? `Publicado ${formatDateTime(selectedContext.publishedAt)}` : "Abre la publicación en la red social"}
                            >
                              <ArrowSquareOut size={15} weight="bold" aria-hidden="true" />
                              Abrir publicación
                            </a>
                          ) : null}
                        </>
                      ) : null}
                      {onOpenFullDetail ? (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!(await confirmDiscardDraft())) return;
                            setDirty(false);
                            void onOpenFullDetail(visibleDetail);
                          }}
                          disabled={isSaving}
                        >
                          <ArrowSquareOut size={15} weight="bold" aria-hidden="true" />
                          Detalle completo
                        </button>
                      ) : null}
                    </div>
                  </header>

                  {/* La tarjeta con el texto del post solo queda donde no hay lista de publicaciones
                      (un comentario abierto desde DMs); en Gestión comentarios ya está a la izquierda. */}
                  {!isCommentSurface && selectedContext && (visibleDetail.kind === "comment" || selectedListInteraction?.kind === "comment") ? (
                    <PostPreview context={selectedContext} />
                  ) : null}

                  {isCommentSurface && selectedEntry ? (
                    <section className="manual-inbox-exact-comments" aria-label="Comentarios sin responder de la publicación">
                      {selectedPendingComments.length ? (
                        <ol ref={commentListRef} aria-label="Comentarios sin responder, por persona">
                          {selectedCommentPeople.map((person) => {
                            const author = person.comments[0]!;
                            const handle = author.customerHandle.replace(/^@/, "");
                            // El usuario solo se repite si dice algo distinto del nombre (no un ID numérico).
                            const showHandle = Boolean(handle)
                              && !/^\d+$/.test(handle)
                              && handle.toLocaleLowerCase("es-CL") !== author.customerName.replace(/^@/, "").toLocaleLowerCase("es-CL");
                            const active = person.comments.some((comment) => comment.id === visibleDetail.id);
                            return (
                              <li key={person.key} className={`manual-inbox-person${active ? " is-active" : ""}${person.criticalCount ? " is-critical" : ""}`}>
                                <div className="manual-inbox-person__header">
                                  <span className="manual-inbox-comment__avatar" aria-hidden="true">
                                    <ProfileAvatar url={author.customerAvatarUrl} initials={author.customerName.slice(0, 2).toLocaleUpperCase("es-CL")} />
                                  </span>
                                  <strong>{author.customerName}</strong>
                                  {showHandle ? <small className="manual-inbox-comment__handle">@{handle}</small> : null}
                                  {person.comments.length > 1 ? <small className="manual-inbox-person__count">{person.comments.length} comentarios</small> : null}
                                </div>
                                <ol aria-label={`Comentarios de ${author.customerName}`}>
                          {person.comments.map((interaction) => {
                            const selected = interaction.id === visibleDetail.id;
                            const owner = interaction.assignedTo
                              ? interaction.assignedTo.userId === currentUserId ? "Tú" : interaction.assignedTo.displayName
                              : undefined;
                            const flagged = interaction.status === "needs_review" || interaction.priority === "urgent";
                            const flagLabel = [
                              interaction.status === "needs_review" ? "Revisión humana" : null,
                              `prioridad ${priorityLabel(interaction.priority).toLocaleLowerCase("es-CL")}`,
                            ].filter(Boolean).join(" · ");
                            return (
                              <li key={interaction.id} className={onCommentAction && canWrite ? "has-actions" : undefined}>
                                {onCommentAction && canWrite ? (
                                  <CommentActionsMenu
                                    customerName={interaction.customerName}
                                    disabled={isSaving}
                                    onAction={(action) => void onCommentAction(interaction, action)}
                                  />
                                ) : null}
                                <button
                                  className={selected ? "is-selected" : ""}
                                  type="button"
                                  onClick={() => requestInteractionChange(interaction)}
                                  disabled={isSaving}
                                  aria-current={selected ? "true" : undefined}
                                  aria-label={`${interaction.customerName}${selected ? ", respondiendo" : ""}. ${flagLabel}${owner ? `. A cargo: ${owner}` : ""}`}
                                >
                                  <span className="manual-inbox-comment__body">
                                    <span className="manual-inbox-comment__topline">
                                      <span className="manual-inbox-comment__marks">
                                        {flagged ? (
                                          <span className="manual-inbox-comment__flag" title={flagLabel} aria-hidden="true">
                                            <UserFocus size={14} weight="fill" />
                                          </span>
                                        ) : null}
                                        {owner ? <span className="manual-inbox-comment__owner" title={`A cargo: ${owner}`} aria-hidden="true">{owner}</span> : null}
                                        <time dateTime={interaction.receivedAt}>{formatDateTime(interaction.receivedAt)}</time>
                                      </span>
                                    </span>
                                    <p><ContentContext text={interaction.preview} context={interaction.contentContext} transcript={interaction.voiceTranscript} compact /></p>
                                    <ClassificationTags interaction={interaction} />
                                    {interaction.commentDm?.text ? (
                                      <small className={`manual-inbox-message__ai${interaction.commentDm.practice ? " is-practice" : ""}`} title={interaction.commentDm.text}>
                                        {interaction.commentDm.practice ? "IA en práctica · le escribiría por privado" : "La IA le respondió por privado"}
                                      </small>
                                    ) : interaction.commentDm?.skippedReason ? (
                                      <small className="manual-inbox-message__ai is-handoff">La IA no respondió por privado: {interaction.commentDm.skippedReason}</small>
                                    ) : null}
                                    {interaction.noise ? (
                                      <small className={`manual-inbox-comment__noise manual-inbox-comment__noise--${interaction.noise.origen}`}>
                                        {interaction.noise.origen === "ia" ? interaction.noise.label : `Posible spam · ${interaction.noise.label.charAt(0).toLowerCase()}${interaction.noise.label.slice(1)}`}
                                      </small>
                                    ) : null}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                                </ol>
                              </li>
                            );
                          })}
                        </ol>
                      ) : (
                        <div className="manual-inbox-comments-empty" role="status">
                          <CheckCircle size={25} weight="duotone" aria-hidden="true" />
                          <strong>Esta publicación está al día</strong>
                          <p>No quedan comentarios abiertos por responder.</p>
                        </div>
                      )}
                    </section>
                  ) : null}

                  {!isCommentSurface ? (
                    <section className="manual-inbox-timeline" aria-label="Historial del chat">
                    <header>
                      <div>
                        <ChatCenteredText size={18} weight="duotone" aria-hidden="true" />
                        <strong>Historial del chat</strong>
                      </div>
                      <span className="manual-inbox-timeline__meta">
                        {isTalkChat ? <small className="manual-inbox-talk-badge" title="Chat de una subcuenta de WiWO Talk">WiWO Talk</small> : null}
                        {onLoadOlderMessages && visibleDetail.platform === "whatsapp" && !isTalkChat ? (
                          <button
                            className="manual-inbox-load-older"
                            type="button"
                            onClick={() => void onLoadOlderMessages(visibleDetail)}
                            disabled={isLoadingOlderMessages}
                            title="Pide al teléfono los mensajes anteriores de este chat. Llegan como historial: no cuentan como casos."
                          >
                            {isLoadingOlderMessages ? <BusyOrb size="xs" /> : <ArrowCounterClockwise size={14} weight="bold" aria-hidden="true" />}
                            Cargar anteriores
                          </button>
                        ) : null}
                        <small title={`Caso ${visibleDetail.id}`}>{timeline.length} mensajes</small>
                      </span>
                    </header>
                    <ol ref={timelineListRef}>
                      {timeline.map((message) => (
                        <li
                          className={`manual-inbox-message manual-inbox-message--${message.direction}${message.id === visibleDetail.id ? ` is-target${markTarget ? " is-target-marked" : ""}` : ""}`}
                          key={message.id}
                        >
                          <div>
                            <strong>
                              {message.direction === "inbound"
                                ? visibleDetail.customerName
                                : message.whatsapp?.sentBy
                                  ? `${message.whatsapp.sentBy} · ${detailAccount?.name ?? ""}`
                                  : `${detailAccount?.name ?? "Cuenta"} · Equipo`}
                            </strong>
                            <time dateTime={message.createdAt}>
                              {formatDateTime(message.createdAt)}{message.whatsapp?.edited ? " · editado" : ""}
                            </time>
                          </div>
                          {message.whatsapp?.quotedText ? (
                            <blockquote className="manual-inbox-message__quote">{message.whatsapp.quotedText}</blockquote>
                          ) : null}
                          <ContentContext text={message.text} context={message.contentContext} transcript={message.voiceTranscript} />
                          {message.whatsapp?.deleted ? (
                            <small className="manual-inbox-message__deleted">El cliente borró este mensaje en WhatsApp.</small>
                          ) : null}
                          {message.whatsapp?.reactions?.length ? (
                            <span className="manual-inbox-message__reactions">
                              {message.whatsapp.reactions.map((reaction) => (
                                <span key={`${reaction.fromMe}-${reaction.emoji}`} title={reaction.fromMe ? "Reacción de la cuenta" : "Reacción del cliente"}>
                                  {reaction.emoji}
                                </span>
                              ))}
                            </span>
                          ) : null}
                          {message.direction === "outbound" && message.whatsapp?.status ? (
                            <small className={`manual-inbox-message__ticks manual-inbox-message__ticks--${message.whatsapp.status}`}>
                              {WHATSAPP_STATUS_LABEL[message.whatsapp.status]}
                            </small>
                          ) : null}
                          {message.direction === "inbound" && message.respondedBy ? (
                            <small className="manual-inbox-message__responder">Respondió {message.respondedBy}</small>
                          ) : null}
                          {/* Lo que hizo el asistente IA de la marca con este mensaje del cliente. */}
                          {message.aiAgent?.repliedBy ? (
                            <small className="manual-inbox-message__ai">Respondió la IA · {message.aiAgent.repliedBy}{message.aiAgent.automationName ? ` · automatización «${message.aiAgent.automationName}»` : ""}</small>
                          ) : null}
                          {message.aiAgent?.handoffReason && !message.aiAgent.practiceText ? (
                            <small className="manual-inbox-message__ai is-handoff">La IA lo pasó a una persona: {message.aiAgent.handoffReason}</small>
                          ) : null}
                          {message.aiAgent?.practiceText ? (
                            <small className="manual-inbox-message__ai is-practice">
                              <strong>IA en práctica{message.aiAgent.automationName ? ` · automatización «${message.aiAgent.automationName}»` : ""}{message.aiAgent.handoffReason ? ` · la pasaría a una persona (${message.aiAgent.handoffReason})` : ""}:</strong> {message.aiAgent.practiceText}
                            </small>
                          ) : null}
                          {message.id === visibleDetail.id && markTarget ? <small>Respondes a este mensaje</small> : null}
                        </li>
                      ))}
                    </ol>
                    <p className="manual-inbox-typing" aria-live="polite">
                      {customerPresence ? (
                        <>
                          <span className="manual-inbox-typing__dots" aria-hidden="true"><i /><i /><i /></span>
                          {visibleDetail.customerName} {customerPresence === "recording" ? "está grabando un audio…" : "está escribiendo…"}
                        </>
                      ) : null}
                    </p>
                    </section>
                  ) : null}

                  <section className={`manual-inbox-composer${isCommentSurface ? " manual-inbox-composer--comment" : ""}`} aria-label="Compositor de respuesta humana">
                    {isCommentSurface ? (
                      // Estado y asignación son del comentario que se responde (no del post): viven aquí,
                      // junto a quién se responde, y la acción queda ligada a su ID y versión.
                      <div className="manual-inbox-reply-target manual-inbox-reply-target--comment" aria-live="polite">
                        <span className="manual-inbox-reply-target__avatar" aria-hidden="true">
                          <ProfileAvatar url={visibleDetail.customerAvatarUrl} initials={visibleDetail.customerName.replace(/^@/, "").slice(0, 2).toLocaleUpperCase("es-CL")} />
                        </span>
                        <span className="manual-inbox-reply-target__who">
                          Respondiendo a <strong><CustomerProfileLink interaction={visibleDetail}>{visibleDetail.customerName}</CustomerProfileLink></strong>
                        </span>
                        <span className={`manual-inbox-status manual-inbox-status--${visibleDetail.status}`}>
                          {statusLabel(visibleDetail)}
                        </span>
                        <button
                          type="button"
                          className="manual-inbox-reply-target__assign"
                          onClick={() => void onChangeAssignment(visibleDetail)}
                          disabled={!canWrite || isSaving || caseClosed}
                        >
                          <UserPlus size={14} weight="bold" aria-hidden="true" />
                          {visibleDetail.assignedTo ? "Liberar" : "Asignarme"}
                        </button>
                        <span className="manual-inbox-reply-target__quote">
                          <ContentContext text={visibleDetail.text} context={visibleDetail.contentContext} transcript={visibleDetail.voiceTranscript} compact />
                        </span>
                      </div>
                    ) : null}
                    {/* Compacta: una línea de etiqueta y una de texto, para no quitarle alto al historial. */}
                    <AiReplySuggestion
                      variant="compact"
                      interactionId={visibleDetail.id}
                      accountId={visibleDetail.accountId}
                      active={!caseClosed && visibleDetail.direction === "inbound"}
                      ruleText={aiRecommendation}
                      ruleGrounded={visibleDetail.automation?.knowledge.status === "approved"}
                      ruleSourceCount={visibleDetail.automation?.knowledge.sourceIds.length ?? 0}
                      disabled={!canWrite || isSaving}
                      onUse={updateDraft}
                      composerText={() => draftText}
                    />

                    {isCommentSurface ? (
                      <div className="manual-inbox-composer__heading">
                        <label htmlFor="manual-inbox-draft">Respuesta pública</label>
                        <small>Se publica bajo el comentario de {visibleDetail.customerName}: cualquiera puede verla.</small>
                      </div>
                    ) : (
                      <label htmlFor="manual-inbox-draft">Respuesta personal</label>
                    )}
                    {deliveryBlocksSend ? (
                      <p className="manual-inbox-delivery-warning" role="alert">
                        <WarningCircle size={16} weight="duotone" aria-hidden="true" />
                        Ya existe una entrega {latestDelivery?.status === "uncertain" ? "sin confirmar" : "en curso"}. Verifícala antes de intentar otra respuesta.
                      </p>
                    ) : providerReplyWindowExpired ? (
                      <p className="manual-inbox-deadline-warning">
                        <WarningCircle size={16} weight="duotone" aria-hidden="true" />
                        Fuera del plazo recomendado de Meta. Puedes intentar responder manualmente, pero la plataforma podría rechazar la entrega.
                      </p>
                    ) : null}
                    {!isDraftDirty && draftText.trim() && !detailIsClosed(visibleDetail) && draftText === (visibleDetail.responseText ?? "") ? (
                      <p className="manual-inbox-saved-draft">Borrador guardado del caso: revísalo o reemplázalo antes de enviar.</p>
                    ) : null}
                    <div className="manual-inbox-composer__field">
                    <textarea
                      ref={draftRef}
                      id="manual-inbox-draft"
                      value={draftText}
                      onChange={(event) => updateDraft(event.target.value)}
                      onKeyDown={(event) => {
                        // Ctrl/Cmd + Enter envía (con la misma confirmación); Enter solo, salto de línea.
                        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                          event.preventDefault();
                          void sendFromComposer();
                        }
                      }}
                      rows={3}
                      maxLength={10_000}
                      disabled={!canWrite || isSaving || composerLocked}
                      placeholder={followUpOpen
                        ? "Escribe otro mensaje para esta conversación (Ctrl + Enter para enviar)"
                        : isCommentSurface
                          ? `Escribe la respuesta a ${visibleDetail.customerName} (Ctrl + Enter para enviar)`
                          : "Escribe una respuesta humana para este caso"}
                    />
                    {visibleDetail.direction === "inbound" ? (
                      <ApprovedRepliesPicker
                        interactionId={visibleDetail.id}
                        onPick={insertEmoji}
                        disabled={!canWrite || isSaving || composerLocked}
                      />
                    ) : null}
                    <EmojiPicker onPick={insertEmoji} disabled={!canWrite || isSaving || composerLocked} />
                    {isCommentSurface ? (
                      <small className={`manual-inbox-composer__count${draftText.length > 350 ? " is-long" : ""}`} aria-live="polite" title="Una respuesta pública se lee mejor corta: hasta unos 350 caracteres">
                        {draftText.length} / 350
                      </small>
                    ) : null}
                    </div>
                    {visibleDetail.platform === "whatsapp" && onUploadAttachment && !isTalkChat ? (
                      <div className="manual-inbox-whatsapp-tools">
                        <input
                          ref={fileInputRef}
                          type="file"
                          hidden
                          accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,audio/ogg,audio/mpeg,audio/mp4,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv"
                          onChange={(event) => void pickAttachment(event.target.files?.[0])}
                        />
                        {attachment ? (
                          <span className="manual-inbox-attachment">
                            <Paperclip size={14} weight="bold" aria-hidden="true" />
                            <span>{attachment.fileName ?? "Archivo adjunto"}</span>
                            <button type="button" aria-label="Quitar el adjunto" onClick={() => setAttachment(null)} disabled={isSaving}>
                              <X size={12} weight="bold" aria-hidden="true" />
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="manual-inbox-tool"
                            onClick={() => fileInputRef.current?.click()}
                            disabled={!canWrite || isSaving || composerLocked || isUploading}
                            title="Foto, video, audio o documento, hasta 16 MB"
                          >
                            {isUploading ? <BusyOrb size="xs" /> : <Paperclip size={14} weight="bold" aria-hidden="true" />}
                            {isUploading ? "Subiendo…" : "Adjuntar"}
                          </button>
                        )}
                        <label className="manual-inbox-tool manual-inbox-tool--check">
                          <input
                            type="checkbox"
                            checked={quoteCustomer}
                            onChange={(event) => setQuoteCustomer(event.target.checked)}
                            disabled={!canWrite || isSaving || composerLocked}
                          />
                          Citar su mensaje
                        </label>
                        {uploadError ? <small className="is-warning" role="alert">{uploadError}</small> : null}
                      </div>
                    ) : null}
                    {/* Solo avisa cuando hay algo sin guardar; el estado "sincronizado" no aporta. */}
                    <small className={`manual-inbox-draft-state${isDraftDirty ? " is-dirty" : ""}`} aria-live="polite">
                      {isDraftDirty ? "Cambios locales sin guardar; se pedirá confirmación antes de cambiar de caso." : ""}
                    </small>

                    {/* Un chat no se muestra «cerrado»: solo un comentario ya respondido lo dice. */}
                    {caseClosed && !followUpOpen ? (
                      <p className="manual-inbox-closed-note">Este comentario ya fue respondido.</p>
                    ) : null}

                    <div className="manual-inbox-composer__actions">
                      {/* A la vista solo Enviar y Resolver; lo demás en «Más» (diciembre 2026). */}
                      <ChatMoreMenu
                        badge={visibleDetail.internalNotes?.length || undefined}
                        badgeLabel={countLabel(visibleDetail.internalNotes?.length ?? 0, "nota interna", "notas internas")}
                      >
                        {(close) => (
                          <>
                            <button
                              type="button"
                              className="chat-more__item"
                              onClick={() => {
                                close();
                                openStatusAction("escalated");
                              }}
                              disabled={!canWrite || isSaving || caseClosed}
                            >
                              <UserFocus size={16} weight="bold" aria-hidden="true" />
                              Escalar
                            </button>
                            <button
                              type="button"
                              className="chat-more__item"
                              onClick={async () => {
                                if (!draftText.trim()) return;
                                try {
                                  await onSaveDraft(visibleDetail, draftText.trim());
                                  setDirty(false);
                                  close();
                                } catch {
                                  // El callback superior comunica el error; se conserva el texto local.
                                }
                              }}
                              disabled={!canWrite || isSaving || caseClosed || !draftText.trim()}
                            >
                              <NotePencil size={16} weight="bold" aria-hidden="true" />
                              Guardar borrador
                            </button>
                            {onAddInternalNote ? (
                              <InternalNotesButton detail={visibleDetail} onAdd={onAddInternalNote} disabled={isSaving} />
                            ) : null}
                            {visibleDetail.direction === "inbound" ? (
                              <div className="chat-more__field">
                                <span className="chat-more__label">Etiquetas del reporte</span>
                                <CaseTags compact detail={visibleDetail} disabled={isSaving} onChange={onChangeTags ? (tags) => onChangeTags(visibleDetail, tags) : undefined} />
                              </div>
                            ) : null}
                            {onChangeLevel && visibleDetail.direction === "inbound" ? (
                              <div className="chat-more__field">
                                <LevelSelect detail={visibleDetail} disabled={isSaving} onChange={(level) => void onChangeLevel(visibleDetail, level)} />
                              </div>
                            ) : null}
                          </>
                        )}
                      </ChatMoreMenu>
                      {/* «Resolver» volvió (pedido del usuario, noviembre 2026): cierra un caso que no
                          necesita respuesta con su motivo, que es lo que cuentan los Reportes. */}
                      <button
                        type="button"
                        onClick={() => openStatusAction("resolved")}
                        disabled={!canWrite || isSaving || caseClosed}
                      >
                        <CheckCircle size={16} weight="bold" aria-hidden="true" />
                        Resolver
                      </button>
                      <button
                        className="manual-inbox-composer__send"
                        type="button"
                        onClick={() => void sendFromComposer()}
                        disabled={sendDisabled}
                      >
                        <PaperPlaneTilt size={16} weight="bold" aria-hidden="true" />
                        Enviar
                      </button>
                    </div>

                    {statusAction ? (
                      <form
                        ref={statusFormRef}
                        className="manual-inbox-status-form"
                        onSubmit={async (event) => {
                          event.preventDefault();
                          if (!reasonCode || (selectedReason?.noteRequired && !reasonNote.trim())) return;
                          if (draftDirtyRef.current && !(await confirmAction({
                            title: "¿Cambiar el estado sin guardar la respuesta?",
                            message: "La respuesta local no está guardada y se descartará.",
                            confirmLabel: "Continuar",
                            cancelLabel: "Seguir editando",
                            tone: "danger",
                          }))) return;
                          const succeeded = statusAction === "resolved"
                            ? await onResolve(visibleDetail, reasonCode, reasonNote.trim() || undefined)
                            : await onEscalate(visibleDetail, reasonCode, reasonNote.trim() || undefined);
                          if (!succeeded) return;
                          setDirty(false);
                          setStatusAction(null);
                        }}
                      >
                        <header>
                          <strong>{statusAction === "resolved" ? "Resolver caso" : "Escalar caso"}</strong>
                          <button type="button" onClick={() => setStatusAction(null)} aria-label="Cancelar cambio de estado"><X size={15} weight="bold" aria-hidden="true" /></button>
                        </header>
                        {statusAction === "resolved" ? <p className="manual-inbox-status-form__hint">{resolveScopeHint(visibleDetail)}</p> : null}
                        <div className="manual-inbox-status-form__field">
                          <label htmlFor="manual-inbox-reason">Motivo</label>
                          <select id="manual-inbox-reason" value={reasonCode} onChange={(event) => setReasonCode(event.target.value)} required>
                            {statusOptions.map((option) => <option value={option.code} key={option.code}>{option.label}</option>)}
                          </select>
                        </div>
                        <div className="manual-inbox-status-form__field">
                          <label htmlFor="manual-inbox-reason-note">
                            Nota interna{selectedReason?.noteRequired ? "" : " (opcional)"}
                          </label>
                          <textarea
                            id="manual-inbox-reason-note"
                            value={reasonNote}
                            onChange={(event) => setReasonNote(event.target.value)}
                            rows={1}
                            maxLength={500}
                            required={selectedReason?.noteRequired}
                            placeholder={selectedReason?.noteRequired ? "Explica el motivo" : "Agrega contexto para el equipo"}
                          />
                        </div>
                        <button
                          className="manual-inbox-status-form__submit"
                          type="submit"
                          disabled={isSaving || !reasonCode || Boolean(selectedReason?.noteRequired && !reasonNote.trim())}
                        >
                          Confirmar
                        </button>
                      </form>
                    ) : null}
                  </section>
                </>
              ) : (
                <div className="manual-inbox-empty manual-inbox-empty--conversation">
                  {isCommentSurface && selectedPostKey && postCommentsError ? (
                    <>
                      <WarningCircle size={34} weight="duotone" aria-hidden="true" />
                      <strong>No se pudieron cargar los comentarios</strong>
                      <p>{postCommentsError}</p>
                      {onRetryPostComments ? <button type="button" onClick={onRetryPostComments}>Reintentar</button> : null}
                    </>
                  ) : (
                    <>
                      {isCommentSurface ? <ImageSquare size={34} weight="duotone" aria-hidden="true" /> : <ChatCircleDots size={34} weight="duotone" aria-hidden="true" />}
                      <strong>{isCommentSurface ? "Selecciona una publicación" : "Selecciona una conversación"}</strong>
                      <p>{isCommentSurface
                        ? "Verás todos sus comentarios sin responder y podrás elegir el caso exacto."
                        : "El historial y el compositor aparecerán aquí sin abrir otra pantalla."}</p>
                    </>
                  )}
                </div>
              )}
            </section>

          </div>
        </>
      )}
    </section>
  );
}

/**
 * Quién tiene a cargo el chat o la publicación abierta (lo mismo que muestra la Bandeja SAC). En un post
 * reúne a los responsables de sus comentarios abiertos, sin repetir; la persona que usa la vista es «Tú».
 */
function ManualOwnerChip({ owners, currentUserId, scope }: {
  owners: Array<{ userId: string; displayName: string } | undefined>;
  currentUserId?: string;
  scope: "chat" | "post";
}) {
  const unique = [...new Map(owners.filter((owner): owner is { userId: string; displayName: string } => Boolean(owner)).map((owner) => [owner.userId, owner])).values()];
  const names = unique.map((owner) => (owner.userId === currentUserId ? "Tú" : owner.displayName));
  const label = names.length ? names.join(", ") : "Sin asignar";
  const title = names.length
    ? `${scope === "post" ? "Responsables de los comentarios abiertos de este post" : "Responsable actual de este chat"}: ${label}`
    : scope === "post" ? "Nadie tiene a cargo los comentarios abiertos de este post" : "Nadie tiene a cargo este chat";
  return (
    <span className={`manual-inbox-owner${names.length ? "" : " manual-inbox-owner--none"}`} title={title}>
      {names.length ? <UserFocus size={15} weight="duotone" aria-hidden="true" /> : <UserPlus size={15} weight="duotone" aria-hidden="true" />}
      <span className="manual-inbox-owner__label">A cargo:</span>
      <strong>{label}</strong>
    </span>
  );
}
