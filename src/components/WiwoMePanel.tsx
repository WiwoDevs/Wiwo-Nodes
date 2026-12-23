/**
 * Configuración → Integraciones → «wiwo.me · Live» (pedido del usuario, diciembre 2026: conectar
 * wiwo.sac con wiwo.me sin entrar al servidor). Un admin pega la llave que creó en wiwo.me; se guarda
 * cifrada y no se vuelve a mostrar. Solo admins.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ArrowSquareOut, PlugsConnected, X } from "@phosphor-icons/react";
import { connectWiwoMe, disconnectWiwoMe, loadWiwoMeConnection, type WiwoMeConnectionView } from "../lib/api";
import { confirmAction } from "../lib/confirm";
import { BusyOrb } from "./ThinkingOrb";

const KEYS_URL = "https://wiwo.me/admin?seccion=apps";
const number = new Intl.NumberFormat("es-CL");

function when(iso: string) {
  return new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

function dayName(day: string) {
  return new Intl.DateTimeFormat("es-CL", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
}

/** Qué pasó con el último envío, en palabras. */
function lastSend({ lastResult }: WiwoMeConnectionView): { tone: "ok" | "warn"; text: string } {
  if (lastResult.error === "invalid_key") {
    return { tone: "warn", text: "wiwo.me ya no reconoce la llave (pudo ser revocada). Crea otra y pégala aquí." };
  }
  if (lastResult.error === "unreachable") {
    return { tone: "warn", text: "El último envío no se completó. Se reintenta solo cada hora." };
  }
  if (!lastResult.checkedAt) return { tone: "ok", text: "Haciendo el primer envío…" };
  if (!lastResult.day) return { tone: "ok", text: "Todavía no hay mensajes respondidos en los últimos 7 días para enviar." };
  const count = lastResult.replied ?? 0;
  const sent = `${dayName(lastResult.day)}: ${number.format(count)} ${count === 1 ? "mensaje respondido" : "mensajes respondidos"}`;
  return lastResult.goals
    ? { tone: "ok", text: `Último día enviado, ${sent}.` }
    : { tone: "warn", text: `Último día listo, ${sent}. Ninguna meta de wiwo.me lo recibió: crea una en Live con «Sola, con SAC», o revisa que ese día esté dentro de sus fechas. Se vuelve a intentar cada hora.` };
}

