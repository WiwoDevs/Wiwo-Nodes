/**
 * Operación SAC → «Comentarios a DM» (pedido del usuario, diciembre 2026, para dejar Vistasocial):
 * la IA responde por mensaje privado a quien comenta. Por marca se elige si responde en todas las
 * publicaciones o solo en las elegidas (galería con miniaturas), la oferta, los enlaces, las
 * palabras clave y la vigencia de cada publicación, con una vista de ejemplo en un teléfono. Usa la
 * personalidad del Asistente IA (se guarda en `commentDm` del mismo asistente).
 *
 * Rediseño «clean» (pedido del usuario, diciembre 2026), con el lenguaje de las otras apps WiWO:
 * selector de marca como el de Mensajes directos, un interruptor principal arriba, la conexión
 * resumida en una línea (se despliega), un control segmentado de Lab para el alcance, la galería,
 * las publicaciones elegidas en acordeón (una abierta a la vez) y una barra de guardado fija.
 * La conexión con la subcuenta de WiWO Talk también se administra en Configuración → Integraciones.
 * Envío y decisiones: server/comment-dm/service.ts; montaje en Boost: docs/WIWO_TALK.md.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  ArrowClockwise,
  CaretDown,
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
  Plugs,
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
type Agent = AiAgentsOverview["agents"][number];
type State = { text: string; tone: "on" | "practice" | "off" };

const MAX_POSTS = 30;
const PAGE = 12;
const initialsOf = (name: string) => name.split(/[\s_.-]+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join("") || "?";
const list = (value: string) => value.split(",").map((item) => item.trim()).filter(Boolean);
const normalize = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("es-CL");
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

function stateOf(config: CommentDmConfig | undefined, sendsAllowed: boolean): State {
  if (!config?.enabled) return { text: "Apagado", tone: "off" };
  return sendsAllowed ? { text: "Respondiendo", tone: "on" } : { text: "En práctica", tone: "practice" };
}

/** Vigencia de una publicación en pocas palabras. */
function validity(post: CommentDmPostConfig): string | null {
  const now = Date.now();
  if (post.endsAt && new Date(post.endsAt).getTime() < now) return `Venció el ${shortDate(post.endsAt)}`;
  if (post.startsAt && new Date(post.startsAt).getTime() > now) return `Desde el ${shortDate(post.startsAt)}`;
  if (post.endsAt) return `Hasta el ${shortDate(post.endsAt)}`;
  return null;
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
function Thumb({ url, text, compact = false }: { url?: string; text?: string; compact?: boolean }) {
  const [failed, setFailed] = useState(false);
  const src = safeThumbnailUrl(url);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) {
    return (
      <span className="comment-dm-thumb comment-dm-thumb--empty" title={src ? "La imagen venció en la red social y no hay copia guardada" : undefined}>
        <ImageSquare size={compact ? 16 : 20} aria-hidden="true" />
        {text && !compact ? <span className="comment-dm-thumb__text">{text}</span> : null}
      </span>
    );
  }
  if (isVideoUrl(src)) {
    return <video className="comment-dm-thumb" src={`${src}#t=0.1`} muted playsInline preload="metadata" disablePictureInPicture aria-hidden="true" tabIndex={-1} onError={() => setFailed(true)} />;
  }
  return <img className="comment-dm-thumb" src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}

function BrandAvatar({ brandId, name }: { brandId: string; name: string }) {
  return (
    <span className="account-filter__avatar" aria-hidden="true">
      <ProfileAvatar url={`/api/media/brand-picture/${brandId}`} initials={initialsOf(name)} />
    </span>
  );
}

/**
 * Selector de marca con búsqueda, con la misma anatomía que el de Mensajes directos
 * (`AccountFilter variant="detailed"`): foto, rótulo «MARCA», nombre y su estado. Las encendidas
 * van primero en su grupo.
 */
