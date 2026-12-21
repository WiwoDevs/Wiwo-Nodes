/**
 * Asistente de wiwo.sac, rehecho sobre el orbe de ayuda de WiWO Ops (`OrbeChatIA.tsx`).
 *
 * - El botón es un disco con el degradado de marca y el Thinking Orb de Ops adentro: quieto en reposo,
 *   genera mientras llega la respuesta, y un punto verde avisa que terminó con el panel cerrado.
 *   Ctrl/Cmd+J lo abre y lo cierra.
 * - El panel no es modal: flota sobre el orbe, se agranda desde la esquina de arriba a la izquierda
 *   (arrastrando o con flechas; se recuerda por navegador) y deja seguir usando la página, para poder
 *   hacer lo que explica. En el teléfono es una hoja a pantalla completa.
 * - Las respuestas llegan en streaming (se pueden detener), con Markdown simple, «Copiar», «¿Te sirvió?»
 *   y botones «Ir a…» hacia las secciones que la respuesta nombra y la sesión puede abrir.
 * - La conversación vive en `lib/help-chat.ts`: cerrar el panel o cambiar de sección no la corta.
 *
 * Esa esquina también es la del botón Enviar: en Mensajes directos/Comentarios el orbe sube por encima
 * del compositor (`liftAbove`) y con el detalle del caso abierto (modal) se oculta (`hidden`).
 *
 * SOLO ORIENTA (lo refuerza el prompt en server/help-assistant.ts): no ejecuta acciones ni ve casos.
 * Navegar solo ocurre cuando la persona aprieta un botón «Ir a…».
 */
import {
  ArrowCounterClockwise,
  ArrowDown,
  ArrowRight,
  ArrowsClockwise,
  Check,
  Copy,
  NotePencil,
  PaperPlaneRight,
  PencilSimpleLine,
  Stop,
  ThumbsDown,
  ThumbsUp,
  X,
} from "@phosphor-icons/react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { loadAiAvailability } from "../lib/api";
import { askComposer, askHelp, canUndoComposer, clearHelp, rateHelp, retryHelp, setHelpPanelOpen, stopHelp, undoComposer, useHelpChat, type HelpChatMessage } from "../lib/help-chat";
import { isComposerRequest, useActiveComposer } from "../lib/composer-bridge";
import { parseHelpMarkdown, type HelpInline } from "../lib/help-markdown";
import {
  clampHelpPanelSize,
  HELP_PANEL_STEP,
  loadHelpPanelSize,
  saveHelpPanelSize,
  type HelpPanelSize,
} from "../lib/help-panel-size";
import { OpsOrb, type OpsOrbState } from "./OpsOrb";

const SUGGESTIONS = [
  "¿Qué puedo hacer con mi rol?",
  "¿Cómo respondo un DM o un comentario?",
  "¿Qué pasa si un caso está fuera de plazo?",
  "¿Cómo descarto el spam?",
];

/** Separación entre el orbe y lo que esquiva (compositor) o el borde de la ventana. */
const ORB_GAP = 16;
/** Auto-scroll solo si la persona está cerca del final: si subió a leer, no se la arrastra. */
const STICK_DISTANCE = 180;
const PHONE_QUERY = "(max-width: 640px)";

export interface HelpSectionLink {
  id: string;
  label: string;
}

function Inlines({ items }: { items: HelpInline[] }) {
  return (
    <>
      {items.map((item, index) => {
        if (item.type === "strong") return <strong key={index}>{item.text}</strong>;
        if (item.type === "code") return <code key={index}>{item.text}</code>;
        return <span key={index}>{item.text}</span>;
      })}
    </>
  );
}

