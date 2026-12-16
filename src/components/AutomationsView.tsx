/**
 * Operación SAC → Automatizaciones (pedido del usuario, diciembre 2026: «agregar automatizaciones como
 * las que tiene Vistasocial, para que responda a ciertos mensajes de manera automática»). Una lista de
 * todas las marcas, como la de Vistasocial: nombre, cuándo se activa, palabras clave, cuántas veces
 * respondió, la última vez y un interruptor. Cada regla responde con IA (siguiendo una instrucción y la
 * personalidad del Asistente IA de la marca) o con un texto fijo. Reglas en server/automations.ts.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowClockwise,
  ChatCircleDots,
  ChatsCircle,
  Check,
  FacebookLogo,
  InstagramLogo,
  Lightning,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Sparkle,
  TextAa,
  Trash,
  WarningCircle,
  WhatsappLogo,
  X,
} from "@phosphor-icons/react";
import {
  loadAutomations,
  saveBrandAutomations,
  type AiAgentChannel,
  type AutomationsBrand,
  type BrandAutomation,
} from "../lib/api";
import { confirmAction } from "../lib/confirm";
import { BusyOrb } from "./ThinkingOrb";
import { ProfileAvatar } from "./ProfileAvatar";
import { AgentBrandPicker, PillToggle, initialsOf, type AgentBrandOption } from "./AgentBrandPicker";

type Toast = { tone: "success" | "warning"; title: string; detail: string; sound?: boolean };
type Filter = "all" | "active" | "paused";
type Draft = BrandAutomation & { brandId: string; isNew: boolean };

const NETWORK: Record<AiAgentChannel, { label: string; Icon: typeof InstagramLogo }> = {
  instagram: { label: "Instagram", Icon: InstagramLogo },
  facebook: { label: "Facebook", Icon: FacebookLogo },
  whatsapp: { label: "WhatsApp", Icon: WhatsappLogo },
};
const SURFACE_LABEL = { dm: "Mensajes directos", comment: "Comentarios · respuesta privada" } as const;
const list = (value: string) => [...new Set(value.split(",").map((item) => item.trim()).filter(Boolean))];

function relative(value?: string): string {
  if (!value) return "Nunca";
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(value)) / 60_000));
  if (minutes < 60) return minutes < 1 ? "Ahora" : `Hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `Hace ${hours} h`;
  return new Date(value).toLocaleDateString("es-CL", { day: "numeric", month: "short", year: "numeric" });
}

function surfaceChannels(brand: AutomationsBrand | undefined, surface: BrandAutomation["surface"]): AiAgentChannel[] {
  const channels = brand?.channels ?? [];
  return surface === "comment" ? channels.filter((channel) => channel !== "whatsapp") : channels;
}

export function AutomationsView({ onToast, onOpenAssistant }: { onToast: (toast: Toast) => void; onOpenAssistant?: () => void }) {
  const [data, setData] = useState<{ aiReady: boolean; brands: AutomationsBrand[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [brandFilter, setBrandFilter] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [keywordsText, setKeywordsText] = useState("");
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await loadAutomations());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudieron cargar las automatizaciones.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const brands = data?.brands ?? [];
  const brandById = useMemo(() => new Map(brands.map((brand) => [brand.brandId, brand])), [brands]);
  const rows = useMemo(() => brands.flatMap((brand) => brand.automations.map((automation) => ({ brand, automation }))), [brands]);
  const counts = {
    all: rows.length,
    active: rows.filter((row) => row.automation.active).length,
    paused: rows.filter((row) => !row.automation.active).length,
  };
  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("es-CL");
    return rows.filter(({ brand, automation }) => (filter === "all" || (filter === "active") === automation.active)
      && (!brandFilter || brand.brandId === brandFilter)
      && (!needle || automation.name.toLocaleLowerCase("es-CL").includes(needle)
        || brand.brandName.toLocaleLowerCase("es-CL").includes(needle)
        || automation.keywords.some((keyword) => keyword.toLocaleLowerCase("es-CL").includes(needle))));
  }, [rows, filter, brandFilter, query]);

  async function persist(brandId: string, automations: BrandAutomation[], success: string): Promise<boolean> {
    setSaving(brandId);
    try {
      await saveBrandAutomations(brandId, automations);
      onToast({ tone: "success", title: success, detail: brandById.get(brandId)?.brandName ?? "" });
      await load();
      return true;
    } catch (cause) {
      onToast({ tone: "warning", title: "No se pudo guardar", detail: cause instanceof Error ? cause.message : "Intenta nuevamente." });
      return false;
    } finally {
      setSaving(null);
    }
  }

  function startNew() {
    const brand = brandById.get(brandFilter) ?? brands[0];
    if (!brand) return;
    setDraft({
      id: crypto.randomUUID(), brandId: brand.brandId, isNew: true, name: "", active: true, surface: "dm",
      channels: surfaceChannels(brand, "dm"), keywords: [], action: brand.aiAllowed && data?.aiReady ? "ai" : "text", instruction: "", text: "",
    });
    setKeywordsText("");
  }

  function edit(brand: AutomationsBrand, automation: BrandAutomation) {
    setDraft({ ...automation, brandId: brand.brandId, isNew: false });
    setKeywordsText(automation.keywords.join(", "));
  }

  async function saveDraft() {
    if (!draft) return;
    const brand = brandById.get(draft.brandId);
    if (!brand) return;
    const clean: BrandAutomation = { ...draft, name: draft.name.trim(), keywords: list(keywordsText) };
    const next = draft.isNew ? [...brand.automations, clean] : brand.automations.map((item) => (item.id === draft.id ? clean : item));
    if (await persist(brand.brandId, next, draft.isNew ? "Automatización creada" : "Automatización guardada")) setDraft(null);
  }

  async function toggle(brand: AutomationsBrand, automation: BrandAutomation, active: boolean) {
    await persist(brand.brandId, brand.automations.map((item) => (item.id === automation.id ? { ...item, active } : item)), active ? "Automatización activada" : "Automatización en pausa");
  }

  async function remove() {
    if (!draft || draft.isNew) return;
    const brand = brandById.get(draft.brandId);
    if (!brand) return;
    const confirmed = await confirmAction({
      title: `¿Eliminar «${draft.name}»?`,
      message: "Deja de responder desde ahora. Las respuestas que ya envió siguen en los chats.",
      confirmLabel: "Eliminar",
      tone: "danger",
    });
    if (!confirmed) return;
    if (await persist(brand.brandId, brand.automations.filter((item) => item.id !== draft.id), "Automatización eliminada")) setDraft(null);
  }

  // Selector de marca con foto, como en Asistente IA: las marcas con automatizaciones activas primero.
  const pickerOptions = useMemo<AgentBrandOption[]>(() => brands.map((brand) => {
    const active = brand.automations.filter((item) => item.active).length;
    return {
      id: brand.brandId,
      name: brand.brandName,
      state: active
        ? { text: `${active} ${active === 1 ? "activa" : "activas"}`, tone: "on" }
        : { text: brand.automations.length ? "En pausa" : "Sin reglas", tone: "off" },
    };
  }), [brands]);
  const groupLabels = { on: "Con automatizaciones activas", off: "Sin automatizaciones activas" };

  const draftBrand = draft ? brandById.get(draft.brandId) : undefined;
  const draftChannels = surfaceChannels(draftBrand, draft?.surface ?? "dm");
  const aiAvailable = Boolean(data?.aiReady && draftBrand?.aiAllowed);
  const draftProblem = !draft ? null
    : !draft.name.trim() ? "Ponle un nombre."
      : !draft.channels.length ? "Elige al menos una red."
        : draft.action === "ai" ? (!draft.instruction.trim() ? "Escribe la instrucción para la IA." : draft.active && !aiAvailable ? "La IA no está disponible para esta marca: usa un texto fijo o déjala en pausa." : null)
          : !draft.text.trim() ? "Escribe el texto que se envía." : null;

  return (
    <section className="app-view automations-view cdm aia" aria-labelledby="automations-title">
      <header className="view-header cdm-header">
        <div className="view-header__copy">
          <h1 id="automations-title" className="view-header__title">Automatizaciones</h1>
        </div>
        <div className="view-header__actions">
          <button className="icon-button" type="button" onClick={() => void load()} disabled={loading} aria-label="Actualizar" title="Actualizar">
            {loading ? <BusyOrb /> : <ArrowClockwise size={18} aria-hidden="true" />}
          </button>
          <button className="button button--primary" type="button" onClick={startNew} disabled={!brands.length || Boolean(draft)}>
            <Plus size={16} weight="bold" aria-hidden="true" /> Nueva automatización
          </button>
        </div>
      </header>

      {error ? <p className="cdm-notice cdm-notice--warn" role="alert"><WarningCircle size={16} weight="fill" aria-hidden="true" />{error}</p> : null}
      {!data && loading ? <p className="comment-dm__status"><BusyOrb /> Cargando automatizaciones…</p> : null}

      {draft && draftBrand ? (
        <section className="panel auto-editor" aria-labelledby="auto-editor-title">
          <header className="aia-block__head">
            <h2 id="auto-editor-title">{draft.isNew ? "Nueva automatización" : `Editar · ${draft.name || "sin nombre"}`}</h2>
            <button type="button" className="icon-button" onClick={() => setDraft(null)} aria-label="Cerrar sin guardar" title="Cerrar sin guardar"><X size={18} aria-hidden="true" /></button>
          </header>
          <div className="aia-grid">
            <div className="cdm-field">
              <span>Marca</span>
              <AgentBrandPicker
                options={pickerOptions}
                value={draft.brandId}
                groupLabels={groupLabels}
                disabled={!draft.isNew}
                onChange={(brandId) => setDraft({ ...draft, brandId, channels: surfaceChannels(brandById.get(brandId), draft.surface) })}
              />
            </div>
            <label className="cdm-field">
              <span>Nombre</span>
              <input value={draft.name} maxLength={80} placeholder="Responder a productos no entregados" onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            </label>
          </div>
          <div className="aia-grid">
            <div className="cdm-field">
              <span>Cuándo</span>
              <div className="cdm-segmented" role="radiogroup" aria-label="Cuándo se activa">
                {(["dm", "comment"] as const).map((surface) => (
                  <button key={surface} type="button" role="radio" aria-checked={draft.surface === surface} className={draft.surface === surface ? "is-active" : ""} onClick={() => setDraft({ ...draft, surface, channels: draft.channels.filter((channel) => surfaceChannels(draftBrand, surface).includes(channel)).length ? draft.channels.filter((channel) => surfaceChannels(draftBrand, surface).includes(channel)) : surfaceChannels(draftBrand, surface) })}>
                    {surface === "dm" ? <ChatCircleDots size={14} aria-hidden="true" /> : <ChatsCircle size={14} aria-hidden="true" />}
                    {surface === "dm" ? "Mensaje directo" : "Comentario"}
                  </button>
                ))}
              </div>
            </div>
            <div className="cdm-field">
              <span>Redes</span>
              <div className="cdm-segmented cdm-segmented--small" role="group" aria-label="Redes">
                {draftChannels.map((channel) => {
                  const on = draft.channels.includes(channel);
                  const { label, Icon } = NETWORK[channel];
                  return (
                    <button key={channel} type="button" aria-pressed={on} className={on ? "is-active" : ""} onClick={() => setDraft({ ...draft, channels: on ? draft.channels.filter((item) => item !== channel) : [...draft.channels, channel] })}>
                      {on ? <Check size={12} weight="bold" aria-hidden="true" /> : null}<Icon size={14} weight="fill" aria-hidden="true" />{label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          {draft.surface === "comment" ? (
            <p className={`cdm-notice${draftBrand.commentDmConnected ? "" : " cdm-notice--warn"}`}>
              {draftBrand.commentDmConnected ? <ChatsCircle size={16} aria-hidden="true" /> : <WarningCircle size={16} weight="fill" aria-hidden="true" />}
              {draftBrand.commentDmConnected
                ? "Responde por mensaje privado a quien comenta, en cualquier publicación, por WiWO Talk."
                : "Esta marca no tiene la conexión de respuesta privada: un admin la agrega en Configuración → Integraciones. Mientras tanto no responde."}
            </p>
          ) : null}
          <label className="cdm-field">
            <span>Si el mensaje dice <small>(palabras clave separadas por comas; vacío = cualquier mensaje)</small></span>
            <input value={keywordsText} placeholder="pedido, no llegó, despacho, seguimiento" onChange={(event) => setKeywordsText(event.target.value)} />
          </label>
          <div className="cdm-field">
            <span>Qué hace</span>
            <div className="cdm-segmented" role="radiogroup" aria-label="Qué hace">
              <button type="button" role="radio" aria-checked={draft.action === "ai"} className={draft.action === "ai" ? "is-active" : ""} onClick={() => setDraft({ ...draft, action: "ai" })}><Sparkle size={14} aria-hidden="true" /> Responder con IA</button>
              <button type="button" role="radio" aria-checked={draft.action === "text"} className={draft.action === "text" ? "is-active" : ""} onClick={() => setDraft({ ...draft, action: "text" })}><TextAa size={14} aria-hidden="true" /> Texto fijo</button>
            </div>
          </div>
          {draft.action === "ai" ? (
            <label className="cdm-field">
              <span>Instrucción para la IA <small>(rol, propósito, qué datos pedir…)</small></span>
              <textarea rows={6} maxLength={4000} value={draft.instruction} placeholder="Eres el asistente de la marca. Si el cliente dice que su pedido no llegó, pídele el número de pedido y explícale los plazos de despacho…" onChange={(event) => setDraft({ ...draft, instruction: event.target.value })} />
              <small className="cdm-hint">Usa la personalidad y lo que puede contar del Asistente IA de {draftBrand.brandName}. Si no sabe qué responder, pasa el caso a una persona.</small>
            </label>
          ) : (
            <label className="cdm-field">
              <span>Texto que se envía <small>({"{nombre}"} = nombre del cliente)</small></span>
              <textarea rows={4} maxLength={1000} value={draft.text} placeholder="¡Hola {nombre}! Tu código de descuento es…" onChange={(event) => setDraft({ ...draft, text: event.target.value })} />
            </label>
          )}
          <div className="aia-switch-row">
            <span><strong>Activa</strong><small>Responde solo mensajes que lleguen desde que se activa. Nunca lo delicado ni a quien pide una persona.</small></span>
            <PillToggle size="sm" checked={draft.active} label="Automatización activa" onChange={(value) => setDraft({ ...draft, active: value })} />
          </div>
          {draftProblem ? <p className="cdm-hint auto-editor__problem" role="status">{draftProblem}</p> : null}
          <footer className="auto-editor__actions">
            <button type="button" className="button button--primary" disabled={Boolean(draftProblem) || saving !== null} onClick={() => void saveDraft()}>{saving ? <BusyOrb /> : null}{draft.isNew ? "Crear" : "Guardar"}</button>
            <button type="button" className="button button--secondary" onClick={() => setDraft(null)}>Cancelar</button>
            {!draft.isNew ? <button type="button" className="button auto-editor__delete" onClick={() => void remove()} disabled={saving !== null}><Trash size={15} aria-hidden="true" /> Eliminar</button> : null}
          </footer>
        </section>
      ) : null}

      {data ? (
        <section className="panel auto-list" aria-label="Automatizaciones">
          <div className="auto-list__toolbar">
            <label className="search-field">
              <span className="sr-only">Buscar por nombre, marca o palabra clave</span>
              <MagnifyingGlass className="search-field__icon" size={18} aria-hidden="true" />
              <input className="search-field__input" type="search" value={query} placeholder="Buscar por nombre, marca o palabra" onChange={(event) => setQuery(event.target.value)} />
            </label>
            <div className="cdm-segmented cdm-segmented--small" role="radiogroup" aria-label="Estado">
              {([["all", "Todas"], ["active", "Activas"], ["paused", "En pausa"]] as const).map(([value, label]) => (
                <button key={value} type="button" role="radio" aria-checked={filter === value} className={filter === value ? "is-active" : ""} onClick={() => setFilter(value)}>
                  {label} <small>{counts[value]}</small>
                </button>
              ))}
            </div>
            <AgentBrandPicker options={pickerOptions} value={brandFilter} allLabel="Todas las marcas" groupLabels={groupLabels} className="auto-brand-filter" onChange={setBrandFilter} />
          </div>

          {!rows.length ? (
            <div className="auto-empty">
              <Lightning size={28} weight="duotone" aria-hidden="true" />
              <strong>Crea tu primera automatización</strong>
              <p>Responde sola los mensajes que dicen ciertas palabras, por ejemplo «pedido» o «código de descuento».</p>
              <button type="button" className="button button--primary" onClick={startNew} disabled={!brands.length || Boolean(draft)}><Plus size={16} weight="bold" aria-hidden="true" /> Nueva automatización</button>
            </div>
          ) : (
            <div className="table-scroll">
              <table className="data-table auto-table">
                <thead>
                  <tr>
                    <th scope="col">Automatización</th>
                    <th scope="col">Cuándo</th>
                    <th scope="col" className="numeric">Enviados</th>
                    <th scope="col">Última</th>
                    <th scope="col">Estado</th>
                    <th scope="col"><span className="sr-only">Editar</span></th>
                  </tr>
                </thead>
                <tbody>
                  {!visible.length ? <tr><td colSpan={6} className="reports-muted">Ninguna coincide con los filtros.</td></tr> : null}
                  {visible.map(({ brand, automation }) => {
                    const practice = automation.surface === "comment" ? !brand.commentSendsAllowed : !brand.sendsAllowed;
                    const blocked = automation.surface === "comment" && !brand.commentDmConnected;
                    return (
                      <tr key={automation.id} className={automation.active ? "" : "is-paused"}>
                        <td>
                          <div className="auto-table__name">
                            <span className="auto-table__avatar"><ProfileAvatar url={`/api/media/brand-picture/${brand.brandId}`} initials={initialsOf(brand.brandName)} /></span>
                            <span>
                              <strong>{automation.name}</strong>
                              <small>{brand.brandName} · {automation.action === "ai" ? "Responde con IA" : "Texto fijo"}</small>
                            </span>
                          </div>
                        </td>
                        <td>
                          <div className="auto-table__when">
                            <span>
                              {SURFACE_LABEL[automation.surface]}
                              {automation.channels.map((channel) => { const { label, Icon } = NETWORK[channel]; return <Icon key={channel} size={13} weight="fill" aria-label={label} />; })}
                            </span>
                            <span className="auto-table__chips">
                              {automation.keywords.length ? automation.keywords.slice(0, 2).map((keyword) => <span key={keyword} className="auto-chip">{keyword}</span>) : <span className="auto-chip">cualquier mensaje</span>}
                              {automation.keywords.length > 2 ? <span className="auto-chip" title={automation.keywords.slice(2).join(", ")}>+{automation.keywords.length - 2}</span> : null}
                            </span>
                          </div>
                        </td>
                        <td className="numeric">
                          <strong>{automation.stats.sent.toLocaleString("es-CL")}</strong>
                          {automation.stats.practice ? <small className="auto-table__practice">{automation.stats.practice} en práctica</small> : null}
                        </td>
                        <td className={automation.stats.lastAt ? "" : "reports-muted"}>{relative(automation.stats.lastAt)}</td>
                        <td>
                          <div className="auto-table__state">
                            <PillToggle size="sm" checked={automation.active} disabled={saving === brand.brandId} label={`${automation.name}: ${automation.active ? "activa" : "en pausa"}`} onChange={(value) => void toggle(brand, automation, value)} />
                            <span className={`ai-agent-state ai-agent-state--${!automation.active ? "off" : blocked ? "off" : practice ? "practice" : "on"}`}>
                              {!automation.active ? "En pausa" : blocked ? "Sin conexión" : practice ? "En práctica" : "Activa"}
                            </span>
                          </div>
                        </td>
                        <td>
                          <button type="button" className="icon-button" onClick={() => edit(brand, automation)} disabled={Boolean(draft)} aria-label={`Editar ${automation.name}`} title="Editar"><PencilSimple size={17} aria-hidden="true" /></button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <footer className="panel__footer reports-footnote">
            Si un mensaje calza con varias, responde la primera creada. Lo delicado y quien pide una persona quedan para el equipo.
            {onOpenAssistant ? <> La personalidad y lo que puede contar se ajustan en <button type="button" className="text-button" onClick={onOpenAssistant}>Asistente IA</button>.</> : null}
          </footer>
        </section>
      ) : null}
    </section>
  );
}
