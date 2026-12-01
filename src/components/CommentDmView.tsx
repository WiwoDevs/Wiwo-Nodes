/**
 * Operación SAC → «Comentarios a DM» (pedido del usuario, diciembre 2026, para dejar Vistasocial):
 * la IA responde por mensaje privado a quien comenta. Por marca se elige si responde en todas las
 * publicaciones o solo en las elegidas (galería con miniaturas, como Vistasocial), la oferta, los
 * enlaces, las palabras clave y la vigencia de cada publicación, con una vista de ejemplo en un
 * teléfono. Usa la personalidad del Asistente IA (se guarda en `commentDm` del mismo asistente).
 * La conexión con la subcuenta de WiWO Talk también se administra en Configuración → Integraciones.
 * Envío y decisiones: server/comment-dm/service.ts; montaje en Boost: docs/WIWO_TALK.md.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowClockwise,
  CalendarBlank,
  ChatCircle,
  Check,
  FacebookLogo,
  GearSix,
  ImageSquare,
  InstagramLogo,
  LinkSimple,
  MagicWand,
  MagnifyingGlass,
  PaperPlaneTilt,
  Pause,
  Play,
  Trash,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import {
  getCommentDmConnection,
  listAiAgents,
  listCommentDmPostOptions,
  saveAiAgent,
  suggestCommentDmPost,
  type AiAgentsOverview,
  type BrandAiAgentConfig,
  type CommentDmConnectionView,
  type CommentDmPostConfig,
  type CommentDmPostOption,
} from "../lib/api";
import { confirmAction } from "../lib/confirm";
import { CommentDmConnectionCard } from "./CommentDmConnectionCard";
import { ProfileAvatar } from "./ProfileAvatar";
import { BusyOrb } from "./ThinkingOrb";
import { isVideoUrl, safeThumbnailUrl } from "./PostThumbnail";

type Toast = { tone: "success" | "warning"; title: string; detail: string; sound?: boolean };
type CommentDmConfig = NonNullable<BrandAiAgentConfig["commentDm"]>;

const MAX_POSTS = 30;
const PAGE = 12;
const initialsOf = (name: string) => name.split(/[\s_.-]+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join("") || "?";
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
const shortDate = (iso?: string) => (iso ? new Date(iso).toLocaleDateString("es-CL", { day: "numeric", month: "short" }) : "");
const emptyConfig = (): CommentDmConfig => ({ enabled: false, allPosts: false, allKeywords: [], posts: [] });

function stateOf(config: CommentDmConfig | undefined, sendsAllowed: boolean): { text: string; tone: "on" | "practice" | "off" } {
  if (!config?.enabled) return { text: "Apagado", tone: "off" };
  return sendsAllowed ? { text: "Respondiendo", tone: "on" } : { text: "En práctica", tone: "practice" };
}

function NetworkIcon({ channel, size = 14 }: { channel: string; size?: number }) {
  return channel === "facebook"
    ? <FacebookLogo size={size} weight="fill" aria-hidden="true" />
    : <InstagramLogo size={size} weight="fill" aria-hidden="true" />;
}

/**
 * Miniatura de la publicación. Los reels solo traen el .mp4: se muestra su primer cuadro (como
 * PostThumbnail). Si la imagen ya no existe (el enlace firmado de Meta venció antes de que
 * wiwo.sac guardara su copia), queda el inicio del texto para reconocerla.
 */
function Thumb({ url, text }: { url?: string; text?: string }) {
  const [failed, setFailed] = useState(false);
  const src = safeThumbnailUrl(url);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) {
    return (
      <span className="comment-dm-thumb comment-dm-thumb--empty" title={src ? "La imagen venció en la red social y no hay copia guardada" : undefined}>
        <ImageSquare size={20} aria-hidden="true" />
        {text ? <span className="comment-dm-thumb__text">{text}</span> : null}
      </span>
    );
  }
  if (isVideoUrl(src)) {
    return <video className="comment-dm-thumb" src={`${src}#t=0.1`} muted playsInline preload="metadata" disablePictureInPicture aria-hidden="true" tabIndex={-1} onError={() => setFailed(true)} />;
  }
  return <img className="comment-dm-thumb" src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}