function AnswerBody({ content }: { content: string }) {
  const blocks = useMemo(() => parseHelpMarkdown(content), [content]);
  return (
    <>
      {blocks.map((block, index) => {
        if (block.type === "p") return <p key={index}><Inlines items={block.inlines} /></p>;
        if (block.type === "ul") {
          return <ul key={index}>{block.items.map((item, itemIndex) => <li key={itemIndex}><Inlines items={item} /></li>)}</ul>;
        }
        return (
          <ol key={index} start={block.start}>
            {block.items.map((item, itemIndex) => <li key={itemIndex}><Inlines items={item} /></li>)}
          </ol>
        );
      })}
    </>
  );
}

function usePhone(): boolean {
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && window.matchMedia(PHONE_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(PHONE_QUERY);
    const update = () => setPhone(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return phone;
}

export function HelpAssistant({ view, viewTitle, hidden = false, liftAbove, sections = [], onNavigate }: {
  view: string;
  viewTitle: string;
  /** Oculta el orbe (p. ej. con el detalle del caso abierto, que es modal y tiene su Enviar abajo). */
  hidden?: boolean;
  /** Selector del compositor que el orbe no debe tapar: el orbe flota por encima de él. */
  liftAbove?: string;
  /** Secciones que esta sesión puede abrir: solo esas se ofrecen como «Ir a…». */
  sections?: HelpSectionLink[];
  onNavigate?: (view: string) => void;
}) {
  const chat = useHelpChat();
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const [lift, setLift] = useState(0);
  const [question, setQuestion] = useState("");
  const [mode, setMode] = useState<"ia" | "guia" | null>(null);
  const [withContext, setWithContext] = useState(true);
  const [size, setSize] = useState<HelpPanelSize>(() => loadHelpPanelSize());
  const [atBottom, setAtBottom] = useState(true);
  const [copied, setCopied] = useState("");
  const [orbActive, setOrbActive] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const drag = useRef<{ x: number; y: number; size: HelpPanelSize; last: HelpPanelSize } | null>(null);

  const sectionLabels = useMemo(() => new Map(sections.map((section) => [section.id, section.label])), [sections]);
  // Con un chat abierto, el orbe puede escribir su respuesta (nunca enviarla).
  const composerTarget = useActiveComposer();
  const [forceComposer, setForceComposer] = useState(false);
  useEffect(() => {
    if (!composerTarget) setForceComposer(false);
  }, [composerTarget]);
  const last = chat.messages.at(-1);

  const close = useCallback(() => {
    setOpen(false);
    trigger.current?.focus();
  }, []);

  useEffect(() => {
    setHelpPanelOpen(open);
    if (!open) return;
    input.current?.focus();
    if (mode === null) void loadAiAvailability().then((availability) => setMode(availability.helpAssistant ?? "guia")).catch(() => setMode("guia"));
  }, [mode, open]);

  useEffect(() => {
    if (hidden) setOpen(false);
  }, [hidden]);

  // El contexto es la sección abierta: al cambiar de sección vuelve a enviarse.
  useEffect(() => setWithContext(true), [view]);

  // Ctrl/Cmd+J abre y cierra desde cualquier parte, como en Ops.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "j") return;
      if (hidden) return;
      event.preventDefault();
      if (open) close();
      else setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, hidden, open]);

  // En el teléfono el panel es una hoja a pantalla completa: el resto de la página queda inerte.
  useEffect(() => {
    if (!open || !phone) return undefined;
    const root = document.getElementById("root");
    root?.setAttribute("inert", "");
    return () => root?.removeAttribute("inert");
  }, [open, phone]);

  // Sube el orbe sobre el compositor visible: mide su borde superior (cambia al elegir otro caso,
  // al escribir o al redimensionar) y deja el orbe ORB_GAP por encima. Sin compositor, vuelve abajo.
  useEffect(() => {
    if (!liftAbove) {
      setLift(0);
      return undefined;
    }
    const measure = () => {
      const target = document.querySelector(liftAbove);
      const rect = target?.getBoundingClientRect();
      const next = rect && rect.height > 0 && rect.bottom > 0 ? Math.max(0, Math.round(window.innerHeight - rect.top)) : 0;
      setLift((current) => (Math.abs(current - next) > 1 ? next : current));
    };
    measure();
    const intervalId = window.setInterval(measure, 400);
    window.addEventListener("resize", measure);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("resize", measure);
    };
  }, [liftAbove]);

  // Sigue el final mientras llega texto, salvo que la persona haya subido a leer.
  useLayoutEffect(() => {
    if (!open || !log.current || !stick.current) return;
    log.current.scrollTop = log.current.scrollHeight;
  }, [chat.messages, open]);

  function onScroll() {
    const element = log.current;
    if (!element) return;
    const near = element.scrollHeight - element.scrollTop - element.clientHeight < STICK_DISTANCE;
    stick.current = near;
    setAtBottom(near);
  }

  function toBottom() {
    const element = log.current;
    if (!element) return;
    stick.current = true;
    setAtBottom(true);
    element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
  }

  function send(text: string) {
    if (!text.trim() || chat.busy) return;
    stick.current = true;
    setAtBottom(true);
    if (composerTarget && (forceComposer || isComposerRequest(text))) void askComposer(text, composerTarget);
    else void askHelp(text, withContext ? view : undefined);
    setQuestion("");
    if (input.current) input.current.style.height = "";
    input.current?.focus();
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    send(question);
  }

  function autosize(element: HTMLTextAreaElement) {
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }

  async function copy(message: HelpChatMessage) {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(message.id);
      window.setTimeout(() => setCopied((value) => (value === message.id ? "" : value)), 1_600);
    } catch {
      // Sin permiso de portapapeles no hay nada que mostrar.
    }
  }

  function go(id: string) {
    onNavigate?.(id);
    if (phone) close();
  }

  function renderedSize(grip: HTMLElement): HelpPanelSize {
    const rect = grip.closest(".help-assistant")?.getBoundingClientRect();
    return rect ? { width: Math.round(rect.width), height: Math.round(rect.height) } : size;
  }

  // Esquina de arriba a la izquierda: el panel está anclado abajo a la derecha, así que crece hacia allá.
  function startResize(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    // Se parte del tamaño que se VE (el CSS lo limita a la ventana), no del guardado.
    const visible = renderedSize(event.currentTarget);
    drag.current = { x: event.clientX, y: event.clientY, size: visible, last: visible };
  }

  function moveResize(event: ReactPointerEvent<HTMLButtonElement>) {
    const start = drag.current;
    if (!start) return;
    start.last = clampHelpPanelSize(
      { width: start.size.width + (start.x - event.clientX), height: start.size.height + (start.y - event.clientY) },
      { width: window.innerWidth, height: window.innerHeight },
    );
    setSize(start.last);
  }

  function endResize(event: ReactPointerEvent<HTMLButtonElement>) {
    const start = drag.current;
    if (!start) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    saveHelpPanelSize(start.last);
  }

  function keyResize(event: ReactKeyboardEvent<HTMLButtonElement>) {
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [HELP_PANEL_STEP, 0],
      ArrowRight: [-HELP_PANEL_STEP, 0],
      ArrowUp: [0, HELP_PANEL_STEP],
      ArrowDown: [0, -HELP_PANEL_STEP],
    };
    const step = delta[event.key];
    if (!step) return;
    event.preventDefault();
    const visible = renderedSize(event.currentTarget);
    const next = clampHelpPanelSize(
      { width: visible.width + step[0], height: visible.height + step[1] },
      { width: window.innerWidth, height: window.innerHeight },
    );
    setSize(next);
    saveHelpPanelSize(next);
  }

  // Sin IA solo responden las preguntas sugeridas (tienen respuesta escrita en la guía).
  const suggestions = mode === "ia" ? [`¿Para qué sirve ${viewTitle}?`, ...SUGGESTIONS] : SUGGESTIONS;
  const orbState: OpsOrbState | undefined = chat.busy ? "generating" : orbActive ? "thinking" : undefined;
  const placement = {
    "--help-orb-lift": `${lift ? lift + ORB_GAP : 0}px`,
    "--help-w": `${size.width}px`,
    "--help-h": `${size.height}px`,
  } as CSSProperties;
  const status = chat.busy
    ? "Generando la respuesta…"
    : last?.role === "assistant" && last.status === "done" ? "Respuesta lista." : "";

  // En un portal sobre <body>: el orbe y el panel son fijos y no deben quedar atrapados en un
  // contenedor con backdrop-filter o transform (como la barra superior).
  return createPortal(
    <>
      <button
        ref={trigger}
        type="button"
        className={`help-orb-button${hidden || (open && phone) ? " is-hidden" : ""}${lift ? " is-lifted" : ""}${open ? " is-open" : ""}`}
        style={placement}
        aria-expanded={open}
        aria-controls="wiwo-sac-assistant"
        aria-label={open
          ? "Cerrar el asistente de wiwo.sac"
          : chat.unseen ? "Abrir el asistente de wiwo.sac: hay una respuesta nueva" : "Abrir el asistente de wiwo.sac"}
        aria-busy={chat.busy || undefined}
        aria-keyshortcuts="Control+J Meta+J"
        aria-hidden={hidden || undefined}
        tabIndex={hidden ? -1 : undefined}
        title={open ? "Cerrar el asistente (Ctrl+J)" : "Asistente de wiwo.sac (Ctrl+J)"}
        onClick={() => (open ? close() : setOpen(true))}
        onPointerEnter={() => setOrbActive(true)}
        onPointerLeave={() => setOrbActive(false)}
        onFocus={() => setOrbActive(true)}
        onBlur={() => setOrbActive(false)}
      >
        <OpsOrb size="medio" state={orbState} />
        {/* Un punto quieto, como en Ops: el botón está siempre a la vista y no lleva otra animación infinita. */}
        {!open && chat.unseen ? <span className="help-orb-button__dot" aria-hidden="true" /> : null}
      </button>
      <span className="sr-only" role="status" aria-live="polite">{open ? status : chat.unseen ? "El asistente respondió." : ""}</span>

      {open ? (
        <section
          id="wiwo-sac-assistant"
          className={`help-assistant${phone ? " is-sheet" : ""}`}
          style={placement}
          role="dialog"
          aria-modal={phone || undefined}
          aria-labelledby="wiwo-sac-assistant-title"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              close();
            }
          }}
        >
          {!phone ? (
            <button
              type="button"
              className="help-assistant__grip"
              aria-label="Cambiar el tamaño del asistente. Flechas izquierda y arriba para agrandar, derecha y abajo para achicar"
              title="Arrastra para agrandar"
              onPointerDown={startResize}
              onPointerMove={moveResize}
              onPointerUp={endResize}
              onPointerCancel={endResize}
              onKeyDown={keyResize}
            >
              {/* Dos trazos en diagonal, el gesto de cualquier esquina redimensionable. */}
              <svg viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                <path d="M1 5 L5 1" />
                <path d="M1 9 L9 1" />
              </svg>
            </button>
          ) : null}

          <header className="help-assistant__header">
            <span className="help-assistant__mark"><OpsOrb size="chico" state={chat.busy ? "generating" : undefined} /></span>
            <div className="help-assistant__titles">
              <h2 id="wiwo-sac-assistant-title">Asistente de wiwo.sac</h2>
              <p>Te orienta sobre wiwo.sac y, con un chat abierto, escribe la respuesta que le pidas. Nunca envía.</p>
            </div>
            <div className="help-assistant__tools">
              <button
                type="button"
                className="help-assistant__icon"
                onClick={() => {
                  clearHelp();
                  input.current?.focus();
                }}
                disabled={!chat.messages.length}
                aria-label="Nueva conversación"
                title="Nueva conversación"
              >
                <NotePencil size={18} />
              </button>
              <button type="button" className="help-assistant__icon" onClick={close} aria-label="Cerrar asistente" title="Cerrar (Esc)">
                <X size={18} />
              </button>
            </div>
          </header>

          <div className="help-assistant__body">
            <div ref={log} className="help-assistant__log" role="log" aria-label="Conversación" onScroll={onScroll}>
              {!chat.messages.length ? (
                <div className="help-assistant__intro">
                  <OpsOrb size="grande" measure="6.5rem" />
                  <p>¿Qué necesitas saber de wiwo.sac? Puedo explicarte dónde está una función y si tu rol permite usarla.</p>
                  {composerTarget ? (
                    <p className="help-assistant__note">Con este chat abierto también puedo escribir la respuesta: pídeme, por ejemplo, «respóndele que el envío llega el jueves» o «hazla más formal». La dejo en el campo de respuesta para que la revises y la envíes tú.</p>
                  ) : null}
                  {mode === "guia" ? (
                    <p className="help-assistant__note">La IA está apagada en este servidor: respondo las preguntas sugeridas con la guía de uso.</p>
                  ) : null}
                  <div className="help-assistant__suggestions">
                    {suggestions.map((text) => (
                      <button type="button" key={text} disabled={chat.busy} onClick={() => send(text)}>
                        {text}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {chat.messages.map((message) => (message.role === "user" ? (
                <div key={message.id} className="help-assistant__message help-assistant__message--user">
                  <span className="sr-only">Tú: </span>
                  <p>{message.content}</p>
                </div>
              ) : (
                <article key={message.id} className="help-assistant__message help-assistant__message--assistant" aria-busy={message.status === "streaming" || undefined}>
                  {message.status === "streaming" && !message.content ? (
                    <p className="help-assistant__thinking">
                      <OpsOrb size="chico" state="thinking" />
                      {message.composer ? "Escribiendo la respuesta…" : "Buscando en la guía…"}
                    </p>
                  ) : (
                    <div className="help-assistant__answer">
                      <AnswerBody content={message.content} />
                      {message.status === "streaming" ? <span className="help-assistant__cursor"><OpsOrb size="chico" state="generating" /></span> : null}
                    </div>
                  )}

                  {message.status === "done" && message.composer ? (
                    <div className="help-assistant__composer-result">
                      {message.composer.requiresHuman ? (
                        <p className="help-assistant__notice">Caso delicado: revísalo con criterio antes de enviar.</p>
                      ) : null}
                      {message.composer.warnings.length ? (
                        <ul className="help-assistant__warnings">
                          {message.composer.warnings.map((warning) => <li key={warning}>{warning}</li>)}
                        </ul>
                      ) : null}
                      {!message.composer.undone && canUndoComposer(message.id) ? (
                        <div className="help-assistant__actions">
                          <button type="button" onClick={() => undoComposer(message.id, composerTarget)} title="Vuelve a dejar el campo de respuesta como estaba">
                            <ArrowCounterClockwise size={15} /> <span>Deshacer</span>
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {message.status === "done" && !message.composer ? (
                    <>
                      {(message.sections ?? []).some((id) => sectionLabels.has(id) && id !== view) && onNavigate ? (
                        <div className="help-assistant__links">
                          {(message.sections ?? []).filter((id) => sectionLabels.has(id) && id !== view).map((id) => (
                            <button type="button" key={id} onClick={() => go(id)}>
                              Ir a {sectionLabels.get(id)}
                              <ArrowRight size={14} weight="bold" />
                            </button>
                          ))}
                        </div>
                      ) : null}
                      <div className="help-assistant__actions">
                        {message.source === "guia" ? <small>Guía de uso</small> : null}
                        <button type="button" onClick={() => void copy(message)} aria-label="Copiar la respuesta" title="Copiar">
                          {copied === message.id ? <Check size={15} weight="bold" /> : <Copy size={15} />}
                          <span>{copied === message.id ? "Copiado" : "Copiar"}</span>
                        </button>
                        {message.rating ? (
                          <small className="help-assistant__thanks">Gracias por tu opinión</small>
                        ) : (
                          <span className="help-assistant__rate" role="group" aria-label="¿Te sirvió?">
                            <small aria-hidden="true">¿Te sirvió?</small>
                            <button type="button" onClick={() => rateHelp(message.id, "up")} aria-label="Sí, me sirvió" title="Me sirvió">
                              <ThumbsUp size={15} />
                            </button>
                            <button type="button" onClick={() => rateHelp(message.id, "down")} aria-label="No me sirvió" title="No me sirvió">
                              <ThumbsDown size={15} />
                            </button>
                          </span>
                        )}
                      </div>
                    </>
                  ) : null}

                  {message.status === "stopped" ? (
                    <div className="help-assistant__notice">
                      <span>Respuesta detenida.</span>
                      {message === last ? (
                        <button type="button" disabled={chat.busy} onClick={() => retryHelp(message.id)}>
                          <ArrowsClockwise size={14} /> Volver a preguntar
                        </button>
                      ) : null}
                    </div>
                  ) : null}

                  {message.status === "error" ? (
                    <div className="help-assistant__notice help-assistant__notice--error" role="alert">
                      <span>{message.error}</span>
                      {message === last ? (
                        <button type="button" disabled={chat.busy} onClick={() => retryHelp(message.id, composerTarget)}>
                          <ArrowsClockwise size={14} /> Reintentar
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </article>
              )))}
            </div>
            {!atBottom ? (
              <button type="button" className="help-assistant__to-bottom" onClick={toBottom}>
                <ArrowDown size={14} weight="bold" /> Ir al final
              </button>
            ) : null}
          </div>

          <form className="help-assistant__form" onSubmit={submit}>
            {composerTarget ? (
              <button
                type="button"
                className="help-assistant__write"
                aria-pressed={forceComposer}
                onClick={() => setForceComposer((value) => !value)}
                title={forceComposer
                  ? "Todo lo que escribas aquí será una indicación para la respuesta del chat"
                  : "Actívalo para que todo lo que escribas sea una indicación para la respuesta. Sin activarlo, igual entiendo pedidos como «respóndele que…»"}
              >
                <PencilSimpleLine size={13} weight="bold" aria-hidden="true" />
                Escribir en el chat con {composerTarget.customerName}
              </button>
            ) : null}
            {withContext && viewTitle ? (
              <span className="help-assistant__context">
                Contexto: {viewTitle}
                <button type="button" onClick={() => setWithContext(false)} aria-label={`No enviar la sección ${viewTitle} como contexto`} title="Quitar el contexto">
                  <X size={12} weight="bold" />
                </button>
              </span>
            ) : null}
            <div className="help-assistant__composer">
              <label htmlFor="wiwo-sac-assistant-input" className="sr-only">Tu pregunta</label>
              <textarea
                id="wiwo-sac-assistant-input"
                ref={input}
                rows={1}
                value={question}
                maxLength={2_000}
                placeholder={composerTarget ? (forceComposer ? "¿Qué le respondo? Ej.: dile que el envío llega el jueves" : "Pregunta, o pídeme «respóndele que…»") : "Escribe tu pregunta…"}
                onChange={(event) => {
                  setQuestion(event.target.value);
                  autosize(event.target);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
                  event.preventDefault();
                  send(question);
                }}
              />
              {chat.busy ? (
                <button type="button" className="is-stop" onClick={stopHelp} aria-label="Detener la respuesta" title="Detener">
                  <Stop size={16} weight="fill" />
                </button>
              ) : (
                <button type="submit" disabled={!question.trim()} aria-label="Enviar pregunta" title="Enviar (Enter)">
                  <PaperPlaneRight size={17} weight="fill" />
                </button>
              )}
            </div>
            <small className="help-assistant__hint">Enter envía · Shift+Enter, nueva línea · Ctrl+J abre y cierra</small>
          </form>
        </section>
      ) : null}
    </>,
    document.body,
  );
}
