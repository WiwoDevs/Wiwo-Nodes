/**
 * «Más» del compositor de los chats (user's request, diciembre 2026: «cambiarías el diseño del
 * chat?» → «hazlo»): a la vista quedan solo Enviar y Resolver; Escalar, Guardar borrador, la nota
 * interna, las etiquetas del reporte y el nivel viven aquí. Es un panel con controles (no un menú
 * de opciones): se abre hacia arriba, Esc lo cierra y devuelve el foco al botón.
 */
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { DotsThree } from "@phosphor-icons/react";

export function ChatMoreMenu({
  badge,
  badgeLabel,
  disabled = false,
  children,
}: {
  /** Algo que conviene ver sin abrir (p. ej. cuántas notas internas tiene el caso). */
  badge?: number;
  badgeLabel?: string;
  disabled?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<CSSProperties>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return undefined;
    requestAnimationFrame(() => panelRef.current?.querySelector<HTMLElement>("button:not(:disabled), select:not(:disabled), input:not(:disabled)")?.focus());
    const closeOnOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      // Los paneles que abre algo de adentro (nota interna, etiquetas) se pintan dentro del mismo nodo.
      if (!rootRef.current?.contains(target)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Un panel abierto adentro (la nota interna) se cierra primero.
      if (panelRef.current?.querySelector('[role="dialog"]')) return;
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    const onResize = () => setOpen(false);
    document.addEventListener("mousedown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape, true);
      window.removeEventListener("resize", onResize);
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
        right: Math.max(8, window.innerWidth - rect.right),
        bottom: Math.max(8, window.innerHeight - rect.top + 8),
      });
    }
    setOpen(true);
  };

  return (
    <div className="chat-more" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="chat-more__trigger"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-haspopup="dialog"
        disabled={disabled}
        title="Escalar, guardar borrador, nota interna, etiquetas y nivel"
      >
        <DotsThree size={18} weight="bold" aria-hidden="true" />
        Más
        {badge ? <span className="chat-more__badge" aria-hidden="true">{badge}</span> : null}
        {badge && badgeLabel ? <span className="sr-only">: {badgeLabel}</span> : null}
      </button>
      {open ? (
        <div ref={panelRef} className="chat-more__panel" id={panelId} role="dialog" aria-label="Más acciones del caso" style={anchor}>
          {children(close)}
        </div>
      ) : null}
    </div>
  );
}
