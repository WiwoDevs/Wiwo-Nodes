/**
 * Resumen de la conversación con IA (ideas de Vistasocial, diciembre 2026). Solo se pide al
 * pulsar el botón; el servidor lo guarda en caché por contexto exacto, nunca escribe el caso y
 * usa el mismo proveedor y enmascarado que la recomendación de respuesta. Con la IA apagada o la
 * marca sin autorizar, el botón sigue visible y el panel lo dice con claridad.
 */
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { ArrowClockwise, Sparkle, WarningCircle } from "@phosphor-icons/react";
import { loadAiAvailability, requestAiConversationSummary, type AiAvailability, type AiConversationSummary } from "../lib/api";
import { BusyOrb } from "./ThinkingOrb";

type SummaryState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; summary: AiConversationSummary }
  | { status: "error"; message: string };

const TONE_LABEL: Record<AiConversationSummary["tono"], string> = {
  positivo: "Cliente conforme",
  neutro: "Tono neutro",
  negativo: "Cliente molesto",
};

/** Por qué no hay resumen con IA para esta cuenta, en palabras simples; undefined si está disponible. */
export function summaryUnavailableReason(availability: AiAvailability | null, accountId: string): string | undefined {
  if (!availability) return undefined;
  if (availability.reason === "disabled") return "La IA está apagada en este servidor.";
  if (availability.reason === "missing_api_key") return "Falta la clave del proveedor de IA en el servidor.";
  if (availability.reason === "no_brands") return "Esta marca no está autorizada para usar la IA.";
  if (!availability.replyDrafts) return "Tu rol no puede usar la IA en los casos.";
  if (!availability.accountIds.includes(accountId)) return "Esta marca no está autorizada para usar la IA.";
  return undefined;
}

export function ConversationSummaryButton({ interactionId, accountId }: { interactionId: string; accountId: string }) {
  const [availability, setAvailability] = useState<AiAvailability | null>(null);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<SummaryState>({ status: "idle" });
  const [anchor, setAnchor] = useState<CSSProperties>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const requestRef = useRef(0);
  const panelId = useId();

  useEffect(() => {
    let cancelled = false;
    void loadAiAvailability().then((result) => {
      if (!cancelled) setAvailability(result);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Otra conversación: se cierra y se olvida el resumen anterior.
  useEffect(() => {
    requestRef.current += 1;
    setOpen(false);
    setState({ status: "idle" });
  }, [interactionId]);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => panelRef.current?.focus());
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

  const unavailable = summaryUnavailableReason(availability, accountId);

  const generate = (regenerate: boolean) => {
    const requestId = ++requestRef.current;
    setState({ status: "loading" });
    requestAiConversationSummary(interactionId, regenerate)
      .then((summary) => {
        if (requestRef.current === requestId) setState({ status: "ready", summary });
      })
      .catch((error: unknown) => {
        if (requestRef.current === requestId) {
          setState({ status: "error", message: error instanceof Error ? error.message : "No fue posible generar el resumen." });
        }
      });
  };

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - 388));
      // Abre hacia arriba si hay sitio (compositor abajo); si no, hacia abajo.
      setAnchor(rect.top > 320
        ? { left, bottom: Math.max(8, window.innerHeight - rect.top + 8) }
        : { left, top: rect.bottom + 8 });
    }
    setOpen(true);
    if (!unavailable && state.status === "idle") generate(false);
  };

  return (
    <div className="conversation-summary" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title={unavailable ? `Resumen con IA no disponible: ${unavailable}` : "Resumir la conversación con IA (no se guarda en el caso)"}
      >
        <Sparkle size={16} weight="bold" aria-hidden="true" />
        Resumen IA
        {unavailable ? <span className="sr-only"> (no disponible)</span> : null}
      </button>
      {open ? (
        <div
          ref={panelRef}
          className="conversation-summary__panel"
          id={panelId}
          role="dialog"
          aria-label="Resumen de la conversación con IA"
          aria-busy={state.status === "loading"}
          tabIndex={-1}
          style={anchor}
        >
          <p className="conversation-summary__heading">Resumen de la conversación · solo para el equipo</p>
          {unavailable ? (
            <p className="conversation-summary__notice" role="status">
              <WarningCircle size={16} weight="bold" aria-hidden="true" />
              <span><strong>Resumen con IA no disponible.</strong> {unavailable}</span>
            </p>
          ) : state.status === "loading" || state.status === "idle" ? (
            <p className="conversation-summary__loading" role="status"><BusyOrb /> Leyendo la conversación…</p>
          ) : state.status === "error" ? (
            <div className="conversation-summary__notice" role="alert">
              <WarningCircle size={16} weight="bold" aria-hidden="true" />
              <span>{state.message}</span>
            </div>
          ) : (
            <div className="conversation-summary__body" aria-live="polite">
              <p>{state.summary.resumen}</p>
              {state.summary.puntos.length ? (
                <ul>{state.summary.puntos.map((point, index) => <li key={index}>{point}</li>)}</ul>
              ) : null}
              {state.summary.pendiente ? (
                <p className="conversation-summary__pending"><strong>Pendiente:</strong> {state.summary.pendiente}</p>
              ) : (
                <p className="conversation-summary__pending">Sin pendientes según la conversación.</p>
              )}
              <p className="conversation-summary__meta">
                {TONE_LABEL[state.summary.tono]} · {state.summary.mensajes === 1 ? "1 mensaje" : `${state.summary.mensajes} mensajes`} · Generado por IA: revísalo con la conversación.
              </p>
            </div>
          )}
          {!unavailable && (state.status === "ready" || state.status === "error") ? (
            <button className="button button--secondary conversation-summary__again" type="button" onClick={() => generate(true)}>
              <ArrowClockwise size={14} weight="bold" aria-hidden="true" />
              {state.status === "error" ? "Reintentar" : "Volver a resumir"}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
