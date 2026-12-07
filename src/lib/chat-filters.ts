/**
 * Filtros de la lista de chats de Mensajes directos, DM WhatsApp y Comentarios (pedido del
 * usuario, diciembre 2026: el botón «Solo pendientes» pasó a ser un menú «Filtros»).
 *
 * - Estado: solo pendientes (lo predeterminado, como antes), todos o no leídos (WhatsApp).
 * - Red: la misma elección que las pestañas de red de la vista (se guarda como id de superficie).
 * - Orden: más reciente (lo de siempre), prioridad, más antiguo o plazo que vence antes.
 *
 * Lo de poco valor (menciones en historias, reacciones) y el spam marcado siguen al final en
 * cualquier orden. Se recuerda por navegador y por vista.
 */
import type { Interaction } from "../types";
import { lowValueRank } from "./low-value";
import { replyDeadline } from "./reply-window";

export type ChatStatusFilter = "pending" | "all" | "unread";
export type ChatSortOrder = "recent" | "priority" | "oldest" | "deadline";

export interface ChatFilters {
  status: ChatStatusFilter;
  /** "all" o el id de la pestaña de red (`instagram:dm`, `facebook:comment`…). */
  surface: string;
  sort: ChatSortOrder;
}

export const DEFAULT_CHAT_FILTERS: ChatFilters = { status: "pending", surface: "all", sort: "recent" };

const STATUS_VALUES = new Set<ChatStatusFilter>(["pending", "all", "unread"]);
const SORT_VALUES = new Set<ChatSortOrder>(["recent", "priority", "oldest", "deadline"]);

const storageKey = (scope: string) => `wiwo-nodes-chat-filters:${scope}`;

export function parseChatFilters(raw: string | null | undefined): ChatFilters {
  if (!raw) return { ...DEFAULT_CHAT_FILTERS };
  try {
    const value = JSON.parse(raw) as Partial<Record<keyof ChatFilters, unknown>>;
    return {
      status: STATUS_VALUES.has(value.status as ChatStatusFilter) ? value.status as ChatStatusFilter : DEFAULT_CHAT_FILTERS.status,
      surface: typeof value.surface === "string" && /^(all|[a-z_]+:[a-z_]+)$/.test(value.surface) ? value.surface : DEFAULT_CHAT_FILTERS.surface,
      sort: SORT_VALUES.has(value.sort as ChatSortOrder) ? value.sort as ChatSortOrder : DEFAULT_CHAT_FILTERS.sort,
    };
  } catch {
    return { ...DEFAULT_CHAT_FILTERS };
  }
}

export function readChatFilters(scope: string): ChatFilters {
  try {
    return parseChatFilters(window.localStorage.getItem(storageKey(scope)));
  } catch {
    return { ...DEFAULT_CHAT_FILTERS };
  }
}

export function saveChatFilters(scope: string, filters: ChatFilters): void {
  try {
    window.localStorage.setItem(storageKey(scope), JSON.stringify(filters));
  } catch {
    // Sin almacenamiento: se recuerda solo mientras la vista esté abierta.
  }
}

/** Cuántas elecciones del menú se apartan de mostrar todo en el orden de siempre. */
export function activeChatFilterCount(filters: ChatFilters): number {
  return Number(filters.status !== "all")
    + Number(filters.surface !== "all")
    + Number(filters.sort !== DEFAULT_CHAT_FILTERS.sort);
}

/** Lo que tiene una fila de la lista para poder ordenarla. */
export interface SortableChatEntry {
  /** Persona (o comentario) por responder que la fila abre. */
  target: Interaction;
  /** Último mensaje de la fila. */
  latest: Interaction;
  items: Interaction[];
  pendingCount: number;
  /** Tarjeta de publicación (Comentarios). */
  isPost?: boolean;
  /** Fecha con la que se ordena la fila en "más reciente" (publicación o último mensaje). */
  sortAt: string;
  /** Comentarios abiertos marcados como posible spam (tarjeta de publicación). */
  noisePendingCount?: number;
  /**
   * Prioridad que ya trae la fila (tarjeta de publicación: la de todos sus comentarios abiertos,
   * aunque no estén cargados). Se combina con la de los mensajes cargados.
   */
  priorityRank?: number;
}