function BrandPicker({ agents, value, onChange, sendsAllowed }: {
  agents: Agent[];
  value: string | null;
  onChange: (brandId: string) => void;
  sendsAllowed: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();

  const options = useMemo(() => agents
    .map((item) => ({ id: item.agent.brandId, name: item.brandName, state: stateOf(item.agent.commentDm, sendsAllowed) }))
    .sort((left, right) => Number(right.state.tone !== "off") - Number(left.state.tone !== "off") || left.name.localeCompare(right.name, "es")),
  [agents, sendsAllowed]);
  const visible = useMemo(() => {
    const term = normalize(query.trim());
    return term ? options.filter((option) => normalize(option.name).includes(term)) : options;
  }, [options, query]);
  const grouped = options.some((option) => option.state.tone !== "off") && options.some((option) => option.state.tone === "off");
  const selected = options.find((option) => option.id === value);

  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, visible.findIndex((option) => option.id === value)));
    inputRef.current?.focus();
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
    // Solo al abrir: la posición activa luego la mueve el teclado.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const option = visible[active];
    if (option) listRef.current?.querySelector<HTMLElement>(`[data-option-id="${CSS.escape(option.id)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open, visible]);

  function close(returnFocus = false) {
    setOpen(false);
    setQuery("");
    if (returnFocus) triggerRef.current?.focus();
  }
  function choose(id: string) {
    close(true);
    onChange(id);
  }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") { event.preventDefault(); setActive((current) => Math.min(visible.length - 1, current + 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive((current) => Math.max(0, current - 1)); }
    else if (event.key === "Enter") { event.preventDefault(); const option = visible[active]; if (option) choose(option.id); }
    else if (event.key === "Escape") { event.preventDefault(); close(true); }
    else if (event.key === "Tab") close();
  }

  return (
    <div className="account-filter account-filter--detailed cdm-brand-picker" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="account-filter__trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={selected ? `Marca: ${selected.name}. ${selected.state.text}` : "Elegir marca"}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {selected ? <BrandAvatar brandId={selected.id} name={selected.name} /> : null}
        <span className="account-filter__trigger-copy">
          <small>Marca</small>
          <span>{selected?.name ?? "Elige una marca"}</span>
        </span>
        {selected ? <span className={`ai-agent-state ai-agent-state--${selected.state.tone}`} aria-hidden="true">{selected.state.text}</span> : null}
        <CaretDown className="account-filter__caret" size={14} weight="bold" aria-hidden="true" />
      </button>
      {open ? (
        <div className="account-filter__popover">
          <label className="account-filter__search">
            <MagnifyingGlass size={15} aria-hidden="true" />
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => { setQuery(event.target.value); setActive(0); }}
              onKeyDown={onKeyDown}
              placeholder="Buscar marca"
              aria-label="Buscar marca"
              role="combobox"
              aria-expanded="true"
              aria-autocomplete="list"
              aria-controls={listId}
              aria-activedescendant={visible[active] ? `${listId}-${visible[active]!.id}` : undefined}
            />
          </label>
          <ul id={listId} ref={listRef} role="listbox" aria-label="Marcas" className="account-filter__list">
            {visible.map((option, index) => {
              const on = option.state.tone !== "off";
              const startsGroup = grouped && (index === 0 || (visible[index - 1]!.state.tone !== "off") !== on);
              return [
                startsGroup ? (
                  <li key={`grupo-${on ? "on" : "off"}`} role="presentation" className="account-filter__group">
                    {on ? "Encendidas" : "Apagadas"} ({visible.filter((item) => (item.state.tone !== "off") === on).length})
                  </li>
                ) : null,
                <li
                  key={option.id}
                  id={`${listId}-${option.id}`}
                  data-option-id={option.id}
                  role="option"
                  aria-selected={option.id === value}
                  aria-label={`${option.name}. ${option.state.text}`}
                  className={`account-filter__option${index === active ? " is-active" : ""}${option.id === value ? " is-selected" : ""}`}
                  onMouseEnter={() => setActive(index)}
                  onMouseDown={(event) => { event.preventDefault(); choose(option.id); }}
                >
                  <BrandAvatar brandId={option.id} name={option.name} />
                  <span className="account-filter__copy"><strong>{option.name}</strong></span>
                  <span className={`ai-agent-state ai-agent-state--${option.state.tone}`} aria-hidden="true">{option.state.text}</span>
                  {option.id === value ? <Check className="account-filter__check" size={15} weight="bold" aria-hidden="true" /> : <span aria-hidden="true" />}
                </li>,
              ];
            })}
            {query && !visible.length ? <li className="account-filter__empty">Ninguna marca coincide con «{query.trim()}».</li> : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** Interruptor tipo píldora (verde WiWO cuando está encendido). */
function Toggle({ checked, onChange, label, size = "md" }: { checked: boolean; onChange: (value: boolean) => void; label: string; size?: "sm" | "md" }) {
  return (
    <label className={`cdm-toggle cdm-toggle--${size}`}>
      <input type="checkbox" role="switch" checked={checked} aria-label={label} onChange={(event) => onChange(event.target.checked)} />
      <span className="cdm-toggle__track" aria-hidden="true"><span className="cdm-toggle__knob" /></span>
    </label>
  );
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
  const [draft, setDraft] = useState<CommentDmConfig>(emptyConfig);
  const [saving, setSaving] = useState(false);
  const [connection, setConnection] = useState<CommentDmConnectionView | null | undefined>(undefined);
  const [connectionOpen, setConnectionOpen] = useState(false);
  const [sendsAllowed, setSendsAllowed] = useState(false);
  const [options, setOptions] = useState<CommentDmPostOption[] | null>(null);
  const [postsError, setPostsError] = useState<string | null>(null);
  const [network, setNetwork] = useState<"all" | "instagram" | "facebook">("all");
  const [postQuery, setPostQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [openId, setOpenId] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await listAiAgents();
      setOverview(data);
      setSendsAllowed(data.sendsAllowed);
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
    setOpenId(null);
  }, [saved]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  // Conexión y publicaciones de la marca elegida.
  const brandId = selected?.agent.brandId;
  const accountId = selected?.accountId;
  useEffect(() => {
    if (!brandId || !accountId) return;
    let cancelled = false;
    setConnection(undefined);
    setConnectionOpen(false);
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

  const optionById = useMemo(() => new Map((options ?? []).map((option) => [option.postId, option])), [options]);
  const chosen = useMemo(() => new Set(draft.posts.map((post) => post.postId)), [draft.posts]);
  const filtered = useMemo(() => {
    const term = normalize(postQuery.trim());
    return (options ?? [])
      .filter((option) => network === "all" || option.channel === network)
      .filter((option) => !term || normalize(option.label).includes(term));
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

  function askRemove(postId: string) {
    const post = draft.posts.find((item) => item.postId === postId);
    const hasWork = Boolean(post && (post.instructions.trim() || post.links.length || post.keywords.length));
    if (!hasWork) { remove(postId); return; }
    void confirmAction({ title: "¿Quitar esta publicación?", message: "Se pierde la oferta, los enlaces y las palabras clave que escribiste para ella (al guardar).", confirmLabel: "Quitar", tone: "danger" })
      .then((ok) => { if (ok) remove(postId); });
  }

  function toggle(option: CommentDmPostOption) {
    if (chosen.has(option.postId)) { askRemove(option.postId); return; }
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
    setOpenId(option.postId);
  }

  function remove(postId: string) {
    change((config) => { config.posts = config.posts.filter((post) => post.postId !== postId); });
    setOpenId((current) => (current === postId ? null : current));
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
        title: "¿Reemplazar la oferta?",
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
  const draftState = stateOf(draft, sendsAllowed);
  const previewPost = draft.posts.find((post) => post.postId === openId) ?? draft.posts.find((post) => post.active) ?? null;
  const previewOption = previewPost ? optionById.get(previewPost.postId) : undefined;
  const sampleComment = (previewPost?.keywords[0] ?? (draft.allPosts ? draft.allKeywords?.[0] : undefined)) || "¿Precio? 😍";
  const noActivePosts = draft.enabled && !draft.allPosts && !draft.posts.some((post) => post.active);
  const connectionState = connection === undefined
    ? { text: "Revisando…", tone: "off" }
    : connection === null
      ? { text: "Sin conectar", tone: "warn" }
      : connection.status === "error"
        ? { text: "Con error", tone: "warn" }
        : { text: "Conectada", tone: "ok" };

  return (
    <section className="app-view comment-dm-view cdm" aria-labelledby="comment-dm-title">
      <header className="view-header cdm-header">
        <div className="view-header__copy">
          <h1 id="comment-dm-title" className="view-header__title">Comentarios a DM</h1>
          <p className="view-header__description">La IA responde por mensaje privado a quien comenta, con la oferta de cada publicación y la personalidad del Asistente IA.</p>
        </div>
        <div className="view-header__actions">
          {onOpenConnections ? (
            <button className="button button--secondary" type="button" onClick={onOpenConnections}>
              <GearSix size={16} aria-hidden="true" /> Conexiones
            </button>
          ) : null}
          <button className="icon-button" type="button" onClick={() => void load()} disabled={loading} aria-label="Actualizar" title="Actualizar">
            {loading ? <BusyOrb /> : <ArrowClockwise size={18} aria-hidden="true" />}
          </button>
        </div>
      </header>

      {loadError ? <p className="cdm-notice cdm-notice--warn" role="alert"><WarningCircle size={16} weight="fill" aria-hidden="true" />{loadError}</p> : null}

      {overview ? (
        <div className="cdm-toolbar">
          <BrandPicker agents={overview.agents} value={selectedId} onChange={(id) => void chooseBrand(id)} sendsAllowed={sendsAllowed} />
          <p className="cdm-toolbar__summary">
            <strong>{overview.agents.filter((item) => item.agent.commentDm?.enabled).length}</strong> de {overview.agents.length} marcas con respuesta privada encendida
          </p>
        </div>
      ) : loading ? <p className="comment-dm__status"><BusyOrb /> Cargando marcas…</p> : null}

      {overview && !overview.agents.length ? <p className="cdm-empty">No hay marcas con Instagram o Facebook.</p> : null}

      {selected ? (
        <div className="cdm-layout">
          <div className="cdm-main">
            {/* Interruptor principal */}
            <section className={`panel cdm-card cdm-master cdm-master--${draftState.tone}`} aria-label="Estado">
              <span className="cdm-master__icon" aria-hidden="true"><PaperPlaneTilt size={20} weight="duotone" /></span>
              <div className="cdm-master__copy">
                <strong>Responder comentarios por privado</strong>
                <small>
                  {draft.enabled
                    ? sendsAllowed
                      ? `La IA responde ${draft.allPosts ? "en todas las publicaciones" : "en las publicaciones elegidas"}, con los tiempos del Asistente IA.`
                      : "Modo práctica: el servidor no envía nada; en Comentarios queda escrito lo que la IA habría enviado."
                    : "Apagado. Solo responde comentarios nuevos desde que se enciende."}
                </small>
              </div>
              <span className={`ai-agent-state ai-agent-state--${draftState.tone}`}>{draftState.text}</span>
              <Toggle checked={draft.enabled} label={`Responder por privado los comentarios de ${selected.brandName}`} onChange={(value) => change((config) => { config.enabled = value; })} />
              {noActivePosts ? (
                <p className="cdm-notice cdm-notice--warn cdm-master__notice" role="status">
                  <WarningCircle size={16} weight="fill" aria-hidden="true" />Elige al menos una publicación o cambia a «Todas»: si no, no responde nada.
                </p>
              ) : null}
            </section>

            {/* Conexión, resumida en una línea */}
            <section className="panel cdm-card cdm-connection" aria-label="Conexión con WiWO Talk">
              <div className="cdm-connection__row">
                <span className={`cdm-dot cdm-dot--${connectionState.tone}`} aria-hidden="true" />
                <div className="cdm-connection__copy">
                  <span className="eyebrow">Conexión WiWO Talk</span>
                  <strong>
                    {connection
                      ? connection.locationName ?? connection.locationId
                      : connection === null ? "Esta marca aún no está conectada" : "Revisando la conexión…"}
                  </strong>
                  {connection ? (
                    <small>
                      {connection.lastWebhookAt ? `Último aviso ${new Date(connection.lastWebhookAt).toLocaleString("es-CL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : "Todavía no llega ningún aviso del workflow"}
                    </small>
                  ) : connection === null && !isAdmin ? <small>Pídele a un admin que la conecte. Mientras tanto puedes dejar todo listo.</small> : null}
                </div>
                <span className={`cdm-pill cdm-pill--${connectionState.tone}`}>{connectionState.text}</span>
                {connection === undefined || (connection === null && !isAdmin) ? null : (
                  <button type="button" className="button button--secondary cdm-connection__toggle" aria-expanded={connectionOpen} onClick={() => setConnectionOpen((value) => !value)}>
                    {connection === null && !connectionOpen ? <><Plugs size={16} aria-hidden="true" /> Conectar</> : <>{connection === null ? "Cerrar" : "Detalles"} <CaretDown size={14} weight="bold" aria-hidden="true" /></>}
                  </button>
                )}
              </div>
              {connectionOpen && connection !== undefined ? (
                <div className="cdm-connection__body">
                  <CommentDmConnectionCard
                    key={selected.agent.brandId}
                    brandId={selected.agent.brandId}
                    brandName={selected.brandName}
                    connection={connection}
                    isAdmin={isAdmin}
                    onConnection={setConnection}
                    onToast={onToast}
                  />
                </div>
              ) : null}
            </section>

            {/* Publicaciones */}
            <section className="panel cdm-card" aria-labelledby="cdm-posts-title">
              <header className="cdm-card__header">
                <div>
                  <span className="eyebrow">Publicaciones</span>
                  <h2 id="cdm-posts-title" className="cdm-card__title">¿Dónde responde?</h2>
                </div>
                <div className="cdm-segmented" role="radiogroup" aria-label="Qué publicaciones responde">
                  <button type="button" role="radio" aria-checked={!draft.allPosts} className={draft.allPosts ? "" : "is-active"} onClick={() => change((config) => { config.allPosts = false; })}>Solo las elegidas</button>
                  <button type="button" role="radio" aria-checked={Boolean(draft.allPosts)} className={draft.allPosts ? "is-active" : ""} onClick={() => change((config) => { config.allPosts = true; })}>Todas</button>
                </div>
              </header>
              <p className="cdm-hint">
                {draft.allPosts
                  ? "Responde en cualquier publicación con lo que la marca puede contar y el texto de la publicación. Las que elijas usan su propia oferta."
                  : "Solo responde en las publicaciones que elijas abajo."}
              </p>
              {draft.allPosts ? (
                <label className="cdm-field">
                  <span>Solo si el comentario dice <small>(separadas por comas; vacío = todos)</small></span>
                  <input value={(draft.allKeywords ?? []).join(", ")} placeholder="precio, link, info, talla" onChange={(event) => change((config) => { config.allKeywords = list(event.target.value); })} />
                </label>
              ) : null}

              <div className="cdm-gallery__toolbar">
                <div className="cdm-segmented cdm-segmented--small" role="tablist" aria-label="Red social">
                  {([
                    ["all", "Todas", counts.all],
                    ["instagram", "Instagram", counts.instagram],
                    ["facebook", "Facebook", counts.facebook],
                  ] as const).map(([value, label, count]) => (
                    <button key={value} type="button" role="tab" aria-selected={network === value} className={network === value ? "is-active" : ""} onClick={() => { setNetwork(value); setShown(PAGE); }} aria-label={`${label} (${count})`}>
                      {value === "all" ? null : <NetworkIcon channel={value} />}
                      <span className="cdm-segmented__label">{label}</span>
                      <small>{count}</small>
                    </button>
                  ))}
                </div>
                <label className="search-field cdm-gallery__search">
                  <span className="sr-only">Buscar publicación</span>
                  <MagnifyingGlass className="search-field__icon" size={16} aria-hidden="true" />
                  <input className="search-field__input" type="search" value={postQuery} placeholder="Buscar por texto" onChange={(event) => { setPostQuery(event.target.value); setShown(PAGE); }} />
                  {postQuery ? (
                    <button className="icon-button search-field__clear" type="button" aria-label="Limpiar búsqueda" onClick={() => { setPostQuery(""); setShown(PAGE); }}>
                      <X size={14} weight="bold" aria-hidden="true" />
                    </button>
                  ) : null}
                </label>
              </div>

              {options === null ? <p className="comment-dm__status"><BusyOrb /> Cargando publicaciones…</p> : null}
              {postsError ? <p className="cdm-notice cdm-notice--warn" role="alert"><WarningCircle size={16} weight="fill" aria-hidden="true" />{postsError}</p> : null}
              {options && !options.length && !postsError ? <p className="cdm-empty">Metricool aún no trae publicaciones con comentarios de esta cuenta.</p> : null}
              {options && options.length && !filtered.length ? <p className="cdm-empty">Ninguna publicación coincide.</p> : null}
              {filtered.length ? (
                <ul className="cdm-gallery" aria-label="Publicaciones">
                  {filtered.slice(0, shown).map((option) => {
                    const isChosen = chosen.has(option.postId);
                    return (
                      <li key={option.postId}>
                        <button
                          type="button"
                          className={`comment-dm-tile${isChosen ? " is-chosen" : ""}`}
                          aria-pressed={isChosen}
                          aria-label={`${isChosen ? "Quitar" : "Elegir"}: ${option.label}`}
                          title={option.label}
                          onClick={() => toggle(option)}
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
              ) : null}
              {filtered.length > shown ? (
                <button type="button" className="button button--secondary cdm-gallery__more" onClick={() => setShown((value) => value + PAGE)}>Ver más publicaciones ({filtered.length - shown})</button>
              ) : null}
            </section>

            {/* Publicaciones elegidas, en acordeón */}
            <section className="panel cdm-card" aria-labelledby="cdm-chosen-title">
              <header className="cdm-card__header">
                <div>
                  <span className="eyebrow">Ofertas</span>
                  <h2 id="cdm-chosen-title" className="cdm-card__title">Publicaciones elegidas <small>{draft.posts.length} de {MAX_POSTS}</small></h2>
                </div>
              </header>
              {draft.posts.length ? (
                <ul className="cdm-posts">
                  {draft.posts.map((post) => {
                    const option = optionById.get(post.postId);
                    const isOpen = openId === post.postId;
                    const when = validity(post);
                    const bodyId = `cdm-post-${post.postId}`;
                    return (
                      <li key={post.postId} className={`cdm-post${isOpen ? " is-open" : ""}${post.active ? "" : " is-paused"}`}>
                        <div className="cdm-post__row">
                          <button type="button" className="cdm-post__toggle" aria-expanded={isOpen} aria-controls={bodyId} onClick={() => setOpenId(isOpen ? null : post.postId)}>
                            <span className="cdm-post__thumb"><Thumb url={option?.thumbnailUrl} text={post.label} compact /></span>
                            <span className="cdm-post__copy">
                              <strong>{post.label || "Publicación"}</strong>
                              <small>
                                {option ? <NetworkIcon channel={option.channel} size={12} /> : null}
                                {post.active ? null : <span className="cdm-post__paused">En pausa</span>}
                                <span>{post.instructions.trim() ? "Con oferta" : "Sin oferta (usa lo que la marca puede contar)"}</span>
                                {post.keywords.length ? <span>Si dice: {post.keywords.slice(0, 3).join(", ")}{post.keywords.length > 3 ? "…" : ""}</span> : null}
                                {when ? <span>{when}</span> : null}
                              </small>
                            </span>
                            <CaretDown className="cdm-post__caret" size={14} weight="bold" aria-hidden="true" />
                          </button>
                          <Toggle size="sm" checked={post.active} label={`${post.active ? "Pausar" : "Reanudar"}: ${post.label || "publicación"}`} onChange={(value) => setPost(post.postId, (item) => { item.active = value; })} />
                        </div>
                        {isOpen ? (
                          <div className="cdm-post__body" id={bodyId}>
                            {post.active ? null : <p className="cdm-notice">En pausa: no responde en esta publicación{draft.allPosts ? " (ni con la respuesta general)" : ""}.</p>}
                            <label className="cdm-field">
                              <span>Oferta o cómo responder</span>
                              <textarea rows={3} maxLength={2000} value={post.instructions} placeholder="Ej.: 20% de descuento hasta el domingo; envío gratis sobre $40.000." onChange={(event) => setPost(post.postId, (value) => { value.instructions = event.target.value; })} />
                            </label>
                            <label className="cdm-field">
                              <span>Enlaces que puede enviar <small>(separados por comas, https)</small></span>
                              <input value={post.links.join(", ")} placeholder="https://tienda.cl/producto" onChange={(event) => setPost(post.postId, (value) => { value.links = list(event.target.value); })} />
                            </label>
                            <div className="cdm-fields">
                              <label className="cdm-field cdm-field--wide">
                                <span>Solo si el comentario dice <small>(vacío = todos)</small></span>
                                <input value={post.keywords.join(", ")} placeholder="precio, link, info" onChange={(event) => setPost(post.postId, (value) => { value.keywords = list(event.target.value); })} />
                              </label>
                              <label className="cdm-field">
                                <span>Desde</span>
                                <input type="datetime-local" value={toLocalInput(post.startsAt)} onChange={(event) => setPost(post.postId, (value) => { value.startsAt = fromLocalInput(event.target.value); })} />
                              </label>
                              <label className="cdm-field">
                                <span>Hasta</span>
                                <input type="datetime-local" value={toLocalInput(post.endsAt)} onChange={(event) => setPost(post.postId, (value) => { value.endsAt = fromLocalInput(event.target.value); })} />
                              </label>
                            </div>
                            <div className="cdm-post__actions">
                              <button type="button" className="button button--secondary" onClick={() => void suggest(post)} disabled={!aiEnabled || suggesting !== null} title={aiEnabled ? "La IA lee el texto de la publicación (no la imagen) y lo que la marca puede contar, y sugiere la oferta, los enlaces y las palabras clave para que los revises" : "La IA no está disponible para esta marca"}>
                                {suggesting === post.postId ? <BusyOrb /> : <MagicWand size={16} weight="bold" aria-hidden="true" />} Sugerir con IA
                              </button>
                              {post.postUrl ? <a className="button button--secondary" href={post.postUrl} target="_blank" rel="noreferrer"><LinkSimple size={16} aria-hidden="true" /> Ver publicación</a> : null}
                              <button type="button" className="button cdm-post__remove" onClick={() => askRemove(post.postId)}><Trash size={16} aria-hidden="true" /> Quitar</button>
                            </div>
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="cdm-empty">
                  {draft.allPosts ? "Ninguna todavía: todas responden con la respuesta general. Elige una arriba para darle su propia oferta." : "Toca una publicación arriba para elegirla y escribir su oferta."}
                </p>
              )}
            </section>
          </div>

          {/* Vista de ejemplo: la publicación, el comentario y el mensaje privado en una sola pantalla. */}
          <aside className="cdm-preview" aria-label="Vista de ejemplo">
            <span className="eyebrow">Vista de ejemplo</span>
            <div className="comment-dm-phone">
              <div className="comment-dm-phone__bar">
                <span className="comment-dm-phone__avatar"><ProfileAvatar url={`/api/media/brand-picture/${selected.agent.brandId}`} initials={initialsOf(selected.brandName)} /></span>
                <strong>{selected.brandName}</strong>
                <PaperPlaneTilt size={16} aria-hidden="true" />
              </div>
              <div className="comment-dm-phone__screen">
                <div className="cdm-phone__post">
                  <span className="cdm-phone__post-thumb">
                    {previewPost ? <Thumb url={previewOption?.thumbnailUrl} text={previewPost.label} compact /> : <span className="comment-dm-thumb comment-dm-thumb--empty"><ImageSquare size={16} aria-hidden="true" /></span>}
                  </span>
                  <p>{previewPost ? previewPost.label || "Publicación sin texto" : draft.allPosts ? "Cualquier publicación de la marca" : "Elige una publicación"}</p>
                </div>
                <div className="comment-dm-phone__comment">
                  <span className="comment-dm-phone__avatar comment-dm-phone__avatar--user" aria-hidden="true">A</span>
                  <p><strong>alguien</strong> {sampleComment}</p>
                </div>
                <span className="cdm-phone__divider">Mensaje privado</span>
                <div className="comment-dm-phone__bubble comment-dm-phone__bubble--out">
                  {previewPost?.instructions.trim()
                    ? <>La IA escribe con la personalidad de {selected.brandName} usando: <em>{previewPost.instructions.trim().slice(0, 160)}{previewPost.instructions.trim().length > 160 ? "…" : ""}</em></>
                    : <>La IA escribe con la personalidad de {selected.brandName}, lo que la marca puede contar y el texto de la publicación.</>}
                  {previewPost?.links.length ? (
                    <span className="comment-dm-phone__links">
                      {previewPost.links.slice(0, 3).map((link) => <span key={link}><LinkSimple size={11} aria-hidden="true" /> {link.replace(/^https:\/\//, "")}</span>)}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
            <small className="cdm-preview__note">El texto real lo escribe la IA al llegar cada comentario. Lo delicado recibe el pedido de datos y queda para el equipo; si la persona contesta, sigue en Mensajes directos.</small>
          </aside>
        </div>
      ) : null}

      {selected ? (
        <footer className={`cdm-savebar${dirty ? " is-dirty" : ""}`}>
          <button type="button" className="button button--primary" disabled={!dirty || saving} onClick={() => void save()}>{saving ? <BusyOrb /> : null}{saving ? "Guardando…" : "Guardar"}</button>
          <button type="button" className="button button--secondary" disabled={!dirty || saving} onClick={() => setDraft(structuredClone(saved))}>Descartar</button>
          <small>{dirty ? "Cambios sin guardar" : selected.agent.updatedBy ? `Último cambio por ${selected.agent.updatedBy}` : "Sin cambios"}</small>
        </footer>
      ) : null}
    </section>
  );
}
