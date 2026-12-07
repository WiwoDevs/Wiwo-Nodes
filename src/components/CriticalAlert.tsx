/**
 * Alerta de críticos en la barra superior (pedido del usuario, diciembre 2026): cuando hay mensajes
 * críticos sin responder (palabra gatillo: demanda, ley, funa…) aparece una alerta roja que
 * parpadea, para todas las personas y todas las cuentas que pueden ver (no depende de «Cuentas En
 * SAC / Todas»). No se puede cerrar: se va sola cuando cada caso se responde o se resuelve.
 * En vivo: se recalcula a los pocos segundos de cada cambio de la bandeja (el aviso SSE del
 * servidor, que solo trae la revisión) y cada 30 s como respaldo. Nunca suena.
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { WarningOctagon } from "@phosphor-icons/react";
import { getOpenCriticalCases, INBOX_STREAM_URL, type OpenCriticalCase } from "../lib/api";
import { notificationAge } from "../lib/notifications";
import { platformLabel, SocialPlatformIcon } from "./SocialPlatformIcon";

type CriticalAlertProps = {
  /** Abre el mensaje en su chat (Mensajes directos, Comentarios o DM WhatsApp). */
  onOpen: (item: OpenCriticalCase) => void;
};

const KIND_LABEL: Record<OpenCriticalCase["kind"], string> = { dm: "Mensaje directo", comment: "Comentario", review: "Reseña" };

export function CriticalAlert({ onOpen }: CriticalAlertProps) {
  const [cases, setCases] = useState<OpenCriticalCase[]>([]);
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  const load = useCallback(async () => {
    try {
      setCases(await getOpenCriticalCases());
      setNow(Date.now());
    } catch {
      // Sin conexión se mantiene lo último conocido: la alerta no desaparece por un error.
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 30_000);
    let source: EventSource | null = null;
    let pending: number | undefined;
    const schedule = () => {
      window.clearTimeout(pending);
      pending = window.setTimeout(() => void load(), 2_000);
    };
    const connect = () => {
      if (source || typeof EventSource === "undefined" || document.visibilityState !== "visible") return;
      source = new EventSource(INBOX_STREAM_URL);
      source.addEventListener("revision", schedule);
    };
    const disconnect = () => {
      source?.close();
      source = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        connect();
        void load();
      } else disconnect();
    };
    connect();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(pending);
      document.removeEventListener("visibilitychange", onVisibility);
      disconnect();
    };
  }, [load]);

  useEffect(() => {
    if (!cases.length) setOpen(false);
  }, [cases.length]);

  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!cases.length) return null;
  const label = cases.length === 1 ? "1 crítico" : `${cases.length} críticos`;
  const accounts = new Set(cases.map((item) => item.accountId)).size;

  return (
    <div className="critical-alert" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="critical-alert__button"
        aria-label={`Alerta: ${label} sin responder en ${accounts === 1 ? "1 cuenta" : `${accounts} cuentas`}`}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={panelId}
        title="Mensajes críticos sin responder"
        onClick={() => setOpen((value) => !value)}
      >
        <WarningOctagon size={17} weight="fill" aria-hidden="true" />
        <span>{label}</span>
      </button>
      <span className="sr-only" aria-live="polite">{label} sin responder</span>
      {open ? (
        <div className="notifications-popover critical-alert__popover" id={panelId} role="dialog" aria-label="Mensajes críticos sin responder">
          <header className="notifications-popover__head">
            <strong>Críticos sin responder</strong>
            <span className="critical-alert__count">{cases.length}</span>
          </header>
          <ol className="notifications-popover__list">
            {cases.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="notification-item critical-alert__item"
                  onClick={() => {
                    setOpen(false);
                    onOpen(item);
                  }}
                >
                  <span className="critical-alert__network" aria-hidden="true">
                    <SocialPlatformIcon platform={item.platform} size={16} weight="fill" />
                  </span>
                  <span className="notification-item__body">
                    <span className="notification-item__title">
                      <strong>{item.brandName}</strong>
                      <span> · {KIND_LABEL[item.kind]} · {platformLabel(item.platform)}</span>
                    </span>
                    <span className="notification-item__who">{item.customerName}</span>
                    <span className="classification-tags">
                      <span className="classification-tag classification-tag--critical">Crítico · {item.trigger}</span>
                    </span>
                  </span>
                  <span className="notification-item__meta">
                    <time dateTime={item.createdAt} title={new Date(item.createdAt).toLocaleString("es-CL")}>{notificationAge(item.createdAt, now)}</time>
                  </span>
                </button>
              </li>
            ))}
          </ol>
          <footer className="notifications-popover__foot">
            <span>Se quita sola cuando se responden o resuelven.</span>
          </footer>
        </div>
      ) : null}
    </div>
  );
}
