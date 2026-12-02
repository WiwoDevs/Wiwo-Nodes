/**
 * Asistente IA por marca (pedido del usuario, noviembre 2026): supervisores y admins ajustan su
 * personalidad y sus mensajes por defecto (con ayuda de la IA), lo prueban con un mensaje de
 * ejemplo y deciden si responde solo los mensajes directos. Responde hasta que el caso necesita a
 * una persona y entonces se lo pasa al equipo. Ver server/ai-agent.ts.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowClockwise, ChatCircleDots, Globe, MagicWand, MagnifyingGlass, Plus, Robot, Trash, WarningCircle, X } from "@phosphor-icons/react";
import {
  improveAiAgentText,
  learnAiAgentWebsite,
  listAiAgents,
  previewAiAgent,
  saveAiAgent,
  type AgentDataField,
  type AiAgentPreview,
  type AiAgentsOverview,
  type BrandAiAgentConfig,
} from "../lib/api";
import { confirmAction } from "../lib/confirm";
import { BusyOrb } from "./ThinkingOrb";
import { ProfileAvatar } from "./ProfileAvatar";

type Toast = { tone: "success" | "warning"; title: string; detail: string; sound?: boolean };

const initialsOf = (name: string) => name.split(/[\s_.-]+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join("") || "?";
const list = (value: string) => value.split(",").map((item) => item.trim()).filter(Boolean);

function stateLabel(agent: BrandAiAgentConfig, sendsAllowed: boolean): { text: string; tone: "on" | "practice" | "off" } {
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
  { key: "pedido", label: "Número de pedido" },
];
const minutes = (value: string, max: number) => Math.min(max, Math.max(0, Math.round(Number(value) || 0)));

export function AiAgentView({ onToast, isAdmin = false }: { onToast: (toast: Toast) => void; isAdmin?: boolean }) {
  const [overview, setOverview] = useState<AiAgentsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<BrandAiAgentConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [improving, setImproving] = useState<string | null>(null);
  const [sample, setSample] = useState("");
  const [preview, setPreview] = useState<AiAgentPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [learning, setLearning] = useState(false);
  const [learnPages, setLearnPages] = useState<Array<{ url: string; ok: boolean; reason?: string }> | null>(null);
  const [query, setQuery] = useState("");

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
    setPreview(null);
  }, [selected]);
  const dirty = Boolean(draft && selected && JSON.stringify(draft) !== JSON.stringify(selected.agent));
  const visibleAgents = useMemo(() => {
    const term = query.trim().toLocaleLowerCase("es-CL");
    const agents = overview?.agents ?? [];
    return term ? agents.filter((item) => item.brandName.toLocaleLowerCase("es-CL").includes(term)) : agents;
  }, [overview, query]);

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
      message: overview.sendsAllowed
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
      onToast({ tone: "success", title: "Asistente guardado", detail: `${selected.brandName}: ${stateLabel(result.agent, result.sendsAllowed).text.toLocaleLowerCase("es")}.` });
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
    try {
      setPreview(await previewAiAgent(draft, sample.trim()));
    } catch (error) {
      onToast({ tone: "warning", title: "No se pudo probar", detail: error instanceof Error ? error.message : "Error desconocido." });
    } finally {
      setPreviewing(false);
    }
  }

  const improveButton = (key: string, text: string, apply: (value: string) => void) => (
    <button type="button" className="ai-agent-improve" onClick={() => void improve(key, text, apply)} disabled={!text.trim() || improving !== null || !overview?.aiReady || !selected?.aiAllowed} title="Reescribir con la personalidad de la marca">
      {improving === key ? <BusyOrb /> : <MagicWand size={14} weight="bold" aria-hidden="true" />} Mejorar con IA
    </button>
  );

  return (
    <section className="app-view ai-agent-view" aria-labelledby="ai-agent-title">
      <header className="view-header">
        <div className="view-header__copy">
          <h1 id="ai-agent-title" className="view-header__title">Asistente IA</h1>
          <p className="view-header__description">
            La personalidad de cada marca y si la IA responde sola sus mensajes directos. Responde hasta que el caso necesita a una persona y entonces se lo pasa al equipo.
          </p>
        </div>
        <div className="view-header__actions">
          <button className="button button--secondary" type="button" onClick={() => void load()} disabled={loading}>
            {loading ? <BusyOrb /> : <ArrowClockwise size={16} aria-hidden="true" />} Actualizar
          </button>
        </div>
      </header>

      {loadError ? <p className="users-roles-notice" role="alert"><WarningCircle size={16} weight="fill" aria-hidden="true" />{loadError}</p> : null}
      {overview && !overview.aiReady ? (
        <p className="users-roles-notice" role="status"><WarningCircle size={16} weight="fill" aria-hidden="true" />La IA no está configurada en el servidor: puedes ajustar la personalidad, pero no probarla ni encenderla.</p>
      ) : null}
      {overview?.aiReady && !overview.sendsAllowed ? (
        <p className="ai-agent-practice" role="status">
          <Robot size={16} weight="duotone" aria-hidden="true" />
          <span><strong>Modo práctica.</strong> El servidor no permite envíos automáticos, así que un asistente encendido no envía nada: deja escrito en cada chat lo que habría respondido. Para que responda de verdad, quien administra el servidor debe habilitar los envíos automáticos.</span>
        </p>
      ) : null}

      <div className="ai-agent-layout">
        <aside className="panel ai-agent-brands" aria-label="Marcas">
          <header className="ai-agent-brands__header">
            <h2 className="panel__title">Marcas</h2>
            <small>{overview ? `${overview.agents.filter((item) => item.agent.enabled).length} encendidas de ${overview.agents.length}` : ""}</small>
          </header>
          {/* El mismo buscador de la Bandeja SAC (lupa, campo y X para limpiar). */}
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
            {visibleAgents.map((item) => {
              const state = stateLabel(item.agent, overview?.sendsAllowed ?? false);
              return (
                <li key={item.agent.brandId}>
                  <button type="button" className={item.agent.brandId === selectedId ? "is-active" : ""} aria-pressed={item.agent.brandId === selectedId} onClick={() => void choose(item.agent.brandId)} title={item.brandName}>
                    <span className="ai-agent-brands__avatar" aria-hidden="true">
                      <ProfileAvatar url={`/api/media/brand-picture/${item.agent.brandId}`} initials={initialsOf(item.brandName)} />
                    </span>
                    <strong>{item.brandName}</strong>
                    <span className={`ai-agent-state ai-agent-state--${state.tone}`}>{state.text}</span>
                  </button>
                </li>
              );
            })}
            {!loading && !visibleAgents.length ? <li className="users-roles-empty">{query ? "Ninguna marca coincide." : "No hay marcas con Instagram o Facebook."}</li> : null}
          </ul>
        </aside>

        {draft && selected ? (
          <div className="ai-agent-editor">
            {!selected.aiAllowed ? (
              <p className="users-roles-notice" role="status"><WarningCircle size={16} weight="fill" aria-hidden="true" />Esta marca no está autorizada para usar IA en el servidor (SAC_FLOW_AI_BRAND_IDS). Se puede ajustar, pero no encender ni probar.</p>
            ) : null}

            <section className="panel ai-agent-section">
              <header><h2 className="panel__title">Responder solo</h2></header>
              <label className="switch-setting">
                <span className="switch-setting__copy">
                  <strong>La IA responde sola los mensajes directos de {selected.brandName}</strong>
                  <small>Solo mensajes nuevos desde que se enciende, de las últimas 24 horas. Nunca WhatsApp; los comentarios, solo por privado en los posts elegidos (más abajo). Si una persona del equipo responde en una conversación, la IA no se mete.</small>
                </span>
                <input type="checkbox" role="switch" checked={draft.enabled} onChange={(event) => update((agent) => { agent.enabled = event.target.checked; })} disabled={saving || (!selected.agent.enabled && (!overview?.aiReady || !selected.aiAllowed))} />
              </label>
              <fieldset className="ai-agent-channels">
                <legend>Redes</legend>
                {(["instagram", "facebook"] as const).map((channel) => (
                  <label key={channel}>
                    <input
                      type="checkbox"
                      checked={draft.channels.includes(channel)}
                      onChange={(event) => update((agent) => { agent.channels = event.target.checked ? [...new Set([...agent.channels, channel])] : agent.channels.filter((item) => item !== channel); })}
                    />
                    {channel === "instagram" ? "Instagram" : "Facebook"}
                  </label>
                ))}
              </fieldset>
            </section>

            <section className="panel ai-agent-section">
              <header>
                <h2 className="panel__title">Cuándo responde</h2>
                <p className="panel__description">Lo urgente (reclamos, pedidos que no llegan, reembolsos, temas delicados o quien pide una persona) se atiende casi al instante. Lo demás (producto, precio, stock, saludos) espera un tiempo al azar entre el mínimo y el máximo, para dar espacio al equipo y sonar natural: si alguien del equipo responde antes, la IA no se mete.</p>
              </header>
              {(() => {
                const timing = draft.timing ?? TIMING_DEFAULTS;
                const setTiming = (change: (value: typeof TIMING_DEFAULTS) => void) => update((agent) => {
                  const next = { ...(agent.timing ?? TIMING_DEFAULTS) };
                  change(next);
                  if (next.generalMaxMinutes < next.generalMinMinutes) next.generalMaxMinutes = next.generalMinMinutes;
                  agent.timing = next;
                });
                return (
                  <div className="ai-agent-grid ai-agent-timing">
                    <label className="form-field"><span>Consultas generales: esperar desde (minutos)</span><input type="number" min={0} max={120} value={timing.generalMinMinutes} onChange={(event) => setTiming((value) => { value.generalMinMinutes = minutes(event.target.value, 120); })} /></label>
                    <label className="form-field"><span>hasta (minutos)</span><input type="number" min={0} max={120} value={timing.generalMaxMinutes} onChange={(event) => setTiming((value) => { value.generalMaxMinutes = minutes(event.target.value, 120); })} /></label>
                    <label className="form-field"><span>Si una persona tomó el caso y no respondió, la IA responde las consultas generales después de (minutos; 0 = nunca)</span><input type="number" min={0} max={1440} value={timing.assignedFallbackMinutes} onChange={(event) => setTiming((value) => { value.assignedFallbackMinutes = minutes(event.target.value, 1440); })} /></label>
                  </div>
                );
              })()}
            </section>

            <section className="panel ai-agent-section">
              <header><h2 className="panel__title">Personalidad</h2><p className="panel__description">Cómo habla la IA por esta marca.</p></header>
              <div className="ai-agent-grid">
                <label className="form-field"><span>Nombre con que se presenta (opcional)</span><input value={draft.persona.name} maxLength={60} placeholder={`Ej.: Sofi de ${selected.brandName}`} onChange={(event) => update((agent) => { agent.persona.name = event.target.value; })} /></label>
                <label className="form-field"><span>Trato</span>
                  <select value={draft.persona.formality} onChange={(event) => update((agent) => { agent.persona.formality = event.target.value as "tu" | "usted"; })}>
                    <option value="tu">Tú (cercano)</option>
                    <option value="usted">Usted (formal)</option>
                  </select>
                </label>
              </div>
              <label className="form-field"><span>Tono</span><textarea rows={2} maxLength={300} value={draft.persona.tone} placeholder="Ej.: cercano, juvenil y con humor; o formal, claro y empático" onChange={(event) => update((agent) => { agent.persona.tone = event.target.value; })} /></label>
              <label className="ai-agent-check"><input type="checkbox" checked={draft.persona.emojis} onChange={(event) => update((agent) => { agent.persona.emojis = event.target.checked; })} /> Puede usar emojis (como mucho uno por mensaje)</label>
              <div className="ai-agent-grid">
                <label className="form-field"><span>Saludo de la primera respuesta</span><input value={draft.persona.greeting} maxLength={300} placeholder="Ej.: ¡Hola! Te saluda Sofi de Converse 👋" onChange={(event) => update((agent) => { agent.persona.greeting = event.target.value; })} />{improveButton("greeting", draft.persona.greeting, (value) => update((agent) => { agent.persona.greeting = value; }))}</label>
                <label className="form-field"><span>Despedida o firma</span><input value={draft.persona.signOff} maxLength={200} placeholder="Ej.: Equipo Colbún" onChange={(event) => update((agent) => { agent.persona.signOff = event.target.value; })} /></label>
              </div>
              <div className="ai-agent-learn">
                <label className="form-field">
                  <span>Sitio web de la marca</span>
                  <input type="url" inputMode="url" value={draft.persona.website ?? ""} maxLength={500} placeholder="https://www.marca.cl (puedes separar varias páginas con comas)" onChange={(event) => update((agent) => { agent.persona.website = event.target.value; })} />
                </label>
                <button type="button" className="button button--secondary" onClick={() => void learnWebsite()} disabled={learning || !(draft.persona.website ?? "").trim() || !overview?.aiReady || !selected.aiAllowed} title="La IA lee las páginas públicas (tiendas, despacho, cambios, preguntas frecuentes…) y resume lo útil abajo para que lo revises">
                  {learning ? <BusyOrb /> : <Globe size={16} aria-hidden="true" />} {learning ? "Leyendo el sitio…" : "Leer el sitio con IA"}
                </button>
              </div>
              {learnPages ? (
                <p className="ai-agent-learn__pages">
                  Leyó {learnPages.filter((page) => page.ok).length} de {learnPages.length} páginas.
                  {learnPages.some((page) => !page.ok) ? ` Sin leer: ${learnPages.filter((page) => !page.ok).map((page) => `${page.url.replace(/^https:\/\//, "")} (${page.reason ?? "error"})`).join(", ")}.` : ""}
                  {" "}Revisa el texto antes de guardar: la IA solo usará lo que quede aquí.
                </p>
              ) : null}
              <label className="form-field"><span>Lo que puede contar (además de las respuestas aprobadas de la marca)</span><textarea rows={8} maxLength={8000} value={draft.persona.knowledge} placeholder="Horarios, despachos, tallas, canales de contacto… Solo datos que estén vigentes: la IA no inventa nada fuera de esto." onChange={(event) => update((agent) => { agent.persona.knowledge = event.target.value; })} /></label>
              <label className="form-field"><span>Nunca dice (separado por comas)</span><input value={draft.persona.neverSay.join(", ")} placeholder="Ej.: gratis, garantizado, competencia" onChange={(event) => update((agent) => { agent.persona.neverSay = list(event.target.value); })} /></label>
            </section>

            <section className="panel ai-agent-section">
              <header><h2 className="panel__title">Pasar a una persona</h2><p className="panel__description">La IA deja la conversación al equipo cuando el cliente pide una persona («persona real», «humano», «ejecutivo»…), cuando es delicado (reclamos, enojo, pagos, temas legales o de salud), cuando no sabe la respuesta o cuando ya respondió varias veces. El caso queda «Escalado» con el motivo.</p></header>
              <label className="form-field"><span>Frases extra que piden una persona (separadas por comas)</span><input value={draft.handoff.keywords.join(", ")} placeholder="Ej.: hablar con ventas, supervisor" onChange={(event) => update((agent) => { agent.handoff.keywords = list(event.target.value); })} /></label>
              <label className="form-field"><span>Mensaje al pasar la conversación (vacío = no avisa)</span><textarea rows={2} maxLength={500} value={draft.handoff.message} onChange={(event) => update((agent) => { agent.handoff.message = event.target.value; })} />{improveButton("handoff", draft.handoff.message, (value) => update((agent) => { agent.handoff.message = value; }))}<small className="ai-agent-hint">Si dice un plazo concreto («te contactaremos en 30 minutos», «en 2 horas», «en 1 día hábil», «mañana»), wiwo.sac lo cuenta y, si vence sin respuesta del equipo, avisa al responsable y a los supervisores en la campana, la Bandeja y por correo. «A la brevedad» no activa el aviso.</small></label>
              <label className="form-field ai-agent-narrow"><span>Respuestas de la IA por conversación (24 h) antes de pasarla al equipo</span><input type="number" min={1} max={20} value={draft.handoff.maxAiReplies} onChange={(event) => update((agent) => { agent.handoff.maxAiReplies = Math.min(20, Math.max(1, Number(event.target.value) || 1)); })} /></label>
              {(() => {
                const request = draft.dataRequest ?? DATA_REQUEST_DEFAULTS;
                const setRequest = (change: (value: typeof DATA_REQUEST_DEFAULTS) => void) => update((agent) => {
                  const next = { ...(agent.dataRequest ?? DATA_REQUEST_DEFAULTS), fields: [...(agent.dataRequest ?? DATA_REQUEST_DEFAULTS).fields] };
                  change(next);
                  agent.dataRequest = next;
                });
                return (
                  <div className="ai-agent-data-request">
                    <label className="ai-agent-check">
                      <input type="checkbox" checked={request.enabled} onChange={(event) => setRequest((value) => { value.enabled = event.target.checked; })} />
                      En los casos delicados (el producto no llegó, reembolsos, reclamos…), pedirle al cliente sus datos al pasarlo al equipo
                    </label>
                    {request.enabled ? (
                      <>
                        <fieldset className="ai-agent-channels">
                          <legend>Datos que pide</legend>
                          {DATA_FIELDS.map((field) => (
                            <label key={field.key}>
                              <input type="checkbox" checked={request.fields.includes(field.key)} onChange={(event) => setRequest((value) => { value.fields = event.target.checked ? DATA_FIELDS.map((item) => item.key).filter((key) => key === field.key || value.fields.includes(key)) : value.fields.filter((key) => key !== field.key); })} />
                              {field.label}
                            </label>
                          ))}
                        </fieldset>
                        <label className="form-field"><span>Mensaje propio (vacío = se arma con los datos elegidos y el trato de la marca)</span><textarea rows={2} maxLength={500} value={request.message} onChange={(event) => setRequest((value) => { value.message = event.target.value; })} />{improveButton("data-request", request.message, (value) => setRequest((current) => { current.message = value; }))}</label>
                        <small className="ai-agent-hint">Es un texto fijo: la IA no lo escribe. El caso igual queda «Escalado» para una persona, que ve en el chat los datos que mande el cliente.</small>
                      </>
                    ) : null}
                  </div>
                );
              })()}
            </section>

            <section className="panel ai-agent-section">
              <header><h2 className="panel__title">Mensajes por defecto</h2><p className="panel__description">Respuestas que la marca quiere usar tal cual (por ejemplo «Fuera de horario» o «Seguimiento de pedido»). La IA las usa cuando calzan.</p></header>
              {draft.defaultMessages.map((item, index) => (
                <div className="ai-agent-default" key={item.id}>
                  <input aria-label="Para qué sirve" value={item.label} maxLength={80} placeholder="Para qué sirve" onChange={(event) => update((agent) => { agent.defaultMessages[index]!.label = event.target.value; })} />
                  <textarea aria-label="Mensaje" rows={2} maxLength={1000} value={item.text} onChange={(event) => update((agent) => { agent.defaultMessages[index]!.text = event.target.value; })} />
                  <div className="ai-agent-default__actions">
                    {improveButton(`default-${item.id}`, item.text, (value) => update((agent) => { agent.defaultMessages[index]!.text = value; }))}
                    <button type="button" className="ai-agent-improve" onClick={() => update((agent) => { agent.defaultMessages.splice(index, 1); })}><Trash size={14} aria-hidden="true" /> Quitar</button>
                  </div>
                </div>
              ))}
              <button type="button" className="button button--secondary" disabled={draft.defaultMessages.length >= 30} onClick={() => update((agent) => { agent.defaultMessages.push({ id: crypto.randomUUID(), label: "", text: "" }); })}>
                <Plus size={16} aria-hidden="true" /> Agregar mensaje
              </button>
            </section>

            <p className="ai-agent-hint ai-agent-hint--moved">
              La respuesta privada a comentarios usa esta misma personalidad y se configura en <strong>Operación SAC → Comentarios a DM</strong>.
            </p>

            <section className="panel ai-agent-section">
              <header><h2 className="panel__title">Probar</h2><p className="panel__description">Escribe un mensaje como si fueras un cliente. Usa los ajustes de esta pantalla, aunque no estén guardados. No envía nada.</p></header>
              <div className="ai-agent-try">
                <textarea rows={2} maxLength={1000} value={sample} placeholder="Ej.: Hola, ¿tienen la talla 42? ¿Hacen envíos a regiones?" onChange={(event) => setSample(event.target.value)} />
                <button type="button" className="button button--secondary" onClick={() => void runPreview()} disabled={!sample.trim() || previewing || !overview?.aiReady || !selected.aiAllowed}>
                  {previewing ? <BusyOrb /> : <ChatCircleDots size={16} aria-hidden="true" />} Probar
                </button>
              </div>
              {preview ? (
                <div className={`ai-agent-preview ai-agent-preview--${preview.action}`} role="status">
                  {preview.action === "reply" ? (
                    <><strong>Respondería:</strong><p>{preview.text}</p></>
                  ) : (
                    <><strong>Pasaría la conversación a una persona.</strong><small>{preview.reason}</small>{preview.text ? <p>Le diría al cliente: {preview.text}</p> : null}</>
                  )}
                </div>
              ) : null}
            </section>

            <footer className="ai-agent-footer">
              <small>{selected.agent.updatedBy ? `Último cambio por ${selected.agent.updatedBy}` : "Sin guardar todavía"}</small>
              <button type="button" className="button button--secondary" disabled={!dirty || saving} onClick={() => setDraft(structuredClone(selected.agent))}>Descartar</button>
              <button type="button" className="button button--primary" disabled={!dirty || saving} onClick={() => void save()}>{saving ? <BusyOrb /> : null}{saving ? "Guardando…" : "Guardar"}</button>
            </footer>
          </div>
        ) : !loading ? <p className="users-roles-empty">Elige una marca.</p> : null}
      </div>
    </section>
  );
}
