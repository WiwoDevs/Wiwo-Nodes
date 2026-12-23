/**
 * Conexión de una marca con su subcuenta de WiWO Talk (Boost) para la respuesta privada a
 * comentarios de Instagram/Facebook. La usan el Asistente IA de la marca y Configuración →
 * Integraciones (pedido del usuario, diciembre 2026). Conectar, cambiar la clave y quitar son solo
 * para admins; el token se guarda cifrado y no vuelve al navegador.
 */
import { useState } from "react";
import { ArrowClockwise, Copy, LinkSimple, Trash } from "@phosphor-icons/react";
import {
  connectCommentDm,
  removeCommentDmConnection,
  rotateCommentDmSecret,
  type CommentDmConnectionView,
} from "../lib/api";
import { confirmAction } from "../lib/confirm";
import { BusyOrb } from "./ThinkingOrb";

type Toast = { tone: "success" | "warning"; title: string; detail: string };

export function CommentDmConnectionCard({
  brandId,
  brandName,
  connection,
  isAdmin,
  onConnection,
  onToast,
}: {
  brandId: string;
  brandName: string;
  connection: CommentDmConnectionView | null;
  isAdmin: boolean;
  onConnection: (connection: CommentDmConnectionView | null) => void;
  onToast: (toast: Toast) => void;
}) {
  const [locationId, setLocationId] = useState(connection?.locationId ?? "");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);

  async function connect() {
    if (!locationId.trim() || !token.trim()) return;
    setBusy(true);
    try {
      const value = await connectCommentDm(brandId, locationId.trim(), token.trim());
      onConnection(value);
      setToken("");
      onToast({ tone: "success", title: "WiWO Talk conectado", detail: `${brandName}: ${value.locationName ?? value.locationId}. Falta pegar la dirección en el workflow de la subcuenta.` });
    } catch (error) {
      onToast({ tone: "warning", title: "No se pudo conectar", detail: error instanceof Error ? error.message : "Error desconocido." });
    } finally {
      setBusy(false);
    }
  }

  async function rotate() {
    if (!(await confirmAction({ title: "¿Crear una clave nueva para el aviso?", message: "La dirección actual deja de funcionar de inmediato: hay que pegar la nueva en el workflow de WiWO Talk.", confirmLabel: "Crear clave nueva", tone: "danger" }))) return;
    setBusy(true);
    try {
      onConnection(await rotateCommentDmSecret(brandId));
    } catch (error) {
      onToast({ tone: "warning", title: "No se pudo cambiar la clave", detail: error instanceof Error ? error.message : "Error desconocido." });
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!(await confirmAction({ title: `¿Quitar la conexión de ${brandName}?`, message: "wiwo.sac deja de responder comentarios por privado y olvida el token. Desactiva también el workflow en WiWO Talk.", confirmLabel: "Quitar", tone: "danger" }))) return;
    setBusy(true);
    try {
      await removeCommentDmConnection(brandId);
      onConnection(null);
    } catch (error) {
      onToast({ tone: "warning", title: "No se pudo quitar", detail: error instanceof Error ? error.message : "Error desconocido." });
    } finally {
      setBusy(false);
    }
  }

  const webhookUrl = connection?.webhookSecret
    ? `${window.location.origin}${connection.webhookPath}?key=${encodeURIComponent(connection.webhookSecret)}`
    : null;

  if (!connection) {
    return isAdmin ? (
      <div className="comment-dm__connect">
        <p>Conecta la subcuenta de WiWO Talk de {brandName} (con su Instagram conectado en Boost). El token necesita permisos de contactos, campos personalizados, subcuenta y lectura de mensajes (para las fotos de perfil); se guarda cifrado y no vuelve a mostrarse.</p>
        <div className="ai-agent-grid">
          <label className="form-field"><span>Location ID de la subcuenta</span><input value={locationId} maxLength={64} onChange={(event) => setLocationId(event.target.value)} placeholder="Está en la dirección de Boost: …/location/<id>/…" /></label>
          <label className="form-field"><span>Token de integración privada</span><input type="password" autoComplete="off" value={token} maxLength={256} onChange={(event) => setToken(event.target.value)} placeholder="pit-…" /></label>
        </div>
        <button type="button" className="button button--secondary" onClick={() => void connect()} disabled={busy || !locationId.trim() || !token.trim()}>
          {busy ? <BusyOrb /> : <LinkSimple size={16} aria-hidden="true" />} Conectar
        </button>
      </div>
    ) : (
      <p className="comment-dm__status">Esta marca aún no está conectada a WiWO Talk. Pídele a un admin que la conecte en Configuración → Integraciones; mientras tanto puedes dejar elegidas las publicaciones.</p>
    );
  }

  return (
    <>
      <div className={`comment-dm__connection comment-dm__connection--${connection.status}`}>
        <div>
          <strong>WiWO Talk · {connection.locationName ?? connection.locationId}</strong>
          <small>
            Token terminado en {connection.tokenHint}
            {connection.lastWebhookAt ? ` · último aviso ${new Date(connection.lastWebhookAt).toLocaleString("es-CL")}` : " · todavía no llega ningún aviso del workflow"}
            {connection.status === "error" && connection.lastError ? ` · error: ${connection.lastError}` : ""}
          </small>
          {connection.lastResult ? (
            <small className={`comment-dm__result comment-dm__result--${connection.lastResult.outcome}`}>
              Último comentario ({new Date(connection.lastResult.at).toLocaleString("es-CL")}):{" "}
              {connection.lastResult.outcome === "sent"
                ? "la IA le respondió por privado."
                : connection.lastResult.outcome === "practice"
                  ? "en práctica, dejó escrito lo que habría enviado."
                  : `no respondió. ${connection.lastResult.reason ?? ""}`}
            </small>
          ) : null}
        </div>
        {isAdmin ? (
          <div className="comment-dm__connection-actions">
            <button type="button" className="ai-agent-improve" onClick={() => void rotate()} disabled={busy}><ArrowClockwise size={14} aria-hidden="true" /> Nueva clave</button>
            <button type="button" className="ai-agent-improve" onClick={() => void disconnect()} disabled={busy}><Trash size={14} aria-hidden="true" /> Quitar</button>
          </div>
        ) : null}
      </div>

      {webhookUrl ? (
        <details className="comment-dm__setup">
          <summary>Workflow de WiWO Talk (se arma una vez por marca)</summary>
          <ol>
            <li>Disparador <strong>Instagram - Comment(s) on a post</strong> con la página de la marca, <em>Post type: Published post</em> y <em>Track first level comments only</em>; sin elegir post: wiwo.sac decide cuáles.</li>
            <li>Acción <strong>Update contact field</strong>: <code>{connection.fieldKey ?? "contact.respuesta_ia"}</code> vacío.</li>
            <li>Acción <strong>Webhook</strong> (POST) a la dirección de abajo, con el dato personalizado <code>comment</code> = <em>Comment body</em>.</li>
            <li>Acción <strong>Wait</strong> → <em>Specific conditions</em>: el campo <code>respuesta_ia</code> no está vacío (tiempo máximo 30 minutos).</li>
            <li><strong>If/Else</strong>: si <code>respuesta_ia</code> es «-», termina. Si no, <strong>Instagram interactive messenger</strong> → <em>Reply to comment via DM</em> con el valor del campo.</li>
          </ol>
          <div className="comment-dm__webhook">
            <code>{webhookUrl}</code>
            <button type="button" className="ai-agent-improve" onClick={() => { void navigator.clipboard?.writeText(webhookUrl); onToast({ tone: "success", title: "Dirección copiada", detail: "Pégala en la acción Webhook del workflow. Compártela solo por un canal seguro." }); }}>
              <Copy size={14} aria-hidden="true" /> Copiar
            </button>
          </div>
        </details>
      ) : null}
    </>
  );
}
