/**
 * Notas internas del caso desde los chats (ideas de Vistasocial, diciembre 2026): antes solo se
 * escribían en el panel del caso de la Bandeja. Son para el equipo: nunca se envían al cliente ni a
 * Metricool o WhatsApp. Se guardan con la misma ruta del panel (`POST /api/interactions/:id/notes`).
 */
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { NotePencil } from "@phosphor-icons/react";
import type { InteractionDetail } from "../types";

function formatNoteDate(value: string): string {
  return new Date(value).toLocaleString("es-CL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function InternalNotesButton({
  detail,
  onAdd,
  disabled = false,
}: {
  detail: InteractionDetail;
  onAdd: (detail: InteractionDetail, text: string) => boolean | Promise<boolean>;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [anchor, setAnchor] = useState<CSSProperties>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const panelId = useId();
  const fieldId = useId();
  const notes = detail.internalNotes ?? [];

  // Otro caso: se cierra y se descarta la nota a medio escribir de ese caso.
  useEffect(() => {
    setOpen(false);
    setText("");
  }, [detail.id]);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => fieldRef.current?.focus());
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
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      setAnchor({
        left: Math.max(8, Math.min(rect.left, window.innerWidth - 368)),
        bottom: Math.max(8, window.innerHeight - rect.top + 8),
      });
    }
    setOpen(true);
  };

  const save = async () => {
    const value = text.trim();
    if (!value || saving) return;
    setSaving(true);
    try {
      if (await onAdd(detail, value)) setText("");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="internal-notes" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title="Notas para el equipo: el cliente no las ve"
      >
        <NotePencil size={16} weight="bold" aria-hidden="true" />
        Nota interna{notes.length ? <span className="internal-notes__count">{notes.length}</span> : null}
        {notes.length ? <span className="sr-only">: {notes.length === 1 ? "1 nota" : `${notes.length} notas`}</span> : null}
      </button>
      {open ? (
        <div className="internal-notes__panel" id={panelId} role="dialog" aria-label="Notas internas" style={anchor}>
          <p className="internal-notes__heading">Notas internas · solo las ve el equipo</p>
          {notes.length ? (
            <ol className="internal-notes__list">
              {[...notes].reverse().map((note) => (
                <li key={note.id}>
                  <div><strong>{note.authorName}</strong><time dateTime={note.createdAt}>{formatNoteDate(note.createdAt)}</time></div>
                  <p>{note.text}</p>
                </li>
              ))}
            </ol>
          ) : (
            <p className="internal-notes__empty">Aún no hay notas en este caso.</p>
          )}
          <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <label className="sr-only" htmlFor={fieldId}>Nueva nota interna</label>
            <textarea
              ref={fieldRef}
              id={fieldId}
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  void save();
                }
              }}
              placeholder="Contexto para quien siga el caso (Ctrl + Enter guarda)"
              rows={3}
              maxLength={2000}
              disabled={disabled || saving}
            />
            <button className="button button--secondary" type="submit" disabled={disabled || saving || !text.trim()}>
              {saving ? "Guardando…" : "Guardar nota"}
            </button>
          </form>
        </div>
      ) : null}
    </div>
  );
}