export function WiwoMePanel({
  onClose,
  onChanged,
  onNotify,
}: {
  onClose: () => void;
  onChanged: (connection: WiwoMeConnectionView | null) => void;
  onNotify: (tone: "success" | "warning", title: string, detail?: string) => void;
}) {
  const [connection, setConnection] = useState<WiwoMeConnectionView | null | undefined>(undefined);
  const [demo, setDemo] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  const show = useCallback((value: { connection: WiwoMeConnectionView | null; demo: boolean }) => {
    setConnection(value.connection);
    setDemo(value.demo);
    onChanged(value.connection);
  }, [onChanged]);

  useEffect(() => {
    let cancelled = false;
    loadWiwoMeConnection()
      .then((value) => { if (!cancelled) show(value); })
      .catch((reason: unknown) => { if (!cancelled) setLoadError(reason instanceof Error ? reason.message : "No se pudo leer la conexión."); });
    return () => { cancelled = true; };
  }, [show]);

  // El primer envío sigue de fondo: se relee hasta que termine.
  const waiting = Boolean(connection && !connection.lastResult.checkedAt);
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => { void loadWiwoMeConnection().then(show).catch(() => undefined); }, 4_000);
    return () => window.clearInterval(timer);
  }, [waiting, show]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector('[role="alertdialog"]')) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function handleConnect(event: FormEvent) {
    event.preventDefault();
    if (!key.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      show(await connectWiwoMe(key.trim()));
      setKey("");
      setEditing(false);
      onNotify("success", "wiwo.me conectado", "Se están enviando los últimos 7 días cerrados.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo conectar con wiwo.me.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnect() {
    const accepted = await confirmAction({
      title: "¿Desconectar wiwo.me?",
      message: "wiwo.sac deja de enviar los mensajes respondidos a Live. Lo que ya se envió queda en wiwo.me.",
      confirmLabel: "Desconectar",
      tone: "danger",
    });
    if (!accepted) return;
    setBusy(true);
    setError(null);
    try {
      show(await disconnectWiwoMe());
      setEditing(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo desconectar wiwo.me.");
    } finally {
      setBusy(false);
    }
  }

  const status = connection ? lastSend(connection) : null;
  const showForm = connection === null || editing;

  return (
    <div className="account-credentials-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="account-credentials-panel whatsapp-lines wiwo-me-panel" role="dialog" aria-modal="true" aria-labelledby="wiwo-me-title">
        <header>
          <span className="account-credentials-panel__icon">
            <PlugsConnected size={20} weight="fill" aria-hidden="true" />
          </span>
          <div>
            <p className="view-header__eyebrow">Solo admins</p>
            <h2 id="wiwo-me-title">wiwo.me · Live</h2>
            <p>Una vez al día, wiwo.sac le cuenta a wiwo.me cuántos mensajes se respondieron y cuántos respondió cada persona. Solo números y correos del equipo: nunca textos ni datos de clientes.</p>
          </div>
          <button className="icon-button" type="button" aria-label="Cerrar conexión con wiwo.me" onClick={onClose}>
            <X size={16} weight="bold" aria-hidden="true" />
          </button>
        </header>

        {loadError ? <p className="metricool-import__notice metricool-import__notice--error" role="alert">{loadError}</p> : null}
        {connection === undefined && !loadError ? <p className="metricool-import__loading"><BusyOrb /> Cargando conexión…</p> : null}

        {connection && status ? (
          <div className="wiwo-me-panel__status">
            <p><strong>Conectado</strong> · llave terminada en {connection.keyHint}, desde el {when(connection.connectedAt)}</p>
            <p className={`wiwo-me-panel__last wiwo-me-panel__last--${status.tone}`} role="status">{status.text}</p>
          </div>
        ) : null}

        {showForm ? (
          <form className="wiwo-me-panel__form" onSubmit={(event) => void handleConnect(event)} autoComplete="off">
            <ol>
              <li>
                En wiwo.me, abre <a href={KEYS_URL} target="_blank" rel="noreferrer">Admin → Apps conectadas <ArrowSquareOut size={13} aria-hidden="true" /></a>, elige <strong>Wiwo SAC</strong> y toca <strong>Crear llave</strong>.
              </li>
              <li>Copia la llave (se muestra una sola vez) y pégala aquí.</li>
            </ol>
            <label className="form-field">
              <span>Llave de wiwo.me</span>
              <input
                type="password"
                value={key}
                onChange={(event) => setKey(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder="wmcp_…"
                required
                disabled={busy || demo}
                aria-describedby="wiwo-me-key-help"
              />
              <small id="wiwo-me-key-help">
                {demo ? "En modo demo no se conecta: los datos son ficticios." : "Se comprueba con wiwo.me antes de guardarla. Queda cifrada y no se vuelve a mostrar."}
              </small>
            </label>
            {error ? <p className="metricool-import__notice metricool-import__notice--error" role="alert">{error}</p> : null}
            <div className="metricool-import__actions">
              {editing ? <button className="button button--secondary" type="button" onClick={() => { setEditing(false); setError(null); setKey(""); }} disabled={busy}>Cancelar</button> : null}
              <button className="button button--primary" type="submit" disabled={busy || demo || !key.trim()}>
                {busy ? <BusyOrb /> : null} {busy ? "Comprobando…" : "Conectar"}
              </button>
            </div>
          </form>
        ) : connection ? (
          <>
            {error ? <p className="metricool-import__notice metricool-import__notice--error" role="alert">{error}</p> : null}
            <div className="metricool-import__actions">
              <button className="button button--secondary" type="button" onClick={() => void handleDisconnect()} disabled={busy}>Desconectar</button>
              <button className="button button--secondary" type="button" onClick={() => setEditing(true)} disabled={busy}>Cambiar llave</button>
            </div>
          </>
        ) : null}
      </section>
    </div>
  );
}
