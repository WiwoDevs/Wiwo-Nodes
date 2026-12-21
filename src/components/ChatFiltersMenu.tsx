import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { CaretDown, ChatCircleDots, Check, FunnelSimple } from "@phosphor-icons/react";
import type { SocialPlatform } from "../types";
import { SocialPlatformIcon } from "./SocialPlatformIcon";
import {
  activeChatFilterCount,
  type ChatFilters,
  type ChatSortOrder,
  type ChatStatusFilter,
} from "../lib/chat-filters";

export interface ChatFilterNetwork {
  id: string;
  label: string;
  platform?: SocialPlatform;
  count: number;
}

interface ChatFiltersMenuProps {
  value: ChatFilters;
  onChange: (next: ChatFilters) => void;
  /** Pestañas de red de la vista ("Todos" incluido); con una sola red el grupo no se muestra. */
  networks: ChatFilterNetwork[];
  /** WhatsApp: ofrece "No leídos" con su número. */
  unreadCount?: number;
  showUnread?: boolean;
  /** Comentarios: las filas son publicaciones. */
  posts?: boolean;
  /** Ordenar por plazo (todas las redes tienen plazo: Meta o 7 días de gestión). */
  showDeadline?: boolean;
  disabled?: boolean;
}

const STATUS_LABEL: Record<ChatStatusFilter, string> = {
  pending: "Solo pendientes",
  all: "Todos",
  unread: "No leídos",
};

const SORT_LABEL: Record<ChatSortOrder, string> = {
  recent: "Más reciente",
  priority: "Prioridad",
  oldest: "Más antiguo",
  deadline: "Plazo que vence antes",
};

function sortDetail(order: ChatSortOrder, posts: boolean): string {
  if (order === "recent") return posts ? "Las publicaciones más nuevas primero" : "El último mensaje primero";
  if (order === "priority") return "Crítico, urgente y alta primero";
  if (order === "oldest") return posts ? "Las publicaciones más antiguas primero" : "Lo que lleva más tiempo esperando primero";
  return posts ? "Plazo de Meta de 24 horas: lo que vence antes primero" : "Plazo de Meta de 7 días: lo que vence antes primero";
}

/**
 * Menú «Filtros» de la lista de chats (Mensajes directos, DM WhatsApp y Comentarios). Anatomía
 * del selector de cuenta: tarjeta Neo con grupos rotulados en mayúsculas y pistas de teclado.
 * Va en un portal para que la grilla de la vista (overflow oculto) no lo recorte.
 */