const time = (value?: string) => {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : 0;
};

const OPEN = new Set(["pending", "needs_review"]);

/** Crítico 4, urgente 3, alta 2, normal 1: lo mismo que muestran las etiquetas de la fila. */
export function interactionPriorityRank(interaction: Pick<Interaction, "critical" | "priority">): number {
  if (interaction.critical) return 4;
  if (interaction.priority === "urgent") return 3;
  if (interaction.priority === "high") return 2;
  return 1;
}

function entryPriority(entry: SortableChatEntry): number {
  if (!entry.pendingCount) return 0;
  const open = entry.items.filter((item) => item.direction === "inbound" && OPEN.has(item.status));
  return Math.max(entry.priorityRank ?? 0, interactionPriorityRank(entry.target), ...open.map(interactionPriorityRank));
}

/** Prioridad de una publicación según sus comentarios abiertos: crítico 4, alta 2, normal 1. */
export function postPriorityRank(summary: { criticalPendingCount?: number; highPendingCount?: number }): number {
  if (summary.criticalPendingCount) return 4;
  if (summary.highPendingCount) return 2;
  return 1;
}

/**
 * Cola de comentarios de una publicación: lo de siempre es del más antiguo al más reciente (plazo);
 * con el orden «Prioridad», crítico, urgente y alta primero, y dentro de cada nivel el más antiguo.
 * El posible spam queda al final en cualquier orden.
 */
export function sortPostComments<T extends Pick<Interaction, "id" | "receivedAt" | "noise" | "critical" | "priority">>(
  comments: T[],
  order: ChatSortOrder,
): T[] {
  return [...comments].sort((left, right) =>
    Number(Boolean(left.noise)) - Number(Boolean(right.noise))
    || (order === "priority" ? interactionPriorityRank(right) - interactionPriorityRank(left) : 0)
    || time(left.receivedAt) - time(right.receivedAt)
    || left.id.localeCompare(right.id));
}

/** Lo que va al final en cualquier orden: poco valor y spam marcado. */
function tailRank(entry: SortableChatEntry): number {
  if (entry.isPost) {
    return entry.pendingCount > 0 && (entry.noisePendingCount ?? 0) >= entry.pendingCount ? 1 : 0;
  }
  return lowValueRank(entry.latest) + (entry.target.noise ? 1 : 0);
}

/**
 * Plazo de la fila: 0 en plazo (vence antes primero), 1 sin plazo de Meta, 2 vencido,
 * 3 sin nada por responder.
 */
function deadlineKey(entry: SortableChatEntry, now: number): [number, number] {
  if (!entry.pendingCount) return [3, 0];
  const deadline = replyDeadline(entry.target);
  if (deadline === undefined) return [1, 0];
  return deadline > now ? [0, deadline] : [2, -deadline];
}

export function sortChatEntries<T extends SortableChatEntry>(entries: T[], order: ChatSortOrder, now = Date.now()): T[] {
  const recent = (left: T, right: T) => time(right.sortAt) - time(left.sortAt);
  return [...entries].sort((left, right) => {
    const tail = tailRank(left) - tailRank(right);
    if (tail) return tail;
    if (order === "priority") {
      const byPriority = entryPriority(right) - entryPriority(left);
      if (byPriority) return byPriority;
      const [leftGroup, leftDue] = deadlineKey(left, now);
      const [rightGroup, rightDue] = deadlineKey(right, now);
      return leftGroup - rightGroup || leftDue - rightDue || recent(left, right) || right.target.id.localeCompare(left.target.id);
    }
    if (order === "deadline") {
      const [leftGroup, leftDue] = deadlineKey(left, now);
      const [rightGroup, rightDue] = deadlineKey(right, now);
      return leftGroup - rightGroup || leftDue - rightDue || recent(left, right) || right.target.id.localeCompare(left.target.id);
    }
    if (order === "oldest") return -recent(left, right) || left.target.id.localeCompare(right.target.id);
    return recent(left, right) || right.target.id.localeCompare(left.target.id);
  });
}