export function CommentDmView({
  onToast,
  isAdmin,
  onOpenConnections,
}: {
  onToast: (toast: Toast) => void;
  isAdmin: boolean;
  /** Admins: abre Configuración → Integraciones → Instagram · Respuesta privada. */
  onOpenConnections?: () => void;
}) {
  const [overview, setOverview] = useState<AiAgentsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<CommentDmConfig>(emptyConfig);
  const [saving, setSaving] = useState(false);
  const [connection, setConnection] = useState<CommentDmConnectionView | null | undefined>(undefined);
  const [sendsAllowed, setSendsAllowed] = useState(false);
  const [options, setOptions] = useState<CommentDmPostOption[] | null>(null);
  const [postsError, setPostsError] = useState<string | null>(null);
  const [network, setNetwork] = useState<"all" | "instagram" | "facebook">("all");
  const [postQuery, setPostQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [previewTab, setPreviewTab] = useState<"post" | "comment" | "dm">("post");
  const [suggesting, setSuggesting] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await listAiAgents();
      setOverview(data);
      setSelectedId((current) => current ?? data.agents[0]?.agent.brandId ?? null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "No se pudieron cargar las marcas.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const selected = overview?.agents.find((item) => item.agent.brandId === selectedId) ?? null;
  const saved = useMemo(() => ({ ...emptyConfig(), ...(selected?.agent.commentDm ?? {}) }), [selected]);
  useEffect(() => {
    setDraft(structuredClone(saved));
    setFocusId(saved.posts[0]?.postId ?? null);
  }, [saved]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  // Conexión y publicaciones de la marca elegida.
  const brandId = selected?.agent.brandId;
  const accountId = selected?.accountId;
  useEffect(() => {
    if (!brandId || !accountId) return;
    let cancelled = false;
    setConnection(undefined);
    setOptions(null);
    setPostsError(null);
    setShown(PAGE);
    setPostQuery("");
    setNetwork("all");
    getCommentDmConnection(brandId)
      .then((value) => { if (!cancelled) { setConnection(value.connection); setSendsAllowed(value.sendsAllowed); } })
      .catch(() => { if (!cancelled) setConnection(null); });
    listCommentDmPostOptions(accountId)
      .then((value) => { if (!cancelled) setOptions(value); })
      .catch((error: unknown) => { if (!cancelled) { setOptions([]); setPostsError(error instanceof Error ? error.message : "No se pudieron leer las publicaciones."); } });
    return () => { cancelled = true; };
  }, [brandId, accountId]);

  const visibleBrands = useMemo(() => {
    const term = query.trim().toLocaleLowerCase("es-CL");
    const agents = overview?.agents ?? [];
    return term ? agents.filter((item) => item.brandName.toLocaleLowerCase("es-CL").includes(term)) : agents;
  }, [overview, query]);

  const optionById = useMemo(() => new Map((options ?? []).map((option) => [option.postId, option])), [options]);
  const chosen = useMemo(() => new Set(draft.posts.map((post) => post.postId)), [draft.posts]);
  const filtered = useMemo(() => {
    const term = postQuery.trim().toLocaleLowerCase("es-CL");
    return (options ?? [])
      .filter((option) => network === "all" || option.channel === network)
      .filter((option) => !term || option.label.toLocaleLowerCase("es-CL").includes(term));
  }, [options, network, postQuery]);
  const counts = useMemo(() => ({
    all: options?.length ?? 0,
    instagram: (options ?? []).filter((option) => option.channel === "instagram").length,
    facebook: (options ?? []).filter((option) => option.channel === "facebook").length,
  }), [options]);

  const change = (mutate: (config: CommentDmConfig) => void) => setDraft((current) => {
    const next = structuredClone(current);
    mutate(next);
    return next;
  });
  const setPost = (postId: string, mutate: (post: CommentDmPostConfig) => void) => change((config) => {
    const post = config.posts.find((item) => item.postId === postId);
    if (post) mutate(post);
  });

  function toggle(option: CommentDmPostOption) {
    if (chosen.has(option.postId)) {
      const post = draft.posts.find((item) => item.postId === option.postId);
      const hasWork = Boolean(post && (post.instructions.trim() || post.links.length || post.keywords.length));
      if (hasWork) {
        void confirmAction({ title: "¿Quitar esta publicación?", message: "Se pierde la oferta, los enlaces y las palabras clave que escribiste para ella (al guardar).", confirmLabel: "Quitar", tone: "danger" })
          .then((ok) => { if (ok) remove(option.postId); });
      } else remove(option.postId);
      return;
    }
    if (draft.posts.length >= MAX_POSTS) {
      onToast({ tone: "warning", title: "Máximo de publicaciones", detail: `Puedes elegir hasta ${MAX_POSTS} publicaciones por marca.` });
      return;
    }
    change((config) => {
      config.posts.push({
        postId: option.postId,
        label: option.label.slice(0, 160),
        ...(option.postUrl ? { postUrl: option.postUrl } : {}),
        instructions: "",
        links: [],
        keywords: [],
        active: true,
      });
    });
    setFocusId(option.postId);
  }

  function remove(postId: string) {
    change((config) => { config.posts = config.posts.filter((post) => post.postId !== postId); });
    setFocusId((current) => (current === postId ? null : current));
  }

  async function chooseBrand(id: string) {
    if (id === selectedId) return;
    if (dirty && !(await confirmAction({ title: "¿Descartar los cambios sin guardar?", message: "Los ajustes de esta marca no se guardaron.", confirmLabel: "Descartar", tone: "danger" }))) return;
    setSelectedId(id);
  }

  async function suggest(post: CommentDmPostConfig) {
    if (!brandId) return;
    setSuggesting(post.postId);
    try {
      const result = await suggestCommentDmPost(brandId, post.postId);
      const replace = !post.instructions.trim() || await confirmAction({
        title: "¿Reemplazar «Oferta o cómo responder»?",
        message: "La IA leyó el texto de la publicación y armó una sugerencia. Reemplazar cambia lo que había escrito; Cancelar la agrega al final.",
        confirmLabel: "Reemplazar",
      });
      setPost(post.postId, (value) => {
        value.instructions = (replace ? result.instructions : `${value.instructions.trim()}\n\n${result.instructions}`).slice(0, 2000);
        value.links = [...new Set([...value.links, ...result.links])].slice(0, 10);
        if (!value.keywords.length && result.keywords.length) value.keywords = result.keywords;
      });
      onToast({ tone: "success", title: "Sugerencia lista", detail: "Revisa el texto, los enlaces y las palabras clave y guarda para que la IA lo use." });
    } catch (error) {
      onToast({ tone: "warning", title: "No se pudo sugerir", detail: error instanceof Error ? error.message : "Error desconocido." });
    } finally {
      setSuggesting(null);
    }
  }

  async function save() {
    if (!selected || !overview) return;
    if (draft.enabled && !saved.enabled && !(await confirmAction({
      title: `¿Encender la respuesta privada de ${selected.brandName}?`,
      message: sendsAllowed
        ? `La IA responderá por mensaje privado los comentarios nuevos ${draft.allPosts ? "de todas las publicaciones" : "de las publicaciones elegidas"}. Lo delicado recibe el pedido de datos y queda para el equipo.`
        : "El servidor tiene apagados los envíos automáticos: quedará en modo práctica y dejará escrito en Comentarios lo que habría enviado, sin enviar nada.",
      confirmLabel: "Encender",
    }))) return;
    setSaving(true);
    try {
      const result = await saveAiAgent({ ...selected.agent, commentDm: draft });
      setOverview((current) => current && {
        ...current,
        agents: current.agents.map((item) => (item.agent.brandId === result.agent.brandId ? { ...item, agent: result.agent } : item)),
      });
      onToast({ tone: "success", title: "Comentarios a DM guardado", detail: `${selected.brandName}: ${stateOf(result.agent.commentDm, sendsAllowed).text.toLocaleLowerCase("es")}.` });
    } catch (error) {
      onToast({ tone: "warning", title: "No se pudo guardar", detail: error instanceof Error ? error.message : "Error desconocido." });
    } finally {
      setSaving(false);
    }
  }

  const aiEnabled = Boolean(overview?.aiReady && selected?.aiAllowed);
  const focusPost = draft.posts.find((post) => post.postId === focusId) ?? null;
  const focusOption = focusId ? optionById.get(focusId) : undefined;
  const sampleComment = (focusPost?.keywords[0] ?? (draft.allPosts ? draft.allKeywords?.[0] : undefined)) || "¿Precio? 😍";

  return (
    <section className="app-view ai-agent-view comment-dm-view" aria-labelledby="comment-dm-title">
      <header className="view-header">
        <div className="view-header__copy">
          <h1 id="comment-dm-title" className="view-header__title">Comentarios a DM</h1>
          <p className="view-header__description">
            La IA responde por mensaje privado a quien comenta: con la oferta y los enlaces de la publicación y la personalidad del Asistente IA. Lo delicado recibe el pedido de datos y queda para el equipo; si la persona contesta, la conversación sigue en Mensajes directos.
          </p>
        </div>
        <div className="view-header__actions">
          {onOpenConnections ? (
            <button className="button button--secondary" type="button" onClick={onOpenConnections}>
              <GearSix size={16} aria-hidden="true" /> Conexiones
            </button>
          ) : null}
          <button className="button button--secondary" type="button" onClick={() => void load()} disabled={loading}>
            {loading ? <BusyOrb /> : <ArrowClockwise size={16} aria-hidden="true" />} Actualizar
          </button>
        </div>
      </header>

      {loadError ? <p className="users-roles-notice" role="alert"><WarningCircle size={16} weight="fill" aria-hidden="true" />{loadError}</p> : null}
      {connection !== undefined && !sendsAllowed ? (
        <p className="ai-agent-practice" role="status">
          <PaperPlaneTilt size={16} weight="duotone" aria-hidden="true" />
          <span><strong>Modo práctica.</strong> El servidor tiene apagados los envíos automáticos: no se envía nada y en Comentarios queda escrito lo que la IA habría enviado.</span>
        </p>
      ) : null}

      <div className="ai-agent-layout">
        <aside className="panel ai-agent-brands" aria-label="Marcas">
          <header className="ai-agent-brands__header">
            <h2 className="panel__title">Marcas</h2>
            <small>{overview ? `${overview.agents.filter((item) => item.agent.commentDm?.enabled).length} encendidas de ${overview.agents.length}` : ""}</small>
          </header>
          <label className="search-field ai-agent-brands__search-field">
            <span className="sr-only">Buscar marca</span>
            <MagnifyingGlass className="search-field__icon" size={18} aria-hidden="true" />
            <input className="search-field__input" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar marca" />
            {query ? (
              <button className="icon-button search-field__clear" type="button" aria-label="Limpiar búsqueda" onClick={() => setQuery("")}>
                <X size={16} weight="bold" aria-hidden="true" />
              </button>
            ) : null}
          </label>
          <ul className="ai-agent-brands__list">
            {visibleBrands.map((item) => {
              const state = stateOf(item.agent.commentDm, sendsAllowed);
              return (
                <li key={item.agent.brandId}>
                  <button type="button" className={item.agent.brandId === selectedId ? "is-active" : ""} aria-pressed={item.agent.brandId === selectedId} onClick={() => void chooseBrand(item.agent.brandId)} title={item.brandName}>
                    <span className="ai-agent-brands__avatar" aria-hidden="true">
                      <ProfileAvatar url={`/api/media/brand-picture/${item.agent.brandId}`} initials={initialsOf(item.brandName)} />
                    </span>
                    <strong>{item.brandName}</strong>
                    <span className={`ai-agent-state ai-agent-state--${state.tone}`}>{state.text}</span>
                  </button>
                </li>
              );
            })}
            {!loading && !visibleBrands.length ? <li className="users-roles-empty">{query ? "Ninguna marca coincide." : "No hay marcas con Instagram o Facebook."}</li> : null}
          </ul>
        </aside>

        {selected ? (
          <div className="comment-dm-workspace">
            <div className="ai-agent-editor comment-dm-editor">
              {/* 1. Conexión */}
              <section className="panel ai-agent-section comment-dm-step">
                <header className="comment-dm-step__header">
                  <span className="comment-dm-step__number" aria-hidden="true">1</span>
                  <div>
                    <h2 className="panel__title">Conexión con WiWO Talk</h2>
                    <p className="panel__description">El workflow de la subcuenta avisa a wiwo.sac de cada comentario y envía el mensaje privado que decide la IA.</p>
                  </div>
                </header>
                {connection === undefined ? <p className="comment-dm__status"><BusyOrb /> Revisando la conexión…</p> : (
                  <CommentDmConnectionCard
                    key={selected.agent.brandId}
                    brandId={selected.agent.brandId}
                    brandName={selected.brandName}
                    connection={connection}
                    isAdmin={isAdmin}
                    onConnection={setConnection}
                    onToast={onToast}
                  />
                )}
              </section>

              {/* 2. Qué publicaciones */}
              <section className="panel ai-agent-section comment-dm-step">
                <header className="comment-dm-step__header">
                  <span className="comment-dm-step__number" aria-hidden="true">2</span>
                  <div>
                    <h2 className="panel__title">Selecciona la publicación</h2>
                    <p className="panel__description">Comentarios en publicaciones y reels de Instagram y Facebook.</p>
                  </div>
                </header>

                <div className="comment-dm-scope" role="radiogroup" aria-label="Qué publicaciones responde">
                  <label className={`comment-dm-scope__option${draft.allPosts ? " is-active" : ""}`}>
                    <input type="radio" name="comment-dm-scope" checked={Boolean(draft.allPosts)} onChange={() => change((config) => { config.allPosts = true; })} />
                    <span>
                      <strong>Todas las publicaciones</strong>
                      <small>Quien comente cualquier publicación recibe una respuesta, con lo que la marca puede contar y el texto de la publicación. Las que elijas abajo usan su oferta propia.</small>
                    </span>
                  </label>
                  <label className={`comment-dm-scope__option${draft.allPosts ? "" : " is-active"}`}>
                    <input type="radio" name="comment-dm-scope" checked={!draft.allPosts} onChange={() => change((config) => { config.allPosts = false; })} />
                    <span>
                      <strong>Publicaciones específicas</strong>
                      <small>Solo las publicaciones que elijas activan una respuesta.</small>
                    </span>
                  </label>
                </div>

                {draft.allPosts ? (
                  <label className="form-field">
                    <span>En todas las publicaciones, solo si el comentario dice (separadas por comas; vacío = todos)</span>
                    <input value={(draft.allKeywords ?? []).join(", ")} placeholder="precio, link, info, talla" onChange={(event) => change((config) => { config.allKeywords = list(event.target.value); })} />
                  </label>
                ) : null}

                <div className="comment-dm-gallery">
                  <div className="comment-dm-gallery__toolbar">
                    <div className="comment-dm-tabs" role="tablist" aria-label="Red social">
                      {([
                        ["all", "Todas", counts.all],
                        ["instagram", "Instagram", counts.instagram],
                        ["facebook", "Facebook", counts.facebook],
                      ] as const).map(([value, label, count]) => (
                        <button key={value} type="button" role="tab" aria-selected={network === value} className={network === value ? "is-active" : ""} onClick={() => { setNetwork(value); setShown(PAGE); }}>
                          {value === "all" ? null : <NetworkIcon channel={value} />} {label} <small>{count}</small>
                        </button>
                      ))}
                    </div>
                    <label className="search-field comment-dm-gallery__search">
                      <span className="sr-only">Buscar publicación</span>
                      <MagnifyingGlass className="search-field__icon" size={16} aria-hidden="true" />
                      <input className="search-field__input" type="search" value={postQuery} placeholder="Buscar por texto" onChange={(event) => { setPostQuery(event.target.value); setShown(PAGE); }} />
                    </label>
                  </div>
                  <p className="comment-dm-gallery__hint">
                    {draft.allPosts ? "Opcional: elige publicaciones para darles una oferta propia." : "Toca una publicación para elegirla."}
                    {" "}<strong>{draft.posts.length}</strong> {draft.posts.length === 1 ? "elegida" : "elegidas"} de {MAX_POSTS}.
                  </p>
                  {options === null ? <p className="comment-dm__status"><BusyOrb /> Cargando publicaciones…</p> : null}
                  {postsError ? <p className="users-roles-notice" role="alert"><WarningCircle size={16} weight="fill" aria-hidden="true" />{postsError}</p> : null}
                  {options && !options.length && !postsError ? <p className="comment-dm__status">Metricool aún no trae publicaciones con comentarios de esta cuenta.</p> : null}
                  {options && options.length && !filtered.length ? <p className="comment-dm__status">Ninguna publicación coincide.</p> : null}
                  <ul className="comment-dm-gallery__grid">
                    {filtered.slice(0, shown).map((option) => {
                      const isChosen = chosen.has(option.postId);
                      return (
                        <li key={option.postId}>
                          <button
                            type="button"
                            className={`comment-dm-tile${isChosen ? " is-chosen" : ""}${focusId === option.postId ? " is-focused" : ""}`}
                            aria-pressed={isChosen}
                            aria-label={`${isChosen ? "Quitar" : "Elegir"}: ${option.label}`}
                            title={option.label}
                            onClick={() => toggle(option)}
                            onMouseEnter={() => { if (isChosen) setFocusId(option.postId); }}
                          >
                            <Thumb url={option.thumbnailUrl} text={option.label} />
                            <span className="comment-dm-tile__check" aria-hidden="true">{isChosen ? <Check size={12} weight="bold" /> : null}</span>
                            <span className="comment-dm-tile__network" aria-hidden="true"><NetworkIcon channel={option.channel} size={12} /></span>
                            <span className="comment-dm-tile__meta">
                              <span><ChatCircle size={12} weight="fill" aria-hidden="true" /> {option.commentCount}</span>
                              {option.publishedAt ? <span>{shortDate(option.publishedAt)}</span> : null}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  {filtered.length > shown ? (
                    <button type="button" className="comment-dm-gallery__more" onClick={() => setShown((value) => value + PAGE)}>Explorar más publicaciones ({filtered.length - shown})</button>
                  ) : null}
                </div>
              </section>

              {/* 3. Oferta por publicación */}
              {draft.posts.length ? (
                <section className="panel ai-agent-section comment-dm-step">
                  <header className="comment-dm-step__header">
                    <span className="comment-dm-step__number" aria-hidden="true">3</span>
                    <div>
                      <h2 className="panel__title">Oferta de cada publicación</h2>
                      <p className="panel__description">Qué ofrece, qué enlaces puede enviar, a qué comentarios responde y hasta cuándo. «Sugerir con IA» lee el texto de la publicación (no la imagen).</p>
                    </div>
                  </header>
                  {draft.posts.map((post) => {
                    const option = optionById.get(post.postId);
                    return (
                      <article
                        key={post.postId}
                        className={`comment-dm-offer${post.active ? "" : " is-paused"}${focusId === post.postId ? " is-focused" : ""}`}
                        onFocusCapture={() => setFocusId(post.postId)}
                        onMouseEnter={() => setFocusId(post.postId)}
                      >
                        <div className="comment-dm-offer__media">
                          <Thumb url={option?.thumbnailUrl} text={post.label} />
                        </div>
                        <div className="comment-dm-offer__body">
                          <header>
                            <span className="comment-dm-offer__title">
                              {option ? <NetworkIcon channel={option.channel} /> : null}
                              <strong title={post.label}>{post.label || "Publicación"}</strong>
                            </span>
                            <span className="comment-dm-offer__actions">
                              {post.postUrl ? <a href={post.postUrl} target="_blank" rel="noreferrer"><LinkSimple size={14} aria-hidden="true" /> Ver</a> : null}
                              <button type="button" className="ai-agent-improve" onClick={() => setPost(post.postId, (value) => { value.active = !value.active; })}>
                                {post.active ? <><Pause size={14} aria-hidden="true" /> Pausar</> : <><Play size={14} aria-hidden="true" /> Reanudar</>}
                              </button>
                              <button type="button" className="ai-agent-improve" onClick={() => void suggest(post)} disabled={!aiEnabled || suggesting !== null} title="La IA lee el texto de la publicación y lo que la marca puede contar, y sugiere la oferta, los enlaces y las palabras clave para que los revises">
                                {suggesting === post.postId ? <BusyOrb /> : <MagicWand size={14} weight="bold" aria-hidden="true" />} Sugerir con IA
                              </button>
                              <button type="button" className="ai-agent-improve" aria-label={`Quitar ${post.label || "publicación"}`} onClick={() => remove(post.postId)}><Trash size={14} aria-hidden="true" /></button>
                            </span>
                          </header>
                          {post.active ? null : <small className="comment-dm-offer__paused">En pausa: no responde en esta publicación{draft.allPosts ? " (ni con la respuesta general)" : ""}.</small>}
                          <label className="form-field"><span>Oferta o cómo responder</span><textarea rows={2} maxLength={2000} value={post.instructions} placeholder="Ej.: 20% de descuento en Speciali hasta el domingo; envío gratis sobre $40.000." onChange={(event) => setPost(post.postId, (value) => { value.instructions = event.target.value; })} /></label>
                          <label className="form-field"><span>Enlaces que puede enviar (separados por comas, https)</span><input value={post.links.join(", ")} placeholder="https://tienda.cl/producto" onChange={(event) => setPost(post.postId, (value) => { value.links = list(event.target.value); })} /></label>
                          <div className="comment-dm-offer__grid">
                            <label className="form-field"><span>Solo si el comentario dice (vacío = todos)</span><input value={post.keywords.join(", ")} placeholder="precio, link, info" onChange={(event) => setPost(post.postId, (value) => { value.keywords = list(event.target.value); })} /></label>
                            <label className="form-field"><span><CalendarBlank size={12} aria-hidden="true" /> Desde</span><input type="datetime-local" value={toLocalInput(post.startsAt)} onChange={(event) => setPost(post.postId, (value) => { value.startsAt = fromLocalInput(event.target.value); })} /></label>
                            <label className="form-field"><span><CalendarBlank size={12} aria-hidden="true" /> Hasta</span><input type="datetime-local" value={toLocalInput(post.endsAt)} onChange={(event) => setPost(post.postId, (value) => { value.endsAt = fromLocalInput(event.target.value); })} /></label>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </section>
              ) : null}

              {/* 4. Encender */}
              <section className="panel ai-agent-section comment-dm-step">
                <label className="switch-setting">
                  <span className="switch-setting__copy">
                    <strong>Responder por privado los comentarios de {selected.brandName}</strong>
                    <small>
                      Solo comentarios nuevos desde que se enciende, con la personalidad y los tiempos del Asistente IA.{" "}
                      {sendsAllowed ? "El servidor permite el envío: la IA responde de verdad." : "Modo práctica: no envía nada y deja escrito en Comentarios lo que habría enviado."}
                    </small>
                  </span>
                  <input type="checkbox" role="switch" checked={draft.enabled} onChange={(event) => change((config) => { config.enabled = event.target.checked; })} />
                </label>
                {draft.enabled && !draft.allPosts && !draft.posts.some((post) => post.active) ? (
                  <p className="users-roles-notice" role="status"><WarningCircle size={16} weight="fill" aria-hidden="true" />Elige al menos una publicación o cambia a «Todas las publicaciones»: si no, no responde nada.</p>
                ) : null}
              </section>

              <footer className="ai-agent-footer">
                <small>{selected.agent.updatedBy ? `Último cambio por ${selected.agent.updatedBy}` : "Sin guardar todavía"}</small>
                <button type="button" className="button button--secondary" disabled={!dirty || saving} onClick={() => setDraft(structuredClone(saved))}>Descartar</button>
                <button type="button" className="button button--primary" disabled={!dirty || saving} onClick={() => void save()}>{saving ? <BusyOrb /> : null}{saving ? "Guardando…" : "Guardar"}</button>
              </footer>
            </div>

            {/* Vista de ejemplo en un teléfono, como Vistasocial. */}
            <aside className="comment-dm-phone-wrap" aria-label="Vista de ejemplo">
              <div className="comment-dm-phone">
                <div className="comment-dm-phone__bar">
                  <X size={16} weight="bold" aria-hidden="true" />
                  <strong>{selected.brandName}</strong>
                  <PaperPlaneTilt size={16} aria-hidden="true" />
                </div>
                <div className="comment-dm-phone__screen">
                  {previewTab === "post" ? (
                    focusPost ? (
                      <div className="comment-dm-phone__post">
                        <div className="comment-dm-phone__author">
                          <span className="comment-dm-phone__avatar"><ProfileAvatar url={`/api/media/brand-picture/${selected.agent.brandId}`} initials={initialsOf(selected.brandName)} /></span>
                          <strong>{selected.brandName}</strong>
                        </div>
                        <Thumb url={focusOption?.thumbnailUrl} text={focusPost.label} />
                        <p>{focusPost.label || "Publicación sin texto"}</p>
                      </div>
                    ) : (
                      <p className="comment-dm-phone__empty">
                        {draft.allPosts ? "Todas las publicaciones están seleccionadas para esta automatización." : "Elige una publicación para verla aquí."}
                      </p>
                    )
                  ) : null}
                  {previewTab === "comment" ? (
                    <div className="comment-dm-phone__comments">
                      {focusOption?.thumbnailUrl ? <Thumb url={focusOption.thumbnailUrl} /> : null}
                      <div className="comment-dm-phone__comment">
                        <span className="comment-dm-phone__avatar comment-dm-phone__avatar--user" aria-hidden="true">A</span>
                        <p><strong>alguien</strong> {sampleComment}</p>
                      </div>
                      <small className="comment-dm-phone__note">La respuesta llega por mensaje privado; el comentario no se contesta en público.</small>
                    </div>
                  ) : null}
                  {previewTab === "dm" ? (
                    <div className="comment-dm-phone__chat">
                      <div className="comment-dm-phone__bubble comment-dm-phone__bubble--in">{sampleComment}<small>Respondió a tu publicación</small></div>
                      <div className="comment-dm-phone__bubble comment-dm-phone__bubble--out">
                        {focusPost?.instructions.trim()
                          ? <>La IA escribe con la personalidad de {selected.brandName} usando: <em>{focusPost.instructions.trim().slice(0, 180)}{focusPost.instructions.trim().length > 180 ? "…" : ""}</em></>
                          : <>La IA escribe con la personalidad de {selected.brandName}, lo que la marca puede contar y el texto de la publicación.</>}
                        {focusPost?.links.length ? (
                          <span className="comment-dm-phone__links">
                            {focusPost.links.slice(0, 3).map((link) => <span key={link}><LinkSimple size={11} aria-hidden="true" /> {link.replace(/^https:\/\//, "")}</span>)}
                          </span>
                        ) : null}
                      </div>
                      <small className="comment-dm-phone__note">Vista de ejemplo: el texto real lo escribe la IA al llegar cada comentario. Lo delicado recibe el pedido de datos.</small>
                    </div>
                  ) : null}
                </div>
              </div>
              <div className="comment-dm-phone__tabs" role="tablist" aria-label="Vista de ejemplo">
                {([["post", "Publicación"], ["comment", "Comentario"], ["dm", "DM"]] as const).map(([value, label]) => (
                  <button key={value} type="button" role="tab" aria-selected={previewTab === value} className={previewTab === value ? "is-active" : ""} onClick={() => setPreviewTab(value)}>{label}</button>
                ))}
              </div>
            </aside>
          </div>
        ) : !loading ? <p className="users-roles-empty">Elige una marca.</p> : null}
      </div>
    </section>
  );
}
