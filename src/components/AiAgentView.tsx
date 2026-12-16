/**
 * Asistente IA por marca (pedido del usuario, noviembre 2026): supervisores y admins ajustan su
 * personalidad y sus mensajes por defecto (con ayuda de la IA), lo prueban con un mensaje de
 * ejemplo y deciden si responde solo los mensajes directos. Responde hasta que el caso necesita a
 * una persona y entonces se lo pasa al equipo. Ver server/ai-agent.ts.
 *
 * Segundo rediseño (pedido del usuario, diciembre 2026: «siento que el diseño está muy raro»): una
 * franja de estado (marca, redes, estado e interruptor) y un solo aviso arriba; los ajustes en tres
 * pestañas sin cajas anidadas (Personalidad, Conocimiento con «Subir archivos» y «Leer el sitio con
 * IA», Reglas); la prueba como chat oscuro al lado; enlaces a Automatizaciones y a la respuesta
 * privada a comentarios; barra de guardado fija. Sin descripción bajo el título.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowClockwise,
  BookOpenText,
  CaretRight,
  Check,
  FileArrowUp,
  Clock,
  FacebookLogo,
  WhatsappLogo,
  Globe,
  Lightning,
  HandWaving,
  InstagramLogo,
  MagicWand,
  PaperPlaneRight,
  PaperPlaneTilt,
  Plus,
  Smiley,
  Trash,
  UserSwitch,
  WarningCircle,
} from "@phosphor-icons/react";
import {
  AGENT_FILE_MAX_BYTES,
  improveAiAgentText,
  learnAiAgentFiles,
  learnAiAgentWebsite,
  listAiAgents,
  previewAiAgent,
  saveAiAgent,
  suggestAiAgentPersona,
  type AgentDataField,
  type AiAgentFilesResult,
  type AiAgentPersonaSuggestion,
  type AiAgentPreview,
  type AiAgentsOverview,
  type BrandAiAgentConfig,
} from "../lib/api";
import { confirmAction } from "../lib/confirm";
import { WEEKDAYS, defaultAfterHoursText, defaultBusinessHours, validRange } from "../lib/business-hours";
import { BusyOrb } from "./ThinkingOrb";
import { ProfileAvatar } from "./ProfileAvatar";
import { AgentBrandPicker, PillToggle, initialsOf, type AgentState } from "./AgentBrandPicker";

type Toast = { tone: "success" | "warning"; title: string; detail: string; sound?: boolean };
type TabId = "persona" | "knowledge" | "rules";

const list = (value: string) => value.split(",").map((item) => item.trim()).filter(Boolean);

function stateLabel(agent: BrandAiAgentConfig, sendsAllowed: boolean): AgentState {
  if (!agent.enabled) return { text: "Apagado", tone: "off" };
  return sendsAllowed ? { text: "Respondiendo", tone: "on" } : { text: "En práctica", tone: "practice" };
}

const TIMING_DEFAULTS = { generalMinMinutes: 4, generalMaxMinutes: 8, assignedFallbackMinutes: 0 };
const DATA_REQUEST_DEFAULTS = { enabled: true, fields: ["nombre", "correo", "telefono", "rut", "pedido"] as AgentDataField[], message: "" };
const DATA_FIELDS: Array<{ key: AgentDataField; label: string }> = [
  { key: "nombre", label: "Nombre" },
  { key: "correo", label: "Correo" },
  { key: "telefono", label: "Teléfono" },
  { key: "rut", label: "RUT" },
  { key: "pedido", label: "N.º de pedido" },
];
const minutes = (value: string, max: number) => Math.min(max, Math.max(0, Math.round(Number(value) || 0)));

/** Propuesta de personalidad de la IA: lo de ahora al lado de lo propuesto, con sus razones. */
function PersonaProposal({ suggestion, current, onApply, onDiscard }: {
  suggestion: AiAgentPersonaSuggestion;
  current: BrandAiAgentConfig["persona"];
  onApply: () => void;
  onDiscard: () => void;
}) {
  const { stats } = suggestion;
  const basis = suggestion.basis ?? ([
    stats.replies ? `${stats.replies} respuesta${stats.replies === 1 ? "" : "s"} del equipo` : null,
    stats.posts ? `${stats.posts} publicaci${stats.posts === 1 ? "ón" : "ones"}` : null,
  ].filter(Boolean).join(" y ") || "la información de la marca");
  const facts = stats.replies ? [
    stats.tu || stats.usted ? `trata de ${stats.tu >= stats.usted ? "tú" : "usted"} en ${Math.max(stats.tu, stats.usted)} de ${stats.replies}` : null,
    `emojis en ${stats.emojiShare} %`,
    stats.medianWords ? `unas ${stats.medianWords} palabras por respuesta` : null,
  ].filter(Boolean).join(" · ") : "";
  const newWords = suggestion.neverSay.filter((word) => !current.neverSay.some((item) => item.toLocaleLowerCase("es") === word.toLocaleLowerCase("es")));
  const rows: Array<{ label: string; now: string; next: string }> = [
    { label: "Tono y claridad", now: current.tone || "—", next: suggestion.tone },
    { label: "Trato", now: current.formality === "usted" ? "Usted" : "Tú", next: suggestion.formality === "usted" ? "Usted" : "Tú" },
    { label: "Emojis", now: current.emojis ? "Sí" : "No", next: suggestion.emojis ? "Sí" : "No" },
    ...(suggestion.greeting ? [{ label: "Saludo", now: current.greeting || "—", next: suggestion.greeting }] : []),
    ...(suggestion.signOff ? [{ label: "Despedida", now: current.signOff || "—", next: suggestion.signOff }] : []),
    ...(newWords.length ? [{ label: "Nunca dice (se agrega)", now: current.neverSay.join(", ") || "—", next: newWords.join(", ") }] : []),
  ];
  return (
    <section className="aia-proposal" aria-label="Personalidad propuesta por la IA">
      <header>
        <strong>Propuesta de la IA</strong>
        <small>Según {basis}{facts ? `: ${facts}` : ""}.</small>
      </header>
      <dl>
        {rows.map((row) => (
          <div key={row.label} className={row.now === row.next ? "is-same" : ""}>
            <dt>{row.label}</dt>
            <dd>
              <span className="aia-proposal__next">{row.next}</span>
              {row.now !== row.next ? <span className="aia-proposal__now">Ahora: {row.now}</span> : <span className="aia-proposal__now">Sin cambios</span>}
            </dd>
          </div>
        ))}
      </dl>
      {suggestion.reasons.length ? (
        <ul className="aia-proposal__reasons">
          {suggestion.reasons.map((reason) => <li key={reason}>{reason}</li>)}
        </ul>
      ) : null}
      <div className="aia-proposal__actions">
        <button type="button" className="button button--primary" onClick={onApply}>Aplicar</button>
        <button type="button" className="button button--secondary" onClick={onDiscard}>Descartar</button>
      </div>
    </section>
  );
}

