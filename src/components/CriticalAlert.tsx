/**
 * Alerta de críticos en la barra superior (pedido del usuario, diciembre 2026): cuando hay mensajes
 * críticos sin responder (palabra gatillo: demanda, ley, funa…) aparece una alerta roja que
 * parpadea, para todas las personas. Sigue lo que cada una está viendo (pedido del usuario,
 * diciembre 2026: «depende de si el que ve los críticos tiene todas las cuentas o solo las del
 * SAC»): con «En SAC» (o «Mis cuentas») cuenta las cuentas En SAC y con «Todas», todas, igual que el
 * Dashboard; el panel dice cuántos quedan fuera. No se puede cerrar: se va sola cuando cada caso se
 * responde o se resuelve.
 * En vivo: se recalcula a los pocos segundos de cada cambio de la bandeja (el aviso SSE del
 * servidor, que solo trae la revisión) y cada 30 s como respaldo. Nunca suena.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Archive, WarningOctagon } from "@phosphor-icons/react";
import { archiveOldCriticalCases, getOpenCriticalCases, INBOX_STREAM_URL, type OpenCriticalCase } from "../lib/api";
import { confirmAction } from "../lib/confirm";
import { BusyOrb } from "./ThinkingOrb";
import { criticalCasesInScope } from "../lib/critical-scope";
import { notificationAge } from "../lib/notifications";
import { platformLabel, SocialPlatformIcon } from "./SocialPlatformIcon";

type CriticalAlertProps = {
  /** Abre el mensaje en su chat (Mensajes directos, Comentarios o DM WhatsApp). */
  onOpen: (item: OpenCriticalCase) => void;
  /** Puede archivar los de más de 7 días (permiso de archivar vencidos). */
  canArchive?: boolean;
  /** Resultado del archivado para el aviso de la app. */
  onArchived?: (message: string, tone: "success" | "error") => void;
  /** Abre la Bandeja en «Críticos» con el alcance pedido. */
  onOpenInbox?: (scope: "sac" | "all") => void;
  /** Cuentas En SAC cuando la persona trabaja con ellas; sin esto, todas las que puede ver. */
  scopeAccountIds?: ReadonlySet<string> | null;
};

const OLD_AFTER_MS = 7 * 24 * 60 * 60_000;

const KIND_LABEL: Record<OpenCriticalCase["kind"], string> = { dm: "Mensaje directo", comment: "Comentario", review: "Reseña" };

export function CriticalAlert({ onOpen, canArchive = false, onArchived, onOpenInbox, scopeAccountIds = null }: CriticalAlertProps) {
  const [archiving, setArchiving] = useState(false);
  const [allCases, setCases] = useState<OpenCriticalCase[]>([]);
  const cases = useMemo(() => criticalCasesInScope(allCases, scopeAccountIds), [allCases, scopeAccountIds]);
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

  const archiveOld = async () => {
    // Solo lo que cuenta la alerta: con En SAC no archiva críticos de otras cuentas.
    const archiveIds = scopeAccountIds ? [...scopeAccountIds] : undefined;
    setArchiving(true);
    try {
      const preview = await archiveOldCriticalCases(true, archiveIds);
      if (!preview.eligible) {
        onArchived?.("No hay críticos de más de 7 días por archivar.", "success");
        return;
      }
      const confirmed = await confirmAction({
        title: "Archivar críticos de más de 7 días",
        message: `Se archivarán ${preview.eligible === 1 ? "1 mensaje crítico" : `${preview.eligible} mensajes críticos`} sin responder de hace más de 7 días. Quedan como resueltos («Crítico de más de 7 días archivado»), dejan la alerta y la Bandeja y se pueden reabrir. No se envía nada al cliente.`,
        confirmLabel: "Archivar",
      });
      if (!confirmed) return;
      const result = await archiveOldCriticalCases(false, archiveIds);
      onArchived?.(`${result.archived === 1 ? "Se archivó 1 crítico" : `Se archivaron ${result.archived} críticos`} de más de 7 días.`, "success");
      await load();
    } catch (caught) {
      onArchived?.(caught instanceof Error ? `No se pudieron archivar: ${caught.message}` : "No se pudieron archivar los críticos.", "error");
    } finally {
      setArchiving(false);
    }
  };

  if (!cases.length) return null;
  const oldCount = cases.filter((item) => now - Date.parse(item.createdAt) > OLD_AFTER_MS).length;
  const label = cases.length === 1 ? "1 crítico" : `${cases.length} críticos`;
  const accounts = new Set(cases.map((item) => item.accountId)).size;
  const outside = allCases.length - cases.length;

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
          <p className="critical-alert__scope">
            {label} en {scopeAccountIds ? "las cuentas En SAC" : "todas las cuentas"}{accounts > 1 ? ` (${accounts} cuentas)` : ""}.
            {onOpenInbox ? (
              <button type="button" onClick={() => { setOpen(false); onOpenInbox(scopeAccountIds ? "sac" : "all"); }}>Ver en la Bandeja</button>
            ) : null}
            {outside ? (
              onOpenInbox ? (
                <button type="button" onClick={() => { setOpen(false); onOpenInbox("all"); }}>{outside} más fuera de En SAC: ver todas</button>
              ) : <span>{outside} más fuera de En SAC.</span>
            ) : null}
          </p>
          <ol className="notifications-popover__list">
            {cases.map((item) => (
              <li key={item.id} className={now - Date.parse(item.createdAt) > OLD_AFTER_MS ? "is-old" : undefined}>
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
          <footer className="notifications-popover__foot critical-alert__foot">
            {oldCount ? (
              <span>{oldCount === 1 ? "1 es" : `${oldCount} son`} de hace más de 7 días.</span>
            ) : (
              <span>Se quita sola cuando se responden o resuelven.</span>
            )}
            {oldCount && canArchive ? (
              <button type="button" onClick={() => void archiveOld()} disabled={archiving}>
                {archiving ? <BusyOrb /> : <Archive size={15} weight="bold" aria-hidden="true" />} Archivar los de más de 7 días
              </button>
            ) : null}
          </footer>
        </div>
      ) : null}
    </div>
  );
}
