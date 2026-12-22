import { inboxCountLabel } from "../lib/inbox-count-label";
import { useCallback, useEffect, useMemo, useState } from "react";
import { deadlineLabel, isExpired, needsAction, replyDeadline } from "../lib/reply-window";
import { isPendingInWindow, workCountsByAccount } from "../lib/work-counts";
import { AccountFilter } from "./AccountFilter";
import { useMinuteTick } from "../lib/use-minute-tick";
import {
  ArrowClockwise,
  CaretDown,
  Check,
  CheckCircle,
  Export,
  FunnelSimple,
  HandGrabbing,
  MagnifyingGlass,
  PaperPlaneTilt,
  Robot,
  UserFocus,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import type {
  BrandAccount,
  InboxSyncStatus,
  Interaction,
  InteractionKind,
  InteractionStatus,
  SocialPlatform,
} from "../types";
import {
  interactionKindLabel,
  platformLabel,
  ALL_PLATFORM_OPTIONS,
  SocialPlatformIcon,
} from "./SocialPlatformIcon";
import { ContentContext } from "./ContentContext";
import { BusyOrb } from "./ThinkingOrb";
import type { WorkScope } from "../lib/work-scope";
import { useMyAccounts } from "../lib/my-accounts";
import { lowValueRank } from "../lib/low-value";
import { ProfileAvatar } from "./ProfileAvatar";
import { ClassificationTags } from "./ClassificationTags";
import { loadContactMessages } from "../lib/api";
import type { ConversationMessage } from "../types";

type FilterValue<T extends string> = T | "all";
/** `user:<userId>` filtra por responsable; solo Supervisor/Admin (canFilterByPerson). */
export type AssignmentFilter = "all" | "assigned" | "unassigned" | "mine" | `user:${string}`;
/**
 * Plazo de respuesta de Meta: por defecto se ocultan los casos vencidos (histórico).
 * `actionable` deja solo lo por atender (sin responder o en revisión) dentro de plazo,
 * lo mismo que cuenta el panel Equipo del Inicio.
 */
type DeadlineFilter = "hide_expired" | "actionable" | "expired" | "all";
/**
 * Spam y ruido: por defecto se oculta lo que detectan las reglas (mismo texto repetido, el
 * mismo texto desde varias cuentas, solo etiquetas, spam promocional). Lo que solo sugiere la
 * IA sigue visible con su aviso, para que una persona decida.
 */
type NoiseFilter = "hide" | "only" | "all";

/** Filtros recordados por navegador (no la búsqueda): al volver, la bandeja queda como estaba. */
const FILTERS_STORAGE_KEY = "wiwo-nodes.inbox-filters.v1";
type StoredFilters = {
  account?: string;
  assignment?: AssignmentFilter;
  platform?: string;
  kind?: string;
  status?: string;
  deadline?: DeadlineFilter;
  noise?: NoiseFilter;
};

function readStoredFilters(): StoredFilters {
  try {
    const raw = window.localStorage.getItem(FILTERS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) as unknown : null;
    return parsed && typeof parsed === "object" ? parsed as StoredFilters : {};
  } catch {
    return {};
  }
}

function writeStoredFilters(filters: StoredFilters): void {
  try {
    window.localStorage.setItem(FILTERS_STORAGE_KEY, JSON.stringify(filters));
  } catch {
    // Sin almacenamiento (modo privado, bloqueado): la bandeja funciona igual, solo no recuerda.
  }
}

const ASSIGNMENT_VALUES: AssignmentFilter[] = ["all", "assigned", "unassigned", "mine"];
const DEADLINE_VALUES: DeadlineFilter[] = ["hide_expired", "actionable", "expired", "all"];
const NOISE_VALUES: NoiseFilter[] = ["hide", "only", "all"];
const PERSON_PREFIX = "user:";

function personFilterUserId(filter: AssignmentFilter): string | undefined {
  return filter.startsWith(PERSON_PREFIX) ? filter.slice(PERSON_PREFIX.length) : undefined;
}

/** Un filtro por otra persona solo vale para quien puede verlo; si no, vuelve a "todos". */
function validAssignment(value: unknown, canFilterByPerson: boolean): AssignmentFilter | undefined {
  if (typeof value !== "string") return undefined;
  if ((ASSIGNMENT_VALUES as string[]).includes(value)) return value as AssignmentFilter;
  return canFilterByPerson && value.startsWith(PERSON_PREFIX) && value.length > PERSON_PREFIX.length
    ? value as AssignmentFilter
    : undefined;
}
const PAGE_SIZE = 50;

export interface InteractionsViewProps {
  interactions: Interaction[];
  accounts: BrandAccount[];
  /** Alcance compartido con el Inicio: «sac» o «all» como filtro de cuenta por defecto. */
  workScope?: WorkScope;
  onWorkScopeChange?: (scope: WorkScope) => void;
  isRefreshing?: boolean;
  canWrite?: boolean;
  canSync?: boolean;
  canExport?: boolean;
  lastUpdatedAt?: string;
  refreshIssue?: string | null;
  inboxSync?: InboxSyncStatus;
  onRefresh?: () => void | Promise<void>;
  onProcessProtocol?: () => void | Promise<void>;
  onExport?: (interactions: Interaction[]) => void;
  onOpenInteraction?: (interaction: Interaction) => void;
  /** Lleva al mensaje en su chat (Mensajes directos, Comentarios o DM WhatsApp), como el Inicio. */
  onReplyInChat?: (interaction: Interaction) => void;
  onSendAutomaticResponse?: (interaction: Interaction) => void | Promise<void>;
  onSendAutomaticResponses?: (interactions: Interaction[]) => void | Promise<void>;
  onResolveInteraction?: (interaction: Interaction) => void | Promise<void>;
  /** Archivar como histórico los casos fuera de plazo (permiso inbox.archive_expired). */
  canArchiveExpired?: boolean;
  onArchiveExpired?: (scope: { accountId?: string; accountIds?: string[]; type?: "dm" | "comment" }) => void | Promise<void>;
  /** Persona en sesión, para el filtro "Mis casos". */
  currentUserId?: string;
  /** Puede filtrar por otra persona responsable (Supervisor/Admin: metrics.read o inbox.assign_others). */
  canFilterByPerson?: boolean;
  /**
   * Filtro pedido desde el panel Equipo del Inicio: deja solo esa asignación y los casos por
   * atender en plazo, sin los demás filtros. Se aplica una vez y se avisa con onFocusApplied.
   */
  focus?: { assignment?: AssignmentFilter; label?: string; critical?: boolean; scope?: "sac" | "all" };
  onFocusApplied?: () => void;
  /** Puede tomarse casos (permiso inbox.assign). */
  canAssign?: boolean;
  /** Asigna a la persona el caso indicado y lo abre. */
  onTakeNext?: (interaction: Interaction) => void | Promise<void>;
  /** Orden visible (filtros y orden aplicados), para pasar al caso siguiente desde el detalle. */
  onVisibleOrderChange?: (interactions: Interaction[]) => void;
  /** Puede marcar mensajes como caso o ruido para el reporte (permiso inbox.triage). */
  canTriage?: boolean;
  /** Marca en lote las conversaciones elegidas como caso o ruido para el reporte. */
  onBulkTriage?: (contactKeys: string[], esCasoSac: boolean) => boolean | Promise<boolean>;
  /** Descartar en lote el spam señalado (inbox.triage + inbox.assign_others). */
  canDiscardNoise?: boolean;
  onDiscardNoise?: (scope: { accountId?: string; accountIds?: string[]; type?: "dm" | "comment" }) => void | Promise<void>;
}

function normalize(value: string) {
  return value
    .toLocaleLowerCase("es-CL")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function responseLabel(status: InteractionStatus) {
  if (status === "automated") return "Respuesta automática";
  if (status === "answered_by_team") return "Respondido por el equipo";
  if (status === "needs_review") return "Revisión humana";
  if (status === "resolved") return "Resuelto";
  return "Sin responder";
}

/** Mención en historia, reacción o DM sin contenido que sigue abierto: no es trabajo. */
function lowValueOpen(interaction: Interaction): boolean {
  return Boolean(interaction.lowValue) && (interaction.status === "pending" || interaction.status === "needs_review");
}

function automationRouteLabel(interaction: Interaction): string | undefined {
  const route = interaction.automation?.effectiveRoute;
  if (!route) return undefined;
  if (route === "auto_reply") return "Elegible para auto-respuesta";
  if (route === "draft") return "Borrador seguro";
  if (route === "human_review") return "Revisión obligatoria";
  if (route === "quarantine") return "Cuarentena";
  return "Sin acción";
}

function contactIdentity(interaction: Interaction): string {
  return interaction.contactKey || interaction.id;
}

function includesKind(interaction: Interaction, kind: InteractionKind): boolean {
  const summary = interaction.conversationSummary;
  if (!summary) return interaction.kind === kind;
  if (kind === "dm") return summary.dmCount > 0;
  if (kind === "comment") return summary.commentCount > 0;
  return summary.reviewCount > 0;
}

function presentKinds(interaction: Interaction): string {
  const summary = interaction.conversationSummary;
  if (!summary) return interactionKindLabel(interaction.kind);
  return [
    summary.dmCount ? `${summary.dmCount} DM${summary.dmCount === 1 ? "" : "s"}` : "",
    summary.commentCount ? `${summary.commentCount} comentario${summary.commentCount === 1 ? "" : "s"}` : "",
    summary.reviewCount ? `${summary.reviewCount} reseña${summary.reviewCount === 1 ? "" : "s"}` : "",
  ].filter(Boolean).join(" · ");
}

function PlatformMark({ platform }: { platform: SocialPlatform }) {
  return <SocialPlatformIcon platform={platform} size={16} weight="fill" aria-hidden="true" />;
}

function StatusMark({ status }: { status: InteractionStatus }) {
  const props = { size: 15, weight: "fill" as const, "aria-hidden": true };
  if (status === "automated") return <Robot {...props} />;
  if (status === "answered_by_team") return <CheckCircle {...props} />;
  if (status === "needs_review") return <UserFocus {...props} />;
  if (status === "resolved") return <CheckCircle {...props} />;
  return <WarningCircle {...props} />;
}


/**
 * Mensajes de la persona separados en comentarios y DMs cuando tiene de ambos (pedido del
 * usuario, diciembre 2026); con un solo tipo se muestran sin título.
 */
function threadGroups(messages: ConversationMessage[]) {
  const isPublic = (message: ConversationMessage) => message.kind === "comment" || message.kind === "review";
  const publicMessages = messages.filter(isPublic);
  const dms = messages.filter((message) => !isPublic(message));
  if (!publicMessages.length || !dms.length) return [{ key: "all", title: "", messages }];
  return [
    { key: "dm", title: "DMs de esta persona", messages: dms },
    { key: "public", title: "Comentarios en publicaciones de esta persona", messages: publicMessages },
  ];
}

export function InteractionsView({
  interactions: allInteractions,
  accounts,
  isRefreshing = false,
  canWrite = true,
  canSync = true,
  canExport = true,
  refreshIssue = null,
  onRefresh,
  onProcessProtocol,
  onExport,
  onOpenInteraction,
  onReplyInChat,
  onSendAutomaticResponse,
  onSendAutomaticResponses,
  onResolveInteraction,
  canArchiveExpired = false,
  onArchiveExpired,
  canDiscardNoise = false,
  onDiscardNoise,
  currentUserId,
  canFilterByPerson = false,
  focus,
  onFocusApplied,
  canAssign = false,
  onTakeNext,
  onVisibleOrderChange,
  canTriage = false,
  onBulkTriage,
  workScope,
  onWorkScopeChange,
}: InteractionsViewProps) {
  // Quien solo mandó menciones en historias, reacciones o el adjunto de una mención no sale en la
  // Bandeja (pedido del usuario, diciembre 2026); sigue en Mensajes directos → Todos.
  const interactions = useMemo(() => allInteractions.filter((interaction) => !interaction.onlyLowValue), [allInteractions]);
  const [stored] = useState(readStoredFilters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [criticalOnly, setCriticalOnly] = useState(false);
  // Con pestañas, «Por responder» es el punto de partida (antes era «ocultar vencidas»).
  useEffect(() => {
    setDeadlineFilter((current) => (current === "hide_expired" ? "actionable" : current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Bandeja directa (pedido del usuario, diciembre 2026): cada fila se abre para ver los últimos
  // mensajes de la persona sin salir de la lista.
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [threads, setThreads] = useState<Record<string, ConversationMessage[] | "loading" | "error">>({});
  const toggleExpanded = (interaction: Interaction, key: string) => {
    if (expandedKey === key) { setExpandedKey(null); return; }
    setExpandedKey(key);
    if (threads[key] && threads[key] !== "error") return;
    setThreads((current) => ({ ...current, [key]: "loading" }));
    loadContactMessages(interaction.id, 6)
      .then((messages) => setThreads((current) => ({ ...current, [key]: messages })))
      .catch(() => setThreads((current) => ({ ...current, [key]: "error" })));
  };
  const [query, setQuery] = useState("");
  // La búsqueda filtra ~11.000 filas: se aplica cuando la persona deja de escribir.
  const [searchQuery, setSearchQuery] = useState("");
  // Una cuenta puntual recordada se respeta; si no, el filtro sigue el alcance del Inicio.
  const [accountFilter, setAccountFilterState] = useState(
    () => stored.account && stored.account !== "all" && stored.account !== "sac" && stored.account !== "mine" ? stored.account : workScope ?? stored.account ?? "all",
  );
  const setAccountFilter = useCallback((value: string) => {
    setAccountFilterState(value);
    if ((value === "mine" || value === "sac" || value === "all") && onWorkScopeChange) onWorkScopeChange(value);
  }, [onWorkScopeChange]);
  const [platformFilter, setPlatformFilter] = useState<FilterValue<SocialPlatform>>((stored.platform as FilterValue<SocialPlatform>) || "all");
  const [kindFilter, setKindFilter] = useState<FilterValue<InteractionKind>>((stored.kind as FilterValue<InteractionKind>) || "all");
  const [statusFilter, setStatusFilter] = useState<FilterValue<InteractionStatus>>((stored.status as FilterValue<InteractionStatus>) || "all");
  const [assignmentFilter, setAssignmentFilter] = useState<AssignmentFilter>(
    () => validAssignment(stored.assignment, canFilterByPerson) ?? "all",
  );
  // Nombre de la persona pedida desde el Inicio, por si ya no le quedan casos visibles.
  const [focusLabel, setFocusLabel] = useState<{ assignment: AssignmentFilter; label: string }>();
  const [deadlineFilter, setDeadlineFilter] = useState<DeadlineFilter>(
    stored.deadline && DEADLINE_VALUES.includes(stored.deadline) ? stored.deadline : "hide_expired",
  );
  const [noiseFilter, setNoiseFilter] = useState<NoiseFilter>(
    stored.noise && NOISE_VALUES.includes(stored.noise) ? stored.noise : "hide",
  );

  useEffect(() => {
    if (!focus) return;
    // Desde la alerta de críticos: la pestaña «Críticos» con las cuentas que cuenta la alerta. Pedir
    // todas cambia el alcance compartido, para que la alerta pase a contar lo mismo.
    if (focus.critical) {
      setQuery("");
      setSearchQuery("");
      if (focus.scope === "sac") setAccountFilterState("sac");
      else setAccountFilter("all");
      setPlatformFilter("all");
      setKindFilter("all");
      setStatusFilter("all");
      setAssignmentFilter("all");
      setCriticalOnly(true);
      setDeadlineFilter("all");
      onFocusApplied?.();
      return;
    }
    const assignment = focus.assignment ? validAssignment(focus.assignment, canFilterByPerson) : undefined;
    if (assignment) {
      setQuery("");
      setSearchQuery("");
      setAccountFilterState("all");
      setPlatformFilter("all");
      setKindFilter("all");
      setStatusFilter("all");
      setAssignmentFilter(assignment);
      setDeadlineFilter("actionable");
      // Igual que el panel Equipo, que cuenta todo lo abierto: la cifra tiene que coincidir.
      setNoiseFilter("all");
      setFocusLabel(focus.label ? { assignment, label: focus.label } : undefined);
    }
    onFocusApplied?.();
  }, [canFilterByPerson, focus, onFocusApplied, setAccountFilter]);

  // Sin permiso para ver a otras personas (cambio de rol), el filtro por responsable se quita.
  useEffect(() => {
    if (!canFilterByPerson && personFilterUserId(assignmentFilter)) setAssignmentFilter("all");
  }, [assignmentFilter, canFilterByPerson]);

  useEffect(() => {
    const timeout = window.setTimeout(() => setSearchQuery(query), 200);
    return () => window.clearTimeout(timeout);
  }, [query]);

  useEffect(() => {
    writeStoredFilters({
      account: accountFilter,
      assignment: assignmentFilter,
      platform: platformFilter,
      kind: kindFilter,
      status: statusFilter,
      deadline: deadlineFilter,
      noise: noiseFilter,
    });
  }, [accountFilter, assignmentFilter, deadlineFilter, kindFilter, noiseFilter, platformFilter, statusFilter]);

  // «Solo cuentas En SAC» (valor "sac"): las cuentas marcadas en Clientes.
  const sacAccountIds = useMemo(
    () => new Set(accounts.filter((account) => account.sacChannels?.length).map((account) => account.id)),
    [accounts],
  );
  // «Solo mis cuentas» (valor "mine"): las que la persona eligió atender en este navegador.
  const [myAccountList] = useMyAccounts();
  const myAccountIds = useMemo(
    () => new Set(myAccountList.filter((id) => accounts.some((account) => account.id === id))),
    [accounts, myAccountList],
  );
  const groupIds = accountFilter === "mine" ? myAccountIds : accountFilter === "sac" ? sacAccountIds : null;
  const matchesAccountFilter = useCallback((accountId: string) => accountFilter === "all"
    || (groupIds ? groupIds.has(accountId) : accountId === accountFilter), [accountFilter, groupIds]);
  // Una cuenta recordada que ya no está (desactivada, sin acceso) vuelve a "todas".
  useEffect(() => {
    if (!accounts.length || accountFilter === "all") return;
    const known = groupIds ? groupIds.size > 0 : accounts.some((account) => account.id === accountFilter);
    if (!known) setAccountFilterState(accountFilter === "mine" && sacAccountIds.size ? "sac" : "all");
  }, [accountFilter, accounts, groupIds, sacAccountIds]);
  const [selectedContactKeys, setSelectedContactKeys] = useState<Set<string>>(() => new Set());
  // Referencia de tiempo para los plazos; se renueva con cada actualización de la bandeja.
  // Los plazos vencen solos: se recalcula con cada cambio y cada minuto.
  const minuteTick = useMinuteTick();
  const now = useMemo(() => Date.now(), [interactions, minuteTick]);
  const [page, setPage] = useState(1);
  const availablePlatforms = useMemo(() => {
    const connected = new Set([
      ...accounts.flatMap((account) => account.channels.map((channel) => channel.platform)),
      ...interactions.map((interaction) => interaction.platform),
    ]);
    return ALL_PLATFORM_OPTIONS.filter((option) => connected.has(option.id));
  }, [accounts, interactions]);

  const filteredInteractions = useMemo(() => {
    const normalizedQuery = normalize(searchQuery.trim());
    const personUserId = personFilterUserId(assignmentFilter);

    return interactions.filter((interaction) => {
      const matchesQuery =
        normalizedQuery.length === 0 ||
        normalize(
          `${interaction.brandName} ${interaction.customerName} ${interaction.customerHandle} ${interaction.preview} ${interaction.assignee ?? ""}`,
        ).includes(normalizedQuery);
      const matchesAccount = matchesAccountFilter(interaction.accountId);
      const matchesPlatform = platformFilter === "all" || interaction.platform === platformFilter;
      const matchesKind = kindFilter === "all" || includesKind(interaction, kindFilter);
      const matchesStatus = statusFilter === "all" || interaction.status === statusFilter;
      const matchesAssignment = assignmentFilter === "all"
        || (assignmentFilter === "mine"
          ? Boolean(currentUserId) && interaction.assignedTo?.userId === currentUserId
          : personUserId
            ? interaction.assignedTo?.userId === personUserId
            : assignmentFilter === "assigned" ? Boolean(interaction.assignedTo) : !interaction.assignedTo);
      const expired = isExpired(interaction, now);
      const matchesDeadline = deadlineFilter === "all"
        || (deadlineFilter === "expired" ? expired
          : deadlineFilter === "actionable" ? needsAction(interaction) && !expired
            : !expired);

      const matchesNoise = noiseFilter === "all"
        || (noiseFilter === "only" ? Boolean(interaction.noise) : interaction.noise?.origen !== "reglas");

      const matchesCritical = !criticalOnly || Boolean(interaction.critical);
      return matchesQuery && matchesAccount && matchesPlatform && matchesKind && matchesStatus && matchesAssignment && matchesDeadline && matchesNoise && matchesCritical;
    })
      // Primero lo que requiere acción y, dentro de eso, lo que vence antes (sin plazo al
      // final); el resto mantiene el orden del servidor (actividad más reciente primero).
      .map((interaction, index) => ({
        interaction,
        index,
        actionable: needsAction(interaction),
        deadline: needsAction(interaction) && !isExpired(interaction, now) ? replyDeadline(interaction) ?? Number.POSITIVE_INFINITY : Number.POSITIVE_INFINITY,
      }))
      .sort((left, right) =>
        Number(right.actionable) - Number(left.actionable)
        // Menciones en historias, reacciones y eventos sin contenido: al final (casi nunca se responden).
        || lowValueRank(left.interaction) - lowValueRank(right.interaction)
        || left.deadline - right.deadline
        || left.index - right.index)
      .map(({ interaction }) => interaction);
  }, [assignmentFilter, criticalOnly, currentUserId, deadlineFilter, interactions, kindFilter, matchesAccountFilter, noiseFilter, now, platformFilter, searchQuery, statusFilter]);

  /**
   * Pestañas de trabajo (pedido del usuario, diciembre 2026): reemplazan los filtros de plazo,
   * estado y asignación. Cada una cuenta lo que hay con la búsqueda, la cuenta y «Más filtros».
   */
  type WorkTab = "todo" | "mine" | "unassigned" | "critical" | "expired" | "all";
  const tabBase = useMemo(() => {
    const normalizedQuery = normalize(searchQuery.trim());
    return interactions.filter((interaction) =>
      (normalizedQuery.length === 0 || normalize(`${interaction.brandName} ${interaction.customerName} ${interaction.customerHandle} ${interaction.preview} ${interaction.assignee ?? ""}`).includes(normalizedQuery))
      && matchesAccountFilter(interaction.accountId)
      && (platformFilter === "all" || interaction.platform === platformFilter)
      && (kindFilter === "all" || includesKind(interaction, kindFilter))
      && (noiseFilter === "all" || (noiseFilter === "only" ? Boolean(interaction.noise) : interaction.noise?.origen !== "reglas")));
  }, [interactions, kindFilter, matchesAccountFilter, noiseFilter, platformFilter, searchQuery]);
  const tabCounts = useMemo(() => {
    const counts: Record<WorkTab, number> = { todo: 0, mine: 0, unassigned: 0, critical: 0, expired: 0, all: tabBase.length };
    for (const interaction of tabBase) {
      const expired = isExpired(interaction, now);
      const actionable = needsAction(interaction) && !expired;
      if (actionable) counts.todo += 1;
      if (actionable && currentUserId && interaction.assignedTo?.userId === currentUserId) counts.mine += 1;
      if (actionable && !interaction.assignedTo) counts.unassigned += 1;
      // Críticos: todo lo abierto, también fuera de plazo (la misma regla que la alerta de la barra).
      if (interaction.critical) counts.critical += 1;
      if (expired) counts.expired += 1;
    }
    return counts;
  }, [currentUserId, now, tabBase]);
  const activeTab: WorkTab | undefined = criticalOnly ? "critical"
    : deadlineFilter === "expired" ? "expired"
      : deadlineFilter === "all" && assignmentFilter === "all" ? "all"
        : assignmentFilter === "mine" ? "mine"
          : assignmentFilter === "unassigned" ? "unassigned"
            : assignmentFilter === "all" ? "todo" : undefined;
  const chooseTab = (tab: WorkTab) => {
    setCriticalOnly(tab === "critical");
    setStatusFilter("all");
    setAssignmentFilter(tab === "mine" ? "mine" : tab === "unassigned" ? "unassigned" : "all");
    setDeadlineFilter(tab === "expired" ? "expired" : tab === "all" || tab === "critical" ? "all" : "actionable");
    setExpandedKey(null);
  };
  const workTabs: Array<{ id: WorkTab; label: string; hint: string }> = [
    { id: "todo", label: "Por responder", hint: "Sin responder y dentro del plazo (Meta, o 7 días en las demás redes y WhatsApp), lo que vence antes primero" },
    ...(currentUserId ? [{ id: "mine" as const, label: "Mis casos", hint: "Asignados a ti, por responder" }] : []),
    { id: "unassigned", label: "Sin asignar", hint: "Por responder y sin nadie a cargo" },
    { id: "critical", label: "Críticos", hint: "Mensajes con palabras de alerta (demanda, ley, funa…)" },
    { id: "expired", label: "Vencidos", hint: "Fuera del plazo de respuesta de Meta" },
    { id: "all", label: "Todos", hint: "Todo, también lo ya respondido" },
  ];
  // Alcance para archivar o descartar: una cuenta, las «En SAC» o todas.
  const bulkScope = (): { accountId?: string; accountIds?: string[]; type?: "dm" | "comment" } => ({
    ...(groupIds ? { accountIds: [...groupIds] } : accountFilter !== "all" ? { accountId: accountFilter } : {}),
    ...(kindFilter === "dm" || kindFilter === "comment" ? { type: kindFilter } : {}),
  });

  useEffect(() => {
    onVisibleOrderChange?.(filteredInteractions);
  }, [filteredInteractions, onVisibleOrderChange]);

  /** Personas con casos asignados, para el filtro por responsable (Supervisor/Admin). */
  const assigneeOptions = useMemo(() => {
    if (!canFilterByPerson) return [];
    const people = new Map<string, string>();
    for (const interaction of interactions) {
      if (interaction.assignedTo && interaction.assignedTo.userId !== currentUserId) {
        people.set(interaction.assignedTo.userId, interaction.assignedTo.displayName);
      }
    }
    const selected = personFilterUserId(assignmentFilter);
    if (selected && !people.has(selected)) {
      people.set(selected, selected === currentUserId
        ? "Tú"
        : focusLabel?.assignment === assignmentFilter ? focusLabel.label : "Persona sin casos visibles");
    }
    return [...people].map(([userId, displayName]) => ({ userId, displayName }))
      .sort((left, right) => left.displayName.localeCompare(right.displayName, "es"));
  }, [assignmentFilter, canFilterByPerson, currentUserId, focusLabel, interactions]);
  const selectedPersonId = personFilterUserId(assignmentFilter);
  const selectedPersonName = selectedPersonId
    ? assigneeOptions.find((option) => option.userId === selectedPersonId)?.displayName
    : undefined;

  /**
   * Casos por atender en plazo por cuenta (para el filtro de cuenta), con la regla única del Inicio
   * y de los demás selectores: el spam detectado por reglas no cuenta.
   */
  const inWindowCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const [accountId, value] of workCountsByAccount(interactions, now)) {
      if (value.inWindow) counts[accountId] = value.inWindow;
    }
    return counts;
  }, [interactions, now]);

  /** Siguiente caso para tomar: sin asignar, por atender, en plazo, el que vence antes. */
  const nextToTake = useMemo(() => filteredInteractions.find((interaction) =>
    isPendingInWindow(interaction, now) && !interaction.assignedTo && interaction.version !== undefined),
  [filteredInteractions, now]);

  // Conversaciones que son solo spam detectado por reglas, en el alcance de cuenta y tipo.
  const noiseInScope = useMemo(() => interactions.filter((interaction) =>
    interaction.noise?.origen === "reglas"
    && !isExpired(interaction, now)
    && matchesAccountFilter(interaction.accountId)
    && (kindFilter === "all" || includesKind(interaction, kindFilter))).length,
  [interactions, kindFilter, matchesAccountFilter, now]);

  const totalPages = Math.max(1, Math.ceil(filteredInteractions.length / PAGE_SIZE));
  const visibleInteractions = filteredInteractions.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const filteredMessageCount = filteredInteractions.reduce(
    (total, interaction) => total + (interaction.conversationSummary?.messageCount ?? 1),
    0,
  );

  useEffect(() => {
    setPage(1);
  }, [accountFilter, assignmentFilter, deadlineFilter, kindFilter, platformFilter, searchQuery, statusFilter]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  useEffect(() => {
    const availableContactKeys = new Set(interactions.map(contactIdentity));
    setSelectedContactKeys((current) => {
      const next = new Set([...current].filter((key) => availableContactKeys.has(key)));
      return next.size === current.size ? current : next;
    });
  }, [interactions]);

  const eligibleVisibleInteractions = visibleInteractions.filter(
    (interaction) => canWrite
      && interaction.status === "pending"
      && interaction.conversationSummary?.hasReplyTarget !== false,
  );
  const selectedInteractions = interactions.filter((interaction) => selectedContactKeys.has(contactIdentity(interaction)));
  const allEligibleSelected =
    eligibleVisibleInteractions.length > 0 &&
    eligibleVisibleInteractions.every((interaction) => selectedContactKeys.has(contactIdentity(interaction)));
  const hasActiveFilters =
    query.length > 0 ||
    platformFilter !== "all" ||
    kindFilter !== "all" ||
    Boolean(personFilterUserId(assignmentFilter)) ||
    noiseFilter !== "hide";
  const activeFilterCount = [
    Boolean(personFilterUserId(assignmentFilter)),
    platformFilter !== "all",
    kindFilter !== "all",
    noiseFilter !== "hide",
  ].filter(Boolean).length;

  const toggleSelection = (contactKey: string) => {
    setSelectedContactKeys((current) => {
      const next = new Set(current);
      if (next.has(contactKey)) next.delete(contactKey);
      else next.add(contactKey);
      return next;
    });
  };

  const toggleAllVisible = () => {
    setSelectedContactKeys((current) => {
      const next = new Set(current);
      eligibleVisibleInteractions.forEach((interaction) => {
        const contactKey = contactIdentity(interaction);
        if (allEligibleSelected) next.delete(contactKey);
        else next.add(contactKey);
      });
      return next;
    });
  };

  const sendAutomaticResponse = (interaction: Interaction) => {
    if (interaction.conversationSummary?.hasReplyTarget === false) return;
    setSelectedContactKeys((current) => {
      const next = new Set(current);
      next.delete(contactIdentity(interaction));
      return next;
    });
    void onSendAutomaticResponse?.(interaction);
  };

  const sendBulkAutomaticResponses = () => {
    const eligible = selectedInteractions.filter((interaction) =>
      canWrite
      && interaction.status === "pending"
      && interaction.conversationSummary?.hasReplyTarget !== false);
    if (eligible.length === 0) return;

    setSelectedContactKeys(new Set());
    void onSendAutomaticResponses?.(eligible);
  };

  const resolveInteraction = (interaction: Interaction) => {
    void onResolveInteraction?.(interaction);
  };

  const clearFilters = () => {
    setQuery("");
    setSearchQuery("");
    setAccountFilter("all");
    setPlatformFilter("all");
    setKindFilter("all");
    setStatusFilter("all");
    setAssignmentFilter("all");
    setDeadlineFilter("actionable");
    setNoiseFilter("hide");
    setCriticalOnly(false);
  };

  return (
    <section className="app-view interactions-view" aria-labelledby="interactions-title">
      <header className="view-header">
        <div className="view-header__copy">
          <h1 id="interactions-title" className="view-header__title">Conversaciones</h1>
        </div>

        <div className="view-header__actions" aria-label="Acciones de conversaciones">
          <button
            className="icon-button inbox-icon-action"
            type="button"
            aria-label={isRefreshing ? "Actualizando" : "Actualizar ahora"}
            onClick={() => void onRefresh?.()}
            disabled={isRefreshing || !canSync}
            title={!canSync ? "Requiere rol agente o superior" : "Consulta Metricool y vuelve a leer la bandeja sin salir de esta vista"}
            aria-busy={isRefreshing}
          >
            {isRefreshing ? <BusyOrb /> : <ArrowClockwise size={18} weight="bold" aria-hidden="true" />}
          </button>
          {onTakeNext && canAssign ? (
            <button
              className="button button--secondary"
              type="button"
              onClick={() => { if (nextToTake) void onTakeNext(nextToTake); }}
              disabled={!canAssign || !nextToTake || isRefreshing}
              title={!canAssign
                ? "Tu rol no permite tomar casos"
                : nextToTake
                  ? `Te asigna y abre ${nextToTake.customerName} (${deadlineLabel(nextToTake, now) ?? "sin plazo"})`
                  : "No hay casos en plazo sin asignar con estos filtros"}
            >
              <HandGrabbing size={17} weight="bold" aria-hidden="true" />
              Tomar siguiente
            </button>
          ) : null}
          {canExport ? (
            <button
              className="icon-button inbox-icon-action"
              type="button"
              aria-label="Exportar vista"
              title="Exportar a Excel lo que se ve"
              onClick={() => onExport?.(filteredInteractions)}
              disabled={filteredInteractions.length === 0}
            >
              <Export size={18} weight="bold" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </header>

      <div className={`filter-bar inbox-filters${filtersOpen ? " is-open" : ""}`} role="search" aria-label="Buscar y filtrar conversaciones">
        <label className="search-field">
          <span className="sr-only">Buscar conversaciones</span>
          <MagnifyingGlass className="search-field__icon" size={18} aria-hidden="true" />
          <input
            className="search-field__input"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar persona, marca o último mensaje"
          />
          {query ? (
            <button
              className="icon-button search-field__clear"
              type="button"
              aria-label="Limpiar búsqueda"
              onClick={() => setQuery("")}
            >
              <X size={16} weight="bold" aria-hidden="true" />
            </button>
          ) : null}
        </label>

        <div className="filter-field inbox-filters__account">
          <span className="sr-only">Cuenta</span>
          <AccountFilter accounts={accounts} value={accountFilter} onChange={setAccountFilter} inWindowCounts={inWindowCounts} sacOption />
        </div>

        <button
          className={`inbox-filters__more${filtersOpen ? " is-active" : ""}`}
          type="button"
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen((current) => !current)}
        >
          <FunnelSimple size={16} weight="bold" aria-hidden="true" />
          {filtersOpen ? "Menos filtros" : `Más filtros${activeFilterCount ? ` (${activeFilterCount})` : ""}`}
        </button>

        {filtersOpen ? (
        <div className="inbox-filters__extra">

        {assigneeOptions.length ? (
          <label className="filter-field">
            <span className="filter-field__label">Responsable</span>
            <select
              value={personFilterUserId(assignmentFilter) ? assignmentFilter : "all"}
              onChange={(event) => setAssignmentFilter(event.target.value as AssignmentFilter)}
            >
              <option value="all">Cualquiera</option>
              {assigneeOptions.map((option) => (
                <option key={option.userId} value={`${PERSON_PREFIX}${option.userId}`}>{option.displayName}</option>
              ))}
            </select>
          </label>
        ) : null}

        <label className="filter-field">
          <span className="filter-field__label">Canal</span>
          <select
            value={platformFilter}
            onChange={(event) => setPlatformFilter(event.target.value as FilterValue<SocialPlatform>)}
          >
            <option value="all">Todos</option>
            {availablePlatforms.map((platform) => (
              <option value={platform.id} key={platform.id}>{platform.label}</option>
            ))}
          </select>
        </label>

        <label className="filter-field">
          <span className="filter-field__label">Tipo</span>
          <select
            value={kindFilter}
            onChange={(event) => setKindFilter(event.target.value as FilterValue<InteractionKind>)}
          >
            <option value="all">Todos</option>
            <option value="dm">DMs</option>
            <option value="comment">Comentarios</option>
            <option value="review">Reseñas</option>
          </select>
        </label>


        <label className="filter-field">
          <span className="filter-field__label">Spam</span>
          <select
            value={noiseFilter}
            onChange={(event) => setNoiseFilter(event.target.value as NoiseFilter)}
            title="Mismo texto repetido, el mismo texto desde varias cuentas, comentarios que solo etiquetan y spam promocional. La IA sugiere más casos, que siguen visibles con su aviso."
          >
            <option value="hide">Ocultar spam detectado</option>
            <option value="only">Solo posible spam</option>
            <option value="all">Mostrar todo</option>
          </select>
        </label>


        {hasActiveFilters ? (
          <button className="filter-reset" type="button" onClick={clearFilters}>
            <FunnelSimple size={16} weight="bold" aria-hidden="true" />
            Limpiar
          </button>
        ) : null}
        </div>
        ) : null}
      </div>

      <div className="inbox-tabs" role="tablist" aria-label="Qué ver">
        {workTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={`inbox-tab${activeTab === tab.id ? " is-active" : ""}${tab.id === "critical" && tabCounts.critical ? " is-alert" : ""}`}
            onClick={() => chooseTab(tab.id)}
            title={tab.hint}
          >
            {tab.label}
            <span className="inbox-tab__count">{new Intl.NumberFormat("es-CL").format(tabCounts[tab.id])}</span>
          </button>
        ))}
        {activeTab === "expired" && canArchiveExpired && onArchiveExpired && tabCounts.expired ? (
          <button
            className="inbox-tabs__action"
            type="button"
            onClick={() => void onArchiveExpired(bulkScope())}
            title="Los cierra como histórico en wiwo.sac (no borra nada en la red). Los sensibles quedan para revisión humana."
          >
            Archivar vencidos
          </button>
        ) : null}
        {noiseFilter === "only" && canDiscardNoise && onDiscardNoise && filteredInteractions.length ? (
          <button
            className="inbox-tabs__action"
            type="button"
            onClick={() => void onDiscardNoise(bulkScope())}
            title="Los cierra como spam en wiwo.sac (no borra nada en la red). Los sensibles quedan para revisión humana."
          >
            Descartar spam
          </button>
        ) : null}
        {refreshIssue ? <span className="inbox-tabs__warning" title={refreshIssue}>Datos con retraso</span> : null}
      </div>

      {selectedContactKeys.size > 0 ? (
        <div className="selection-bar" role="region" aria-label="Acciones para conversaciones seleccionadas">
          <span className="selection-bar__count">
            <Check size={16} weight="bold" aria-hidden="true" />
            {selectedContactKeys.size} conversaciones seleccionadas
          </span>
          <button className="button button--primary" type="button" onClick={sendBulkAutomaticResponses}>
            <Robot size={17} weight="bold" aria-hidden="true" />
            Crear borradores
          </button>
          {canTriage && onBulkTriage ? (
            <button
              className="button button--secondary"
              type="button"
              title="No cuentan como casos en el reporte mensual (reacciones, menciones, spam)"
              onClick={async () => {
                if (await onBulkTriage([...selectedContactKeys], false)) setSelectedContactKeys(new Set());
              }}
            >
              No es caso (ruido)
            </button>
          ) : null}
          <button className="button button--ghost" type="button" onClick={() => setSelectedContactKeys(new Set())}>
            Cancelar selección
          </button>
        </div>
      ) : null}


      <article className="panel interactions-panel">
        {filteredInteractions.length > 0 ? (
          <ul className={`inbox-feed${selectedContactKeys.size ? " has-selection" : ""}`} aria-label="Conversaciones">
            {visibleInteractions.map((interaction) => {
              const contactKey = contactIdentity(interaction);
              const hasReplyTarget = interaction.conversationSummary?.hasReplyTarget !== false;
              const isEligible = canWrite && interaction.status === "pending" && hasReplyTarget;
              const isSelected = selectedContactKeys.has(contactKey);
              const isOpen = expandedKey === contactKey;
              const pendingCount = interaction.conversationSummary?.pendingCount ?? 0;
              const thread = threads[contactKey];
              const deadline = needsAction(interaction) ? deadlineLabel(interaction, now) : undefined;
              const soon = needsAction(interaction) && !isExpired(interaction, now)
                && (replyDeadline(interaction) ?? Infinity) - now < 24 * 60 * 60 * 1_000;
              return (
                <li key={contactKey} className={`inbox-feed__item${isOpen ? " is-open" : ""}${isSelected ? " is-selected" : ""}`}>
                  <div className="inbox-feed__row">
                    {canWrite ? (
                      <input
                        className="inbox-feed__check"
                        type="checkbox"
                        checked={isSelected}
                        disabled={!isEligible}
                        onChange={() => toggleSelection(contactKey)}
                        aria-label={`Seleccionar conversación con ${interaction.customerName}`}
                      />
                    ) : null}
                    <button
                      className="inbox-feed__main"
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={`inbox-thread-${contactKey}`}
                      onClick={() => toggleExpanded(interaction, contactKey)}
                    >
                      <span className="inbox-feed__brand">
                        <span className="brand-avatar brand-avatar--small" aria-hidden="true">
                          <ProfileAvatar
                            url={interaction.brandId ? `/api/media/brand-picture/${interaction.brandId}` : undefined}
                            initials={interaction.brandInitials}
                          />
                        </span>
                        <span className="inbox-feed__brand-name">{interaction.brandName}</span>
                      </span>
                      <span className="inbox-feed__body">
                        <span className="inbox-feed__headline">
                          <SocialPlatformIcon platform={interaction.platform} size={14} weight="fill" aria-hidden="true" />
                          <strong>{interaction.customerName}</strong>
                          <span className="inbox-feed__count">{inboxCountLabel(interaction.conversationSummary)}</span>
                          {pendingCount > 1 ? <span className="inbox-feed__pending">{pendingCount} sin responder</span> : null}
                          <ClassificationTags interaction={{ ...interaction, status: "pending", theme: undefined }} />
                          {interaction.noise ? <span className="inbox-feed__noise" title={interaction.noise.label}>Posible spam</span> : null}
                        </span>
                        <span className="inbox-feed__preview">
                          {interaction.conversationSummary?.latestDirection === "outbound" ? <b>Equipo: </b> : null}
                          <ContentContext text={interaction.preview} context={interaction.contentContext} transcript={interaction.voiceTranscript} compact />
                        </span>
                      </span>
                      <span className="inbox-feed__meta">
                        <time dateTime={interaction.receivedAt} title={new Date(interaction.receivedAt).toLocaleString("es-CL")}>{interaction.receivedAtLabel}</time>
                        {deadline ? (
                          <small className={`inbox-feed__deadline${isExpired(interaction, now) ? " is-expired" : soon ? " is-soon" : ""}`}>{deadline}</small>
                        ) : !needsAction(interaction) ? (
                          <small className="inbox-feed__status">{lowValueOpen(interaction) ? "No requiere respuesta" : responseLabel(interaction.status)}</small>
                        ) : null}
                      </span>
                      <CaretDown className="inbox-feed__caret" size={14} weight="bold" aria-hidden="true" />
                    </button>
                  </div>
                  {isOpen ? (
                    <div className="inbox-feed__thread" id={`inbox-thread-${contactKey}`}>
                      {thread === "loading" || !thread ? (
                        <p className="inbox-feed__thread-note"><BusyOrb /> Cargando mensajes…</p>
                      ) : thread === "error" ? (
                        <p className="inbox-feed__thread-note">No se pudieron cargar los mensajes. Ábrelo para verlos.</p>
                      ) : (
                        threadGroups(thread).map((group) => (
                          <div className="inbox-feed__group" key={group.key}>
                            {group.title ? <p className="inbox-feed__group-title">{group.title}</p> : null}
                            <ol className="inbox-feed__messages">
                              {group.messages.map((message) => (
                                <li key={message.id} className={`inbox-feed__message inbox-feed__message--${message.direction}`}>
                                  <span className="inbox-feed__message-who">
                                    {message.direction === "outbound" ? (message.respondedBy ? message.respondedBy : "Equipo") : interaction.customerName}
                                    {" · "}
                                    {new Date(message.createdAt).toLocaleString("es-CL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                                  </span>
                                  <ContentContext text={message.text} context={message.contentContext} transcript={message.voiceTranscript} compact />
                                </li>
                              ))}
                            </ol>
                          </div>
                        ))
                      )}
                      <div className="inbox-feed__thread-actions">
                        {interaction.assignee ? <small>A cargo: {interaction.assignee}</small> : null}
                        {/* Un solo compositor: «Responder» lleva al chat, como el Inicio; el panel del caso
                            queda para clasificar, asignar o escalar (ideas de Vistasocial, diciembre 2026). */}
                        {onReplyInChat ? (
                          <button className="button button--secondary" type="button" onClick={() => onOpenInteraction?.(interaction)}>
                            Ver caso
                          </button>
                        ) : null}
                        <button
                          className="button button--primary"
                          type="button"
                          onClick={() => (onReplyInChat ?? onOpenInteraction)?.(interaction)}
                        >
                          {onReplyInChat ? "Responder" : "Abrir y responder"}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="empty-state empty-state--large">
            <MagnifyingGlass size={28} weight="duotone" aria-hidden="true" />
            {hasActiveFilters ? (
              <>
                <strong>No encontramos conversaciones</strong>
                <p>Prueba otra búsqueda o limpia los filtros activos.</p>
                <button className="button button--secondary" type="button" onClick={clearFilters}>
                  Limpiar filtros
                </button>
              </>
            ) : (
              <>
                <strong>Aún no hay conversaciones</strong>
                <p>Aparecerán aquí después de la próxima sincronización con Metricool.</p>
              </>
            )}
          </div>
        )}
      </article>
      {filteredInteractions.length > PAGE_SIZE ? (
        <nav className="table-pagination" aria-label="Paginación de conversaciones">
          <button className="button button--secondary" type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page === 1}>
            Anterior
          </button>
          <span>Página <strong>{page}</strong> de {totalPages} · {PAGE_SIZE} conversaciones por página</span>
          <button className="button button--secondary" type="button" onClick={() => setPage((value) => Math.min(totalPages, value + 1))} disabled={page === totalPages}>
            Siguiente
          </button>
        </nav>
      ) : null}
    </section>
  );
}