/**
 * Lo que el servidor leyó del sitio en la lectura diaria de las 23:59 (pedido del usuario, diciembre
 * 2026). Va aparte de «Lo que puede contar» y no se edita: se actualiza solo cada noche.
 */
function SiteKnowledgeNote({ site, hasWebsite }: { site?: BrandAiAgentConfig["siteKnowledge"]; hasWebsite: boolean }) {
  if (!hasWebsite && !site) return null;
  const when = (value: string) => new Date(value).toLocaleString("es-CL", { dateStyle: "medium", timeStyle: "short" });
  return (
    <div className="aia-site">
      <p>
        <Clock size={14} aria-hidden="true" />
        <span>
          <strong>Se vuelve a leer cada día a las 23:59.</strong>{" "}
          {site?.text
            ? `Última lectura: ${when(site.readAt)} (${site.pagesRead} de ${site.pagesTotal} páginas). La IA usa ese resumen además de lo que escribas abajo.`
            : "Aún no hay una lectura nocturna guardada."}
          {site?.error ? <em className="aia-site__error"> Última noche no se pudo leer{site.failedAt ? ` (${when(site.failedAt)})` : ""}: {site.error}</em> : null}
        </span>
      </p>
      {site?.text ? (
        <details className="aia-files__preview">
          <summary>Ver lo leído del sitio</summary>
          <pre>{site.text}</pre>
        </details>
      ) : null}
    </div>
  );
}

