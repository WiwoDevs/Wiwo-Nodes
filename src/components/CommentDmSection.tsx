/**
 * Respuesta privada (DM) a comentarios de posts elegidos (pedido del usuario, diciembre 2026, para
 * dejar de usar Vistasocial). Parte del Asistente IA de cada marca: la conexión con la subcuenta de
 * WiWO Talk (solo admins), qué posts responde la IA por privado, con qué oferta, enlaces, palabras
 * clave y vigencia. El envío lo hace el workflow «comentario → DM» de la subcuenta; ver
 * server/comment-dm/service.ts y docs/WIWO_TALK.md.
 */
import { useEffect, useState } from "react";
import { ArrowClockwise, ChatTeardropText, Copy, LinkSimple, MagicWand, Plus, Trash, WarningCircle } from "@phosphor-icons/react";
import {
  connectCommentDm,
  getCommentDmConnection,
  listCommentDmPostOptions,
  removeCommentDmConnection,
  rotateCommentDmSecret,
  suggestCommentDmPost,
  type BrandAiAgentConfig,
  type CommentDmConnectionView,
  type CommentDmPostOption,
  type CommentDmPostConfig,
} from "../lib/api";
import { confirmAction } from "../lib/confirm";
import { BusyOrb } from "./ThinkingOrb";

type Toast = { tone: "success" | "warning"; title: string; detail: string };

