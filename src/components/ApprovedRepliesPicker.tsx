/**
 * Respuestas aprobadas de la marca en el compositor (ideas de Vistasocial, diciembre 2026): el QA
 * aprobado y vigente del canal del caso, con búsqueda, para insertarlo a mano sin depender de la IA.
 * La marca y el primer nombre del cliente ya vienen completados por el servidor. No envía nada.
 */
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ChatCenteredText, MagnifyingGlass } from "@phosphor-icons/react";
import { requestApprovedReplies, type ApprovedReply } from "../lib/api";
import { BusyOrb } from "./ThinkingOrb";

type LoadState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; replies: ApprovedReply[] }
  | { status: "error"; message: string };

function normalize(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("es-CL");
}

export function ApprovedRepliesPicker({
  interactionId,
  onPick,
  disabled = false,
}: {
  interactionId: string;
  onPick: (text: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [state, setState] = useState<LoadState>({ status: "idle" });
  const [anchor, setAnchor] = useState<CSSProperties>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const loadedFor = useRef<string | null>(null);
  const panelId = useId();

  // Otro caso: la lista se vuelve a pedir la próxima vez que se abra.
  useEffect(() => {
    loadedFor.current = null;
    setState({ status: "idle" });
    setOpen(false);
    setQuery("");
  }, [interactionId]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  useEffect(() => {
    if (!open || loadedFor.current === interactionId) return;
    loadedFor.current = interactionId;
    let cancelled = false;
    setState({ status: "loading" });
    requestApprovedReplies(interactionId)
      .then((replies) => { if (!cancelled) setState({ status: "ready", replies }); })
      .catch((error: unknown) => {
        loadedFor.current = null;
        if (!cancelled) setState({ status: "error", message: error instanceof Error ? error.message : "No se pudieron cargar las respuestas." });
      });
    return () => { cancelled = true; };
  }, [open, interactionId]);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => searchRef.current?.focus());
    const closeOnOutside = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    const close = () => setOpen(false);
    document.addEventListener("mousedown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    // El compositor recorta lo que se sale: el panel se fija a la ventana, sobre el botón.
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      setAnchor({
        right: Math.max(8, window.innerWidth - rect.right),
        bottom: Math.max(8, window.innerHeight - rect.top + 8),
      });
    }
    setOpen(true);
  };

  const replies = state.status === "ready" ? state.replies : [];
  const needle = normalize(query.trim());
  const visible = needle
    ? replies.filter((reply) => normalize(`${reply.intent} ${reply.text}`).includes(needle))
    : replies;

  const pick = (reply: ApprovedReply) => {
    onPick(reply.text);
    setOpen(false);
    setQuery("");
  };

  const focusItem = (index: number) => {
    const items = listRef.current?.querySelectorAll<HTMLButtonElement>("button");
    if (!items?.length) return;
    items[Math.max(0, Math.min(items.length - 1, index))]?.focus();
  };

  const onListKeyDown = (event: ReactKeyboardEvent<HTMLUListElement>) => {
    const items = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown") { event.preventDefault(); focusItem(current + 1); }
    else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (current <= 0) searchRef.current?.focus();
      else focusItem(current - 1);
    }
  };

  return (
    <div className="approved-replies" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="emoji-picker__trigger"
        onClick={toggle}
        disabled={disabled}
        aria-label="Insertar respuesta aprobada"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title="Respuestas aprobadas de la marca"
      >
        <ChatCenteredText size={20} weight={open ? "fill" : "regular"} aria-hidden="true" />
      </button>
      {open ? (
        <div className="approved-replies__panel" id={panelId} role="dialog" aria-label="Respuestas aprobadas" style={anchor}>
          <p className="approved-replies__heading">Respuestas aprobadas de la marca</p>
          <label className="approved-replies__search">
            <MagnifyingGlass size={14} aria-hidden="true" />
            <span className="sr-only">Buscar respuesta</span>
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") { event.preventDefault(); focusItem(0); }
                else if (event.key === "Enter" && visible[0]) { event.preventDefault(); pick(visible[0]); }
              }}
              placeholder="Buscar por tema o texto"
              autoComplete="off"
            />
          </label>
          {state.status === "loading" || state.status === "idle" ? (
            <p className="approved-replies__note"><BusyOrb size="xs" /> Cargando…</p>
          ) : state.status === "error" ? (
            <p className="approved-replies__note" role="alert">{state.message}</p>
          ) : !replies.length ? (
            <p className="approved-replies__note">
              Esta marca no tiene respuestas aprobadas vigentes para este canal. Se cargan en Clientes → Archivos, en el libro de QA.
            </p>
          ) : !visible.length ? (
            <p className="approved-replies__note">Ninguna respuesta coincide con «{query.trim()}».</p>
          ) : (
            <ul className="approved-replies__list" ref={listRef} onKeyDown={onListKeyDown} aria-label="Respuestas">
              {visible.map((reply) => (
                <li key={reply.id}>
                  <button type="button" onClick={() => pick(reply)} title={reply.text}>
                    <strong>{reply.intent}</strong>
                    <span>{reply.text}</span>
                    {reply.expiresAt ? (
                      <small>Vigente hasta el {new Date(reply.expiresAt).toLocaleDateString("es-CL")}</small>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="approved-replies__hint">Se inserta en el texto para que lo revises antes de enviar.</p>
        </div>
      ) : null}
    </div>
  );
}