export function AiAgentView({ onToast, onOpenCommentDm, onOpenAutomations }: {
  onToast: (toast: Toast) => void;
  /** Se mantiene por compatibilidad. */
  isAdmin?: boolean;
  /** Abre Operación SAC → Comentarios a DM. */
  onOpenCommentDm?: () => void;
  /** Abre Operación SAC → Automatizaciones. */
  onOpenAutomations?: () => void;
}) {
  const [overview, setOverview] = useState<AiAgentsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<BrandAiAgentConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [improving, setImproving] = useState<string | null>(null);
  const [sample, setSample] = useState("");
  const [tested, setTested] = useState("");
  const [preview, setPreview] = useState<AiAgentPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [learning, setLearning] = useState(false);
  const [learnPages, setLearnPages] = useState<Array<{ url: string; ok: boolean; reason?: string }> | null>(null);
  const [tab, setTab] = useState<TabId>("persona");
  const [personaSuggestion, setPersonaSuggestion] = useState<AiAgentPersonaSuggestion | null>(null);
  const [suggestingPersona, setSuggestingPersona] = useState(false);
  const [readingFiles, setReadingFiles] = useState(false);
  const [filesResult, setFilesResult] = useState<AiAgentFilesResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await listAiAgents();
      setOverview(data);
      setSelectedId((current) => current ?? data.agents[0]?.agent.brandId ?? null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "No se pudo cargar el asistente.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const selected = overview?.agents.find((item) => item.agent.brandId === selectedId) ?? null;
  useEffect(() => {
    setDraft(selected ? structuredClone(selected.agent) : null);
    setFilesResult(null);
    setPreview(null);
    setTested("");
    setLearnPages(null);
    setPersonaSuggestion(null);
  }, [selected]);
  const dirty = Boolean(draft && selected && JSON.stringify(draft) !== JSON.stringify(selected.agent));
  const pickerOptions = useMemo(() => (overview?.agents ?? []).map((item) => ({
    id: item.agent.brandId,
    name: item.brandName,
    state: stateLabel(item.agent, item.sendsAllowed ?? overview?.sendsAllowed ?? false),
  })), [overview]);

  const update = (change: (agent: BrandAiAgentConfig) => void) => setDraft((current) => {
    if (!current) return current;
    const next = structuredClone(current);
    change(next);
    return next;
  });

  async function choose(brandId: string) {
    if (brandId === selectedId) return;
    if (dirty && !(await confirmAction({ title: "¿Descartar los cambios sin guardar?", message: "Los ajustes de este asistente no se guardaron.", confirmLabel: "Descartar", tone: "danger" }))) return;
    setSelectedId(brandId);
  }

  async function save() {
    if (!draft || !selected || !overview) return;
    if (draft.enabled && !selected.agent.enabled && !(await confirmAction({
      title: `¿Encender las respuestas automáticas de ${selected.brandName}?`,
      message: (selected.sendsAllowed ?? overview.sendsAllowed)
        ? "La IA responderá sola los mensajes directos nuevos con esta personalidad y pasará a una persona lo delicado o lo que no sepa. Cada respuesta queda registrada."
        : "El servidor no permite envíos automáticos: la IA quedará en modo práctica y dejará escrito en cada chat lo que habría respondido, sin enviar nada.",
      confirmLabel: "Encender",
    }))) return;
    setSaving(true);
    try {
      const result = await saveAiAgent(draft);
      setOverview((current) => current && {
        ...current,
        sendsAllowed: result.sendsAllowed,
        agents: current.agents.map((item) => item.agent.brandId === result.agent.brandId ? { ...item, agent: result.agent } : item),
      });
      onToast({ tone: "success", title: "Asistente guardado", detail: `${selected.brandName}: ${stateLabel(result.agent, selected.sendsAllowed ?? result.sendsAllowed).text.toLocaleLowerCase("es")}.` });
    } catch (error) {
      onToast({ tone: "warning", title: "No se pudo guardar", detail: error instanceof Error ? error.message : "Error desconocido." });
    } finally {
      setSaving(false);
    }
  }

  async function improve(key: string, text: string, apply: (value: string) => void) {
    if (!draft || !text.trim()) return;
    setImproving(key);
    try {
      apply(await improveAiAgentText(draft, text));
    } catch (error) {
      onToast({ tone: "warning", title: "No se pudo mejorar el texto", detail: error instanceof Error ? error.message : "Error desconocido." });
    } finally {
      setImproving(null);
    }
  }

  /** «Ajustar con IA»: la IA propone la personalidad según cómo responde el equipo a esta marca. */
  async function suggestPersona() {
    if (!draft) return;
    setSuggestingPersona(true);
    setPersonaSuggestion(null);
    try {
      setPersonaSuggestion(await suggestAiAgentPersona(draft));
      setTab("persona");
    } catch (error) {
      onToast({ tone: "warning", title: "No se pudo ajustar la personalidad", detail: error instanceof Error ? error.message : "Error desconocido." });
    } finally {
      setSuggestingPersona(false);
    }
  }

  /** Pasa la propuesta al formulario; se guarda con «Guardar», como cualquier otro cambio. */
  function applyPersona(suggestion: AiAgentPersonaSuggestion) {
    update((agent) => {
      agent.persona.tone = suggestion.tone;
      agent.persona.formality = suggestion.formality;
      agent.persona.emojis = suggestion.emojis;
      if (suggestion.greeting) agent.persona.greeting = suggestion.greeting;
      if (suggestion.signOff) agent.persona.signOff = suggestion.signOff;
      const words = new Map(agent.persona.neverSay.map((word) => [word.toLocaleLowerCase("es"), word]));
      for (const word of suggestion.neverSay) if (!words.has(word.toLocaleLowerCase("es"))) words.set(word.toLocaleLowerCase("es"), word);
      agent.persona.neverSay = [...words.values()].slice(0, 30);
    });
    setPersonaSuggestion(null);
    onToast({ tone: "success", title: "Personalidad aplicada", detail: "Revísala y pulsa «Guardar» para que la IA la use." });
  }

  /** «Alimentar con archivos»: la IA lee los documentos de la marca y propone; nada se guarda solo. */
  async function readFiles(list: FileList | null) {
    if (!draft || !list?.length) return;
    const files = [...list].slice(0, 6);
    const tooBig = files.find((file) => file.size > AGENT_FILE_MAX_BYTES);
    if (tooBig) {
      onToast({ tone: "warning", title: "Archivo muy pesado", detail: `«${tooBig.name}» pesa más de 5 MB.` });
      return;
    }
    setReadingFiles(true);
    setFilesResult(null);
    setPersonaSuggestion(null);
    try {
      const result = await learnAiAgentFiles(draft, files);
      setFilesResult(result);
      onToast({ tone: "success", title: "Archivos leídos", detail: "Revisa la propuesta y aplica lo que te sirva; se guarda con «Guardar».", sound: true });
    } catch (error) {
      onToast({ tone: "warning", title: "No se pudieron leer los archivos", detail: error instanceof Error ? error.message : "Error desconocido." });
    } finally {
      setReadingFiles(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function applyFilesKnowledge() {
    if (!filesResult?.knowledge) return;
    update((agent) => { agent.persona.knowledge = filesResult.knowledge.slice(0, 8000); });
    setFilesResult((current) => (current ? { ...current, knowledge: "" } : current));
    setTab("knowledge");
    onToast({ tone: "success", title: "«Lo que puede contar» actualizado", detail: "Revísalo y pulsa «Guardar» para que la IA lo use." });
  }

  async function learnWebsite() {
    if (!draft) return;
    const urls = (draft.persona.website ?? "").split(/[\s,]+/).map((item) => item.trim()).filter(Boolean)
      .map((item) => (/^https?:\/\//i.test(item) ? item.replace(/^http:/i, "https:") : `https://${item}`))
      .slice(0, 5);
    if (!urls.length) return;
    setLearning(true);
    setLearnPages(null);
    try {
      const result = await learnAiAgentWebsite(draft.brandId, urls);
      setLearnPages(result.pages);
      const replace = !draft.persona.knowledge.trim() || await confirmAction({
        title: "¿Reemplazar «Lo que puede contar»?",
        message: "La IA leyó el sitio y armó un texto nuevo. Reemplazar cambia lo que había escrito; Cancelar lo agrega al final.",
        confirmLabel: "Reemplazar",
      });
      update((agent) => {
        agent.persona.knowledge = (replace ? result.knowledge : `${agent.persona.knowledge.trim()}\n\n${result.knowledge}`).slice(0, 8000);
      });
      onToast({ tone: "success", title: "Sitio leído", detail: "Revisa el texto en «Lo que puede contar» y guarda para que la IA lo use." });
    } catch (error) {
      onToast({ tone: "warning", title: "No se pudo leer el sitio", detail: error instanceof Error ? error.message : "Error desconocido." });
    } finally {
      setLearning(false);
    }
  }

  async function runPreview() {
    if (!draft || !sample.trim()) return;
    setPreviewing(true);
    setPreview(null);
    setTested(sample.trim());
    try {
      setPreview(await previewAiAgent(draft, sample.trim()));
    } catch (error) {
      onToast({ tone: "warning", title: "No se pudo probar", detail: error instanceof Error ? error.message : "Error desconocido." });
    } finally {
      setPreviewing(false);
    }
  }

  const aiEnabled = Boolean(overview?.aiReady && selected?.aiAllowed);
  const improveButton = (key: string, text: string, apply: (value: string) => void) => (
    <button type="button" className="ai-agent-improve" onClick={() => void improve(key, text, apply)} disabled={!text.trim() || improving !== null || !aiEnabled} title="Reescribir con la personalidad de la marca">
      {improving === key ? <BusyOrb /> : <MagicWand size={14} weight="bold" aria-hidden="true" />} Mejorar con IA
    </button>
  );
  const sendsAllowed = selected?.sendsAllowed ?? overview?.sendsAllowed ?? false;
  const draftState = draft ? stateLabel(draft, sendsAllowed) : null;
  const timing = draft?.timing ?? TIMING_DEFAULTS;
  const request = draft?.dataRequest ?? DATA_REQUEST_DEFAULTS;
  const noChannels = Boolean(draft?.enabled && !draft.channels.length);
  const hours = draft?.hours ?? defaultBusinessHours();
  const badHours = hours.enabled && hours.days.some((range) => !validRange(range));
  const setHours = (change: (value: ReturnType<typeof defaultBusinessHours>) => void) => update((agent) => {
    const current = agent.hours ?? defaultBusinessHours();
    const next = { ...current, days: current.days.map((range) => (range ? { ...range } : null)) };
    change(next);
    agent.hours = next;
  });

  const setTiming = (change: (value: typeof TIMING_DEFAULTS) => void) => update((agent) => {
    const next = { ...(agent.timing ?? TIMING_DEFAULTS) };
    change(next);
    if (next.generalMaxMinutes < next.generalMinMinutes) next.generalMaxMinutes = next.generalMinMinutes;
    agent.timing = next;
  });
  const setRequest = (change: (value: typeof DATA_REQUEST_DEFAULTS) => void) => update((agent) => {
    const next = { ...(agent.dataRequest ?? DATA_REQUEST_DEFAULTS), fields: [...(agent.dataRequest ?? DATA_REQUEST_DEFAULTS).fields] };
    change(next);
    agent.dataRequest = next;
  });

  // Un solo aviso arriba, el más importante.
  const notice = !overview ? null
    : !overview.aiReady ? "La IA no está configurada en el servidor: puedes ajustar todo, pero no probarla ni encenderla."
      : selected && !selected.aiAllowed ? "Esta marca no está autorizada para usar IA en el servidor: puedes ajustarla, pero no encenderla ni probarla."
        : noChannels ? "Elige al menos una red: si no, no responde nada."
          : null;
  const activeAutomations = (selected?.agent.automations ?? []).filter((item) => item.active).length;

  return (
    <section className="app-view ai-agent-view cdm aia" aria-labelledby="ai-agent-title">
      <header className="view-header cdm-header">
        <div className="view-header__copy">
          <h1 id="ai-agent-title" className="view-header__title">Asistente IA</h1>
        </div>
        <div className="view-header__actions">
          <button className="icon-button" type="button" onClick={() => void load()} disabled={loading} aria-label="Actualizar" title="Actualizar">
            {loading ? <BusyOrb /> : <ArrowClockwise size={18} aria-hidden="true" />}
          </button>
        </div>
      </header>

      {loadError ? <p className="cdm-notice cdm-notice--warn" role="alert"><WarningCircle size={16} weight="fill" aria-hidden="true" />{loadError}</p> : null}
      {!overview && loading ? <p className="comment-dm__status"><BusyOrb /> Cargando marcas…</p> : null}
      {overview && !overview.agents.length ? <p className="cdm-empty">No hay marcas con Instagram, Facebook o WhatsApp.</p> : null}

      {overview && draft && selected && draftState ? (
        <>
          {/* Franja de estado: marca, redes, estado e interruptor en una línea. */}
          <section className={`panel aia-strip aia-strip--${draftState.tone}`} aria-label="Estado del asistente">
            <AgentBrandPicker options={pickerOptions} value={selectedId} onChange={(id) => void choose(id)} />
            <div className="cdm-segmented cdm-segmented--small aia-strip__channels" role="group" aria-label="Redes en que responde">
              {(selected.channels?.length ? selected.channels : (["instagram", "facebook"] as const)).map((channel) => {
                const on = draft.channels.includes(channel);
                return (
                  <button
                    key={channel}
                    type="button"
                    aria-pressed={on}
                    className={on ? "is-active" : ""}
                    title={channel === "whatsapp" ? "Solo los chats de WiWO Talk" : undefined}
                    onClick={() => update((agent) => { agent.channels = on ? agent.channels.filter((item) => item !== channel) : [...new Set([...agent.channels, channel])]; })}
                  >
                    {channel === "instagram" ? <InstagramLogo size={14} weight="fill" aria-hidden="true" /> : channel === "facebook" ? <FacebookLogo size={14} weight="fill" aria-hidden="true" /> : <WhatsappLogo size={14} weight="fill" aria-hidden="true" />}
                    {channel === "instagram" ? "Instagram" : channel === "facebook" ? "Facebook" : "WhatsApp"}
                  </button>
                );
              })}
            </div>
            <div className="aia-strip__switch">
              <span className="aia-strip__label">Responder solo</span>
              <PillToggle
                checked={draft.enabled}
                label={`La IA responde sola los mensajes directos de ${selected.brandName}`}
                disabled={saving || (!selected.agent.enabled && !aiEnabled)}
                onChange={(value) => update((agent) => { agent.enabled = value; })}
              />
            </div>
            <p className="aia-strip__hint">
              {draft.enabled
                ? sendsAllowed
                  ? "Responde los mensajes directos nuevos y pasa a una persona lo delicado o lo que no sabe."
                  : "Modo práctica: no envía nada; en cada chat queda escrito lo que habría respondido."
                : "Apagado. Al encenderlo, solo responde mensajes nuevos."}
              {" "}<span className="aia-strip__count">{overview.agents.filter((item) => item.agent.enabled).length} de {overview.agents.length} marcas encendidas.</span>
            </p>
          </section>

          {notice ? <p className="cdm-notice cdm-notice--warn" role="status"><WarningCircle size={16} weight="fill" aria-hidden="true" />{notice}</p> : null}

          <div className="aia-layout">
            <div className="aia-main">
              <div className="cdm-segmented aia-tabs" role="tablist" aria-label="Ajustes del asistente">
                {([["persona", "Personalidad", Smiley], ["knowledge", "Conocimiento", BookOpenText], ["rules", "Reglas", UserSwitch]] as const).map(([id, label, Icon]) => (
                  <button key={id} type="button" role="tab" id={`aia-tab-${id}`} aria-controls="aia-tabpanel" aria-selected={tab === id} className={tab === id ? "is-active" : ""} onClick={() => setTab(id)}>
                    <Icon size={15} weight={tab === id ? "fill" : "regular"} aria-hidden="true" />{label}
                  </button>
                ))}
              </div>

              <div className="panel aia-panel" role="tabpanel" id="aia-tabpanel" aria-labelledby={`aia-tab-${tab}`}>
                {tab === "persona" ? (
                  <section className="aia-block">
                    <header className="aia-block__head">
                      <h2>Cómo habla</h2>
                      <button type="button" className="button button--secondary button--small" onClick={() => void suggestPersona()} disabled={suggestingPersona || !aiEnabled} title={aiEnabled ? "La IA lee cómo responde el equipo, las publicaciones y lo que puede contar, y propone la personalidad. Revisas y guardas." : "La IA no está disponible para esta marca"}>
                        {suggestingPersona ? <BusyOrb /> : <MagicWand size={14} weight="bold" aria-hidden="true" />} {suggestingPersona ? "Analizando…" : "Ajustar con IA"}
                      </button>
                    </header>
                    {personaSuggestion ? (
                      <PersonaProposal suggestion={personaSuggestion} current={draft.persona} onApply={() => applyPersona(personaSuggestion)} onDiscard={() => setPersonaSuggestion(null)} />
                    ) : null}
                    {filesResult?.persona.tone ? (
                      <PersonaProposal
                        suggestion={filesResult.persona}
                        current={draft.persona}
                        onApply={() => { applyPersona(filesResult.persona); setFilesResult((current) => (current ? { ...current, persona: { ...current.persona, tone: "" } } : current)); }}
                        onDiscard={() => setFilesResult((current) => (current ? { ...current, persona: { ...current.persona, tone: "" } } : current))}
                      />
                    ) : null}
                    <div className="aia-grid">
                      <label className="cdm-field"><span>Se presenta como <small>(opcional)</small></span><input value={draft.persona.name} maxLength={60} placeholder={`Sofi de ${selected.brandName}`} onChange={(event) => update((agent) => { agent.persona.name = event.target.value; })} /></label>
                      <div className="cdm-field">
                        <span>Trato</span>
                        <div className="cdm-segmented" role="radiogroup" aria-label="Trato">
                          {([["tu", "Tú"], ["usted", "Usted"]] as const).map(([value, label]) => (
                            <button key={value} type="button" role="radio" aria-checked={draft.persona.formality === value} className={draft.persona.formality === value ? "is-active" : ""} onClick={() => update((agent) => { agent.persona.formality = value; })}>{label}</button>
                          ))}
                        </div>
                      </div>
                    </div>
                    <label className="cdm-field"><span>Tono</span><textarea rows={2} maxLength={300} value={draft.persona.tone} placeholder="Cercano, juvenil y con humor; o formal, claro y empático" onChange={(event) => update((agent) => { agent.persona.tone = event.target.value; })} /></label>
                    <div className="aia-grid">
                      <label className="cdm-field"><span>Saludo de la primera respuesta</span><input value={draft.persona.greeting} maxLength={300} placeholder={`¡Hola! Te saluda Sofi de ${selected.brandName}`} onChange={(event) => update((agent) => { agent.persona.greeting = event.target.value; })} />{improveButton("greeting", draft.persona.greeting, (value) => update((agent) => { agent.persona.greeting = value; }))}</label>
                      <label className="cdm-field"><span>Despedida o firma</span><input value={draft.persona.signOff} maxLength={200} placeholder={`Equipo ${selected.brandName}`} onChange={(event) => update((agent) => { agent.persona.signOff = event.target.value; })} /></label>
                    </div>
                    <div className="aia-grid">
                      <label className="cdm-field"><span>Nunca dice <small>(separado por comas)</small></span><input value={draft.persona.neverSay.join(", ")} placeholder="gratis, garantizado, competencia" onChange={(event) => update((agent) => { agent.persona.neverSay = list(event.target.value); })} /></label>
                      <div className="aia-switch-row">
                        <span><strong>Emojis</strong><small>Uno por mensaje, como mucho.</small></span>
                        <PillToggle size="sm" checked={draft.persona.emojis} label="Puede usar emojis" onChange={(value) => update((agent) => { agent.persona.emojis = value; })} />
                      </div>
                    </div>
                  </section>
                ) : null}

                {tab === "knowledge" ? (
                  <>
                    <section className="aia-block">
                      <header className="aia-block__head">
                        <h2>Lo que puede contar</h2>
                        <div className="aia-block__actions">
                          <input
                            ref={fileInputRef}
                            type="file"
                            multiple
                            hidden
                            accept=".docx,.xlsx,.csv,.txt,.md,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,text/plain"
                            onChange={(event) => void readFiles(event.target.files)}
                          />
                          <button type="button" className="button button--secondary button--small" onClick={() => fileInputRef.current?.click()} disabled={readingFiles || !aiEnabled} title={aiEnabled ? "Word, Excel, CSV o texto, hasta 6 de 5 MB. Las hojas con datos de clientes (RUT, correo, teléfono, pedido) se saltan." : "La IA no está disponible para esta marca"}>
                            {readingFiles ? <BusyOrb /> : <FileArrowUp size={14} weight="bold" aria-hidden="true" />} {readingFiles ? "Leyendo…" : "Subir archivos"}
                          </button>
                          <button type="button" className="button button--secondary button--small" onClick={() => void learnWebsite()} disabled={learning || !(draft.persona.website ?? "").trim() || !aiEnabled} title={(draft.persona.website ?? "").trim() ? "La IA lee las páginas públicas del sitio y resume lo útil" : "Escribe primero el sitio web de la marca"}>
                            {learning ? <BusyOrb /> : <Globe size={14} aria-hidden="true" />} {learning ? "Leyendo…" : "Leer el sitio con IA"}
                          </button>
                        </div>
                      </header>
                      {filesResult ? (
                        <div className="aia-files__result">
                          <ul className="aia-files__list">
                            {filesResult.files.map((file) => (
                              <li key={file.name} className={file.ok ? "is-ok" : "is-failed"}>
                                {file.ok ? <Check size={13} weight="bold" aria-hidden="true" /> : <WarningCircle size={13} weight="fill" aria-hidden="true" />}
                                <span>{file.name}</span>
                                <small>
                                  {file.ok ? `${file.chars.toLocaleString("es-CL")} caracteres` : file.reason}
                                  {file.skipped.length ? ` · sin leer por datos de clientes: ${file.skipped.join(", ")}` : ""}
                                </small>
                              </li>
                            ))}
                          </ul>
                          {filesResult.knowledge ? (
                            <section className="aia-proposal" aria-label="Lo que puede contar, propuesto desde los archivos">
                              <header>
                                <strong>Texto propuesto desde los archivos</strong>
                                <small>{filesResult.knowledge.length.toLocaleString("es-CL")} caracteres. Reemplaza el texto de abajo.</small>
                              </header>
                              <details className="aia-files__preview">
                                <summary>Ver el texto</summary>
                                <pre>{filesResult.knowledge}</pre>
                              </details>
                              <div className="aia-proposal__actions">
                                <button type="button" className="button button--primary" onClick={applyFilesKnowledge}>Usar este texto</button>
                                <button type="button" className="button button--secondary" onClick={() => setFilesResult((current) => (current ? { ...current, knowledge: "" } : current))}>Descartar</button>
                              </div>
                            </section>
                          ) : null}
                          {filesResult.persona.tone ? <p className="cdm-hint">Los archivos también proponen una personalidad: revísala en la pestaña Personalidad.</p> : null}
                        </div>
                      ) : null}
                      <label className="cdm-field">
                        <span>Sitio web <small>(varias páginas separadas por comas)</small></span>
                        <input type="url" inputMode="url" value={draft.persona.website ?? ""} maxLength={500} placeholder="https://www.marca.cl" onChange={(event) => update((agent) => { agent.persona.website = event.target.value; })} />
                      </label>
                      <SiteKnowledgeNote site={draft.siteKnowledge} hasWebsite={Boolean((draft.persona.website ?? "").trim())} />
                      {learnPages ? (
                        <p className="cdm-hint">
                          Leyó {learnPages.filter((page) => page.ok).length} de {learnPages.length} páginas.
                          {learnPages.some((page) => !page.ok) ? ` Sin leer: ${learnPages.filter((page) => !page.ok).map((page) => `${page.url.replace(/^https:\/\//, "")} (${page.reason ?? "error"})`).join(", ")}.` : ""}
                        </p>
                      ) : null}
                      <label className="cdm-field">
                        <span>Datos que la IA puede usar <small>(además de las respuestas aprobadas de la marca)</small></span>
                        <textarea rows={9} maxLength={8000} value={draft.persona.knowledge} placeholder="Horarios, despachos, tallas, canales de contacto… Solo datos vigentes: la IA no inventa nada fuera de esto." onChange={(event) => update((agent) => { agent.persona.knowledge = event.target.value; })} />
                      </label>
                    </section>

                    <section className="aia-block">
                      <header className="aia-block__head">
                        <h2>Mensajes por defecto</h2>
                        <button type="button" className="button button--secondary button--small" disabled={draft.defaultMessages.length >= 30} onClick={() => update((agent) => { agent.defaultMessages.push({ id: crypto.randomUUID(), label: "", text: "" }); })}>
                          <Plus size={14} aria-hidden="true" /> Agregar
                        </button>
                      </header>
                      {!draft.defaultMessages.length ? <p className="cdm-hint">Respuestas que la marca quiere usar tal cual, como «Seguimiento de pedido». La IA las usa cuando calzan.</p> : null}
                      {draft.defaultMessages.map((item, index) => (
                        <div className="aia-default" key={item.id}>
                          <label className="cdm-field"><span>Para qué sirve</span><input value={item.label} maxLength={80} placeholder="Seguimiento de pedido" onChange={(event) => update((agent) => { agent.defaultMessages[index]!.label = event.target.value; })} /></label>
                          <label className="cdm-field"><span>Mensaje</span><textarea rows={2} maxLength={1000} value={item.text} onChange={(event) => update((agent) => { agent.defaultMessages[index]!.text = event.target.value; })} /></label>
                          <div className="aia-default__actions">
                            {improveButton(`default-${item.id}`, item.text, (value) => update((agent) => { agent.defaultMessages[index]!.text = value; }))}
                            <button type="button" className="button cdm-post__remove" onClick={() => update((agent) => { agent.defaultMessages.splice(index, 1); })}><Trash size={16} aria-hidden="true" /> Quitar</button>
                          </div>
                        </div>
                      ))}
                    </section>
                  </>
                ) : null}

                {tab === "rules" ? (
                  <>
                    <section className="aia-block">
                      <header className="aia-block__head">
                        <h2>Cuándo responde</h2>
                      </header>
                      <p className="cdm-hint">Lo urgente (reclamos, pedidos que no llegan, quien pide una persona) se atiende al instante. Lo demás espera un rato al azar para dar espacio al equipo.</p>
                      <div className="aia-grid aia-grid--three">
                        <label className="cdm-field"><span>Esperar desde <small>(min)</small></span><input type="number" min={0} max={120} value={timing.generalMinMinutes} onChange={(event) => setTiming((value) => { value.generalMinMinutes = minutes(event.target.value, 120); })} /></label>
                        <label className="cdm-field"><span>hasta <small>(min)</small></span><input type="number" min={0} max={120} value={timing.generalMaxMinutes} onChange={(event) => setTiming((value) => { value.generalMaxMinutes = minutes(event.target.value, 120); })} /></label>
                        <label className="cdm-field"><span>Caso tomado sin respuesta <small>(min; 0 = nunca)</small></span><input type="number" min={0} max={1440} value={timing.assignedFallbackMinutes} onChange={(event) => setTiming((value) => { value.assignedFallbackMinutes = minutes(event.target.value, 1440); })} /></label>
                      </div>
                    </section>

                    <section className="aia-block">
                      <header className="aia-block__head">
                        <h2>Horario de atención</h2>
                        <PillToggle size="sm" checked={hours.enabled} label="Usar horario de atención" onChange={(value) => setHours((current) => { current.enabled = value; })} />
                      </header>
                      <p className="cdm-hint">{hours.enabled ? "En hora de Chile, sin feriados. Lo que llega fuera de horario se marca «Fuera de horario»." : "Sin horario: se atiende a toda hora."}</p>
                      {hours.enabled ? (
                        <>
                          <ul className="aia-hours" aria-label="Días y horas de atención">
                            {WEEKDAYS.map((day, index) => {
                              const range = hours.days[index] ?? null;
                              return (
                                <li key={day} className={`aia-hours__day${range ? "" : " is-closed"}${range && !validRange(range) ? " is-invalid" : ""}`}>
                                  <span className="aia-hours__name">{day}</span>
                                  <PillToggle size="sm" checked={Boolean(range)} label={`Se atiende el ${day.toLocaleLowerCase("es-CL")}`} onChange={(value) => setHours((current) => { current.days[index] = value ? { open: "09:00", close: "18:00" } : null; })} />
                                  {range ? (
                                    <span className="aia-hours__times">
                                      <input type="time" aria-label={`${day}: abre`} value={range.open} onChange={(event) => setHours((current) => { current.days[index] = { ...range, open: event.target.value || "00:00" }; })} />
                                      <span aria-hidden="true">a</span>
                                      <input type="time" aria-label={`${day}: cierra`} value={range.close === "24:00" ? "23:59" : range.close} onChange={(event) => setHours((current) => { current.days[index] = { ...range, close: event.target.value || "23:59" }; })} />
                                    </span>
                                  ) : <span className="aia-hours__closed">Cerrado</span>}
                                </li>
                              );
                            })}
                          </ul>
                          {badHours ? <p className="cdm-notice cdm-notice--warn" role="status"><WarningCircle size={16} weight="fill" aria-hidden="true" />La hora de cierre debe ser después de la de apertura.</p> : null}
                          <div className="cdm-field">
                            <span>Fuera de horario</span>
                            <div className="cdm-segmented" role="radiogroup" aria-label="Fuera de horario, el asistente">
                              {([[false, "Solo envía un aviso"], [true, "Responde como siempre"]] as const).map(([value, label]) => (
                                <button key={label} type="button" role="radio" aria-checked={hours.aiAnswersAfterHours === value} className={hours.aiAnswersAfterHours === value ? "is-active" : ""} onClick={() => setHours((current) => { current.aiAnswersAfterHours = value; })}>{label}</button>
                              ))}
                            </div>
                          </div>
                          {!hours.aiAnswersAfterHours ? (
                            <label className="cdm-field">
                              <span>Aviso fuera de horario <small>(una vez por conversación cada vez que se cierra)</small></span>
                              <textarea rows={3} maxLength={500} value={hours.afterHoursMessage} placeholder={defaultAfterHoursText(hours, draft.persona.formality)} onChange={(event) => setHours((current) => { current.afterHoursMessage = event.target.value; })} />
                              {improveButton("afterHours", hours.afterHoursMessage || defaultAfterHoursText(hours, draft.persona.formality), (value) => setHours((current) => { current.afterHoursMessage = value; }))}
                            </label>
                          ) : null}
                        </>
                      ) : null}
                    </section>

                    <section className="aia-block">
                      <header className="aia-block__head">
                        <h2>Pasar a una persona</h2>
                      </header>
                      <p className="cdm-hint">Cuando el cliente pide una persona, el caso es delicado, la IA no sabe la respuesta o ya respondió varias veces. El caso queda «Escalado» con el motivo.</p>
                      <div className="aia-grid">
                        <label className="cdm-field"><span>Frases extra que piden una persona <small>(por comas)</small></span><input value={draft.handoff.keywords.join(", ")} placeholder="hablar con ventas, supervisor" onChange={(event) => update((agent) => { agent.handoff.keywords = list(event.target.value); })} /></label>
                        <label className="cdm-field"><span>Respuestas de la IA por conversación <small>(24 h)</small></span><input type="number" min={1} max={20} value={draft.handoff.maxAiReplies} onChange={(event) => update((agent) => { agent.handoff.maxAiReplies = Math.min(20, Math.max(1, Number(event.target.value) || 1)); })} /></label>
                      </div>
                      <label className="cdm-field">
                        <span>Mensaje al pasar la conversación <small>(vacío = no avisa)</small></span>
                        <textarea rows={2} maxLength={500} value={draft.handoff.message} onChange={(event) => update((agent) => { agent.handoff.message = event.target.value; })} />
                        {improveButton("handoff", draft.handoff.message, (value) => update((agent) => { agent.handoff.message = value; }))}
                        <small className="cdm-hint">Si promete un plazo («en 2 horas», «mañana»), wiwo.sac avisa cuando vence sin respuesta.</small>
                      </label>
                      <div className="aia-switch-row">
                        <span><strong>Pedir datos en los casos delicados</strong><small>Un texto fijo al pasar el caso: el producto no llegó, reembolsos, reclamos…</small></span>
                        <PillToggle size="sm" checked={request.enabled} label="Pedir datos en los casos delicados" onChange={(value) => setRequest((current) => { current.enabled = value; })} />
                      </div>
                      {request.enabled ? (
                        <>
                          <div className="cdm-segmented cdm-segmented--small aia-chips" role="group" aria-label="Datos que pide">
                            {DATA_FIELDS.map((field) => {
                              const on = request.fields.includes(field.key);
                              return (
                                <button
                                  key={field.key}
                                  type="button"
                                  aria-pressed={on}
                                  className={on ? "is-active" : ""}
                                  onClick={() => setRequest((value) => { value.fields = on ? value.fields.filter((key) => key !== field.key) : DATA_FIELDS.map((item) => item.key).filter((key) => key === field.key || value.fields.includes(key)); })}
                                >
                                  {on ? <Check size={12} weight="bold" aria-hidden="true" /> : null}{field.label}
                                </button>
                              );
                            })}
                          </div>
                          <label className="cdm-field">
                            <span>Mensaje propio <small>(vacío = se arma con los datos elegidos)</small></span>
                            <textarea rows={2} maxLength={500} value={request.message} onChange={(event) => setRequest((value) => { value.message = event.target.value; })} />
                            {improveButton("data-request", request.message, (value) => setRequest((current) => { current.message = value; }))}
                          </label>
                        </>
                      ) : null}
                    </section>
                  </>
                ) : null}
              </div>

              <nav className="aia-links" aria-label="Relacionado">
                {onOpenAutomations ? (
                  <button type="button" className="text-button" onClick={onOpenAutomations}>
                    <Lightning size={15} aria-hidden="true" />
                    {activeAutomations ? `${activeAutomations} ${activeAutomations === 1 ? "automatización activa" : "automatizaciones activas"}` : "Automatizaciones por palabras clave"}
                    <CaretRight size={13} aria-hidden="true" />
                  </button>
                ) : null}
                {onOpenCommentDm ? (
                  <button type="button" className="text-button" onClick={onOpenCommentDm}>
                    <PaperPlaneTilt size={15} aria-hidden="true" /> Respuesta privada a comentarios <CaretRight size={13} aria-hidden="true" />
                  </button>
                ) : null}
              </nav>
            </div>

            {/* Probar: una conversación de ejemplo con los ajustes sin guardar; no envía nada. */}
            <aside className="panel aia-chat" aria-label="Probar">
              <header className="aia-chat__head">
                <span className="aia-chat__avatar"><ProfileAvatar url={`/api/media/brand-picture/${selected.agent.brandId}`} initials={initialsOf(selected.brandName)} /></span>
                <span>
                  <strong>Probar</strong>
                  <small>Con los ajustes de esta pantalla · no envía nada</small>
                </span>
              </header>
              <div className="aia-chat__screen" aria-live="polite">
                {tested ? <div className="aia-chat__bubble aia-chat__bubble--in">{tested}</div> : (
                  <p className="aia-chat__empty"><HandWaving size={22} aria-hidden="true" />Escribe como si fueras un cliente de {selected.brandName}.</p>
                )}
                {previewing ? <p className="aia-chat__status"><BusyOrb /> Escribiendo…</p> : null}
                {preview?.action === "reply" ? <div className="aia-chat__bubble aia-chat__bubble--out">{preview.text}</div> : null}
                {preview && preview.action !== "reply" ? (
                  <>
                    <span className="aia-chat__divider">Pasa a una persona · {preview.reason}</span>
                    {preview.text ? <div className="aia-chat__bubble aia-chat__bubble--out">{preview.text}</div> : null}
                  </>
                ) : null}
              </div>
              <div className="aia-chat__composer">
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={sample}
                  aria-label="Mensaje de ejemplo"
                  placeholder="Hola, ¿tienen la talla 42?"
                  onChange={(event) => setSample(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void runPreview(); } }}
                />
                <button type="button" className="icon-button aia-chat__send" onClick={() => void runPreview()} disabled={!sample.trim() || previewing || !aiEnabled} aria-label="Probar" title={aiEnabled ? "Probar (Enter)" : "La IA no está disponible para esta marca"}>
                  {previewing ? <BusyOrb /> : <PaperPlaneRight size={18} weight="fill" aria-hidden="true" />}
                </button>
              </div>
            </aside>
          </div>
        </>
      ) : null}

      {draft && selected ? (
        <footer className={`cdm-savebar${dirty ? " is-dirty" : ""}`}>
          <button type="button" className="button button--primary" disabled={!dirty || saving || badHours} onClick={() => void save()}>{saving ? <BusyOrb /> : null}{saving ? "Guardando…" : "Guardar"}</button>
          <button type="button" className="button button--secondary" disabled={!dirty || saving} onClick={() => setDraft(structuredClone(selected.agent))}>Descartar</button>
          <small>{dirty ? "Cambios sin guardar" : selected.agent.updatedBy ? `Último cambio por ${selected.agent.updatedBy}` : "Sin cambios"}</small>
        </footer>
      ) : null}
    </section>
  );
}