export function ChatFiltersMenu({
  value,
  onChange,
  networks,
  unreadCount = 0,
  showUnread = false,
  posts = false,
  showDeadline = true,
  disabled = false,
}: ChatFiltersMenuProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<CSSProperties>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const popoverId = `${id}-filtros`;

  const statuses: ChatStatusFilter[] = showUnread ? ["pending", "all", "unread"] : ["pending", "all"];
  const sorts: ChatSortOrder[] = showDeadline ? ["recent", "priority", "oldest", "deadline"] : ["recent", "priority", "oldest"];
  const showNetworks = networks.filter((network) => network.id !== "all").length > 1;
  const status = statuses.includes(value.status) ? value.status : "pending";
  const sort = sorts.includes(value.sort) ? value.sort : "recent";
  const effective: ChatFilters = { status, surface: value.surface, sort };
  const count = activeChatFilterCount(effective);

  const summary = [
    status === "unread" ? "No leídos" : status === "pending" ? "Solo pendientes" : "Todos",
    value.surface !== "all" ? networks.find((network) => network.id === value.surface)?.label : null,
    sort !== "recent" ? `orden: ${SORT_LABEL[sort].toLocaleLowerCase("es-CL")}` : null,
  ].filter(Boolean).join(", ");

  const place = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    // En teléfonos el menú lateral es una barra fija abajo: el menú termina sobre ella.
    const sidebar = document.querySelector<HTMLElement>(".app-sidebar")?.getBoundingClientRect();
    const bottomBarTop = sidebar && sidebar.width > sidebar.height && sidebar.top > window.innerHeight / 2 ? sidebar.top : undefined;
    const viewportHeight = bottomBarTop ?? window.innerHeight;
    const width = Math.min(340, viewportWidth - 24);
    let left = rect.right - width;
    if (left < 12) left = Math.min(rect.left, viewportWidth - width - 12);
    left = Math.max(12, left);
    const below = viewportHeight - rect.bottom - 18;
    const above = rect.top - 18;
    if (below < 300 && above > below) {
      setPosition({ left, width, bottom: viewportHeight - rect.top + 6, maxHeight: above });
    } else {
      setPosition({ left, width, top: rect.bottom + 6, maxHeight: Math.max(220, below) });
    }
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    // Al abrir, el foco va a la opción elegida del primer grupo.
    popoverRef.current?.querySelector<HTMLInputElement>("input:checked")?.focus({ preventScroll: true });
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  function close(returnFocus = true) {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }

  function onPopoverKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== "Tab") return;
    // El menú vive al final de <body>: al salir con Tab el foco vuelve al botón «Filtros».
    const focusable = [...(popoverRef.current?.querySelectorAll<HTMLElement>("input:checked, button:not(:disabled)") ?? [])];
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if ((!event.shiftKey && document.activeElement === last) || (event.shiftKey && document.activeElement === first)) {
      event.preventDefault();
      close();
    }
  }

  const update = (patch: Partial<ChatFilters>) => onChange({ ...effective, ...patch });

  return (
    <div className="chat-filters" ref={rootRef}>
      <button
        ref={triggerRef}
        className={`chat-filters__trigger${count ? " has-filters" : ""}`}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-label={`Filtros${count ? ` (${count} ${count === 1 ? "activo" : "activos"})` : ""}: ${summary}`}
        title={summary}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <FunnelSimple size={15} weight="bold" aria-hidden="true" />
        <span>Filtros</span>
        {count ? <span className="chat-filters__badge" aria-hidden="true">{count}</span> : null}
        <CaretDown size={13} weight="bold" className="chat-filters__caret" aria-hidden="true" />
      </button>
      {open ? createPortal(
        <div
          ref={popoverRef}
          id={popoverId}
          className="chat-filters__popover"
          role="dialog"
          aria-label="Filtros de la lista"
          style={position}
          onKeyDown={onPopoverKeyDown}
        >
          <header className="chat-filters__header">
            <strong>Filtros</strong>
            <button
              type="button"
              className="chat-filters__clear"
              onClick={() => update({ status: "all", surface: "all", sort: "recent" })}
              disabled={!count}
            >
              Limpiar
            </button>
          </header>
          <div className="chat-filters__body">
            <fieldset className="chat-filters__group">
              <legend>Estado</legend>
              <div className="chat-filters__segmented">
                {statuses.map((option) => (
                  <label key={option} className={option === status ? "is-active" : undefined}>
                    <input
                      type="radio"
                      name={`${id}-estado`}
                      value={option}
                      checked={option === status}
                      onChange={() => update({ status: option })}
                    />
                    <span>{option === "pending" ? "Pendientes" : STATUS_LABEL[option]}</span>
                    {option === "unread" && unreadCount ? <small>{unreadCount}</small> : null}
                  </label>
                ))}
              </div>
            </fieldset>

            {showNetworks ? (
              <fieldset className="chat-filters__group">
                <legend>Red</legend>
                <div className="chat-filters__options">
                  {networks.map((network) => {
                    const checked = network.id === value.surface;
                    return (
                      <label key={network.id} className={`chat-filters__option${checked ? " is-selected" : ""}`}>
                        <input
                          type="radio"
                          name={`${id}-red`}
                          value={network.id}
                          checked={checked}
                          onChange={() => update({ surface: network.id })}
                        />
                        <span className="chat-filters__icon" aria-hidden="true">
                          {network.platform
                            ? <SocialPlatformIcon platform={network.platform} size={16} weight="fill" />
                            : <ChatCircleDots size={16} weight="duotone" />}
                        </span>
                        <span className="chat-filters__copy">
                          <strong>{network.id === "all" ? "Todas las redes" : network.label}</strong>
                        </span>
                        <small className="chat-filters__count" title="En total, no solo por responder">{network.count} en total</small>
                        <Check size={14} weight="bold" className="chat-filters__check" aria-hidden="true" />
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ) : null}

            <fieldset className="chat-filters__group">
              <legend>Orden</legend>
              <div className="chat-filters__options">
                {sorts.map((option) => {
                  const checked = option === sort;
                  return (
                    <label key={option} className={`chat-filters__option${checked ? " is-selected" : ""}`}>
                      <input
                        type="radio"
                        name={`${id}-orden`}
                        value={option}
                        checked={checked}
                        onChange={() => update({ sort: option })}
                      />
                      <span className="chat-filters__copy">
                        <strong>{SORT_LABEL[option]}</strong>
                        <small>{sortDetail(option, posts)}</small>
                      </span>
                      <Check size={14} weight="bold" className="chat-filters__check" aria-hidden="true" />
                    </label>
                  );
                })}
              </div>
              <p className="chat-filters__note">Menciones en historias, reacciones y posible spam van siempre al final.</p>
            </fieldset>
          </div>
          <footer className="chat-filters__footer">
            <p className="chat-filters__keys" aria-hidden="true">
              <kbd>↑</kbd><kbd>↓</kbd> elegir · <kbd>Tab</kbd> grupo · <kbd>Esc</kbd> cerrar
            </p>
            <button type="button" className="chat-filters__done" onClick={() => close()}>Listo</button>
          </footer>
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