const list = (value: string) => value.split(",").map((item) => item.trim()).filter(Boolean);
/** `datetime-local` ↔ ISO (hora local del navegador). */
const toLocalInput = (iso?: string) => {
  if (!iso) return "";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const fromLocalInput = (value: string) => (value ? new Date(value).toISOString() : undefined);

export function CommentDmSection({
  brandId,
  brandName,
  accountId,
  draft,
  update,
  isAdmin,
  aiEnabled,
  onToast,
}: {
  brandId: string;
  brandName: string;
  accountId: string;
  draft: BrandAiAgentConfig;
  update: (change: (agent: BrandAiAgentConfig) => void) => void;
  isAdmin: boolean;
  /** La IA está configurada y la marca autorizada (para «Sugerir con IA»). */
  aiEnabled: boolean;
  onToast: (toast: Toast) => void;
}) {
  const [connection, setConnection] = useState<CommentDmConnectionView | null | undefined>(undefined);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [sendsAllowed, setSendsAllowed] = useState(false);
  const [locationId, setLocationId] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [options, setOptions] = useState<CommentDmPostOption[] | null>(null);
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [picking, setPicking] = useState(false);
  const [suggesting, setSuggesting] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setConnection(undefined);
    setConnectionError(null);
    setOptions(null);
    setPicking(false);
    setToken("");
    getCommentDmConnection(brandId)
      .then((value) => { if (!cancelled) { setConnection(value.connection); setSendsAllowed(value.sendsAllowed); setLocationId(value.connection?.locationId ?? ""); } })
      .catch((error: unknown) => { if (!cancelled) { setConnection(null); setConnectionError(error instanceof Error ? error.message : "No se pudo leer la conexión."); } });
    return () => { cancelled = true; };
  }, [brandId]);

  const config = draft.commentDm ?? { enabled: false, posts: [] };
  const setConfig = (change: (value: NonNullable<BrandAiAgentConfig["commentDm"]>) => void) => update((agent) => {
    const next = agent.commentDm ?? { enabled: false, posts: [] };
    change(next);
    agent.commentDm = next;
  });
  const setPost = (index: number, change: (post: CommentDmPostConfig) => void) => setConfig((value) => { change(value.posts[index]!); });

  async function connect() {
    if (!locationId.trim() || !token.trim()) return;
    setBusy(true);
    try {
      const value = await connectCommentDm(brandId, locationId.trim(), token.trim());
      setConnection(value);
      setToken("");
      onToast({ tone: "success", title: "WiWO Talk conectado", detail: `${brandName}: ${value.locationName ?? value.locationId}. Falta el workflow de la subcuenta.` });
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
      setConnection(await rotateCommentDmSecret(brandId));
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
      setConnection(null);
    } catch (error) {
      onToast({ tone: "warning", title: "No se pudo quitar", detail: error instanceof Error ? error.message : "Error desconocido." });
    } finally {
      setBusy(false);
    }
  }

  async function openPicker() {
    setPicking(true);
    if (options) return;
    setLoadingPosts(true);
    try {
      setOptions(await listCommentDmPostOptions(accountId));
    } catch (error) {
      onToast({ tone: "warning", title: "No se pudieron leer los posts", detail: error instanceof Error ? error.message : "Error desconocido." });
    } finally {
      setLoadingPosts(false);
    }
  }

  async function suggest(index: number) {
    const post = config.posts[index];
    if (!post) return;
    setSuggesting(post.postId);
    try {
      const result = await suggestCommentDmPost(brandId, post.postId);
      const replace = !post.instructions.trim() || await confirmAction({
        title: "¿Reemplazar «Oferta o cómo responder»?",
        message: "La IA leyó el texto del post y armó una sugerencia. Reemplazar cambia lo que había escrito; Cancelar la agrega al final.",
        confirmLabel: "Reemplazar",
      });
      setPost(index, (value) => {
        value.instructions = (replace ? result.instructions : `${value.instructions.trim()}

${result.instructions}`).slice(0, 2000);
        value.links = [...new Set([...value.links, ...result.links])].slice(0, 10);
        if (!value.keywords.length && result.keywords.length) value.keywords = result.keywords;
      });
      onToast({ tone: "success", title: "Sugerencia lista", detail: "Revisa el texto, los enlaces y las palabras clave del post y guarda para que la IA lo use." });
    } catch (error) {
      onToast({ tone: "warning", title: "No se pudo sugerir", detail: error instanceof Error ? error.message : "Error desconocido." });
    } finally {
      setSuggesting(null);
    }
  }

  function addPost(option: CommentDmPostOption) {
    setConfig((value) => {
      if (value.posts.some((post) => post.postId === option.postId)) return;
      value.posts.push({
        postId: option.postId,
        label: option.label.slice(0, 160),
        ...(option.postUrl ? { postUrl: option.postUrl } : {}),
        instructions: "",
        links: [],
        keywords: [],
        active: true,
      });
    });
    setPicking(false);
  }

  const webhookUrl = connection?.webhookSecret
    ? `${window.location.origin}${connection.webhookPath}?key=${encodeURIComponent(connection.webhookSecret)}`
    : null;
  const chosen = new Set(config.posts.map((post) => post.postId));

  return (
    <section className="panel ai-agent-section comment-dm">
      <header>
        <h2 className="panel__title">Respuesta privada a comentarios</h2>
        <p className="panel__description">
          En los posts que elijas, la IA responde por mensaje privado a quien comenta: con la oferta y los enlaces del post, la personalidad de la marca y los mismos tiempos. Lo delicado recibe el pedido de datos y queda para el equipo. Si la persona contesta el mensaje, la conversación sigue en Mensajes directos.
        </p>
      </header>

      {connection === undefined ? <p className="comment-dm__status"><BusyOrb /> Revisando la conexión…</p> : null}
      {connectionError ? <p className="users-roles-notice" role="alert"><WarningCircle size={16} weight="fill" aria-hidden="true" />{connectionError}</p> : null}

      {connection ? (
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
      ) : null}

      {connection && webhookUrl ? (
        <details className="comment-dm__setup">
          <summary>Workflow de WiWO Talk (se arma una vez por marca)</summary>
          <ol>
            <li>Disparador <strong>Instagram - Comment(s) on a post</strong> (página de la marca, sin elegir post: wiwo.sac decide cuáles). Opcional: <em>Track first level comments only</em>.</li>
            <li>Acción <strong>Update contact field</strong>: <code>{connection.fieldKey ?? "contact.respuesta_ia"}</code> vacío.</li>
            <li>Acción <strong>Webhook</strong> (POST) a la dirección de abajo, con el dato personalizado <code>comment</code> = <em>Comment body</em>.</li>
            <li>Acción <strong>Wait</strong> → <em>Specific conditions</em>: el campo <code>respuesta_ia</code> no está vacío (tiempo máximo 30 minutos).</li>
            <li><strong>If/Else</strong>: si <code>respuesta_ia</code> es «-», termina. Si no, <strong>Instagram interactive messenger</strong> → <em>Reply to comment via DM</em> con el valor del campo, y luego vacía el campo.</li>
          </ol>
          <div className="comment-dm__webhook">
            <code>{webhookUrl}</code>
            <button type="button" className="ai-agent-improve" onClick={() => { void navigator.clipboard?.writeText(webhookUrl); onToast({ tone: "success", title: "Dirección copiada", detail: "Pégala en la acción Webhook del workflow. Compártela solo por un canal seguro." }); }}>
              <Copy size={14} aria-hidden="true" /> Copiar
            </button>
          </div>
        </details>
      ) : null}

      {connection === null && isAdmin ? (
        <div className="comment-dm__connect">
          <p>Conecta la subcuenta de WiWO Talk de {brandName} (con su Instagram conectado). El token necesita permisos de contactos, campos personalizados y subcuenta; se guarda cifrado y no vuelve a mostrarse.</p>
          <div className="ai-agent-grid">
            <label className="form-field"><span>Location ID de la subcuenta</span><input value={locationId} maxLength={64} onChange={(event) => setLocationId(event.target.value)} placeholder="Está en la dirección de Boost: …/location/<id>/…" /></label>
            <label className="form-field"><span>Token de integración privada</span><input type="password" autoComplete="off" value={token} maxLength={256} onChange={(event) => setToken(event.target.value)} placeholder="pit-…" /></label>
          </div>
          <button type="button" className="button button--secondary" onClick={() => void connect()} disabled={busy || !locationId.trim() || !token.trim()}>
            {busy ? <BusyOrb /> : <LinkSimple size={16} aria-hidden="true" />} Conectar
          </button>
        </div>
      ) : null}
      {connection === null && !isAdmin ? (
        <p className="comment-dm__status">Esta marca aún no está conectada a WiWO Talk. Pídele a un admin que la conecte; mientras tanto puedes dejar elegidos los posts.</p>
      ) : null}

      <label className="switch-setting">
        <span className="switch-setting__copy">
          <strong>Responder por privado los comentarios de los posts elegidos</strong>
          <small>
            Solo comentarios nuevos desde que se enciende.{" "}
            {sendsAllowed
              ? "El servidor permite el envío: la IA responde de verdad."
              : "Modo práctica: el servidor tiene apagados los envíos automáticos, así que no envía nada y deja escrito en Comentarios lo que habría enviado."}
          </small>
        </span>
        <input type="checkbox" role="switch" checked={config.enabled} onChange={(event) => setConfig((value) => { value.enabled = event.target.checked; })} />
      </label>

      {config.posts.map((post, index) => (
        <div className={`comment-dm__post${post.active ? "" : " is-paused"}`} key={post.postId}>
          <header>
            <ChatTeardropText size={18} weight="duotone" aria-hidden="true" />
            <strong title={post.label}>{post.label || "Post"}</strong>
            {post.postUrl ? <a href={post.postUrl} target="_blank" rel="noreferrer">Ver post</a> : null}
            <label className="ai-agent-check"><input type="checkbox" checked={post.active} onChange={(event) => setPost(index, (value) => { value.active = event.target.checked; })} /> Activo</label>
            <button type="button" className="ai-agent-improve" onClick={() => void suggest(index)} disabled={!aiEnabled || suggesting !== null} title="La IA lee el texto del post (no la imagen) y lo que la marca puede contar, y sugiere la oferta, los enlaces y las palabras clave para que los revises">
              {suggesting === post.postId ? <BusyOrb /> : <MagicWand size={14} weight="bold" aria-hidden="true" />} Sugerir con IA
            </button>
            <button type="button" className="ai-agent-improve" onClick={() => setConfig((value) => { value.posts.splice(index, 1); })}><Trash size={14} aria-hidden="true" /> Quitar</button>
          </header>
          <label className="form-field"><span>Oferta o cómo responder en este post</span><textarea rows={2} maxLength={2000} value={post.instructions} placeholder="Ej.: 20% de descuento en Speciali hasta el domingo; envío gratis sobre $40.000." onChange={(event) => setPost(index, (value) => { value.instructions = event.target.value; })} /></label>
          <label className="form-field"><span>Enlaces que puede enviar (separados por comas, https)</span><input value={post.links.join(", ")} placeholder="https://tienda.cl/producto" onChange={(event) => setPost(index, (value) => { value.links = list(event.target.value); })} /></label>
          <div className="ai-agent-grid">
            <label className="form-field"><span>Solo si el comentario dice (comas; vacío = todos)</span><input value={post.keywords.join(", ")} placeholder="precio, link, info" onChange={(event) => setPost(index, (value) => { value.keywords = list(event.target.value); })} /></label>
            <div className="ai-agent-grid">
              <label className="form-field"><span>Desde</span><input type="datetime-local" value={toLocalInput(post.startsAt)} onChange={(event) => setPost(index, (value) => { value.startsAt = fromLocalInput(event.target.value); })} /></label>
              <label className="form-field"><span>Hasta</span><input type="datetime-local" value={toLocalInput(post.endsAt)} onChange={(event) => setPost(index, (value) => { value.endsAt = fromLocalInput(event.target.value); })} /></label>
            </div>
          </div>
        </div>
      ))}

      {picking ? (
        <div className="comment-dm__picker">
          <header><strong>Elige un post</strong><button type="button" className="ai-agent-improve" onClick={() => setPicking(false)}>Cerrar</button></header>
          {loadingPosts ? <p className="comment-dm__status"><BusyOrb /> Cargando posts…</p> : null}
          {options && !options.length ? <p className="comment-dm__status">Metricool aún no trae posts con comentarios de esta cuenta.</p> : null}
          <ul>
            {(options ?? []).map((option) => (
              <li key={option.postId}>
                <button type="button" onClick={() => addPost(option)} disabled={chosen.has(option.postId)}>
                  {option.thumbnailUrl ? <img src={option.thumbnailUrl} alt="" loading="lazy" /> : <span className="comment-dm__thumb" aria-hidden="true" />}
                  <span>
                    <strong>{option.label}</strong>
                    <small>{option.channel === "instagram" ? "Instagram" : "Facebook"}{option.publishedAt ? ` · ${new Date(option.publishedAt).toLocaleDateString("es-CL")}` : ""} · {option.commentCount} comentarios{chosen.has(option.postId) ? " · ya elegido" : ""}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <button type="button" className="button button--secondary" onClick={() => void openPicker()} disabled={config.posts.length >= 30}>
          <Plus size={16} aria-hidden="true" /> Elegir post
        </button>
      )}
    </section>
  );
}
