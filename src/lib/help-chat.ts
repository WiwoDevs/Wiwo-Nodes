/**
 * Conversación del asistente de ayuda, como el chat del orbe de WiWO Ops (`dominio/ia-chat.ts` y
 * `stream-consulta.ts`): vive en un módulo y no en el componente, así que cerrar el panel o cambiar
 * de sección no corta la respuesta, y el orbe puede avisar que terminó mientras estaba cerrado.
 *
 * Se guarda en sessionStorage (la pestaña), sin datos de clientes: solo lo que la persona preguntó y
 * lo que respondió el asistente. «Nueva conversación» la borra.
 */
import { useSyncExternalStore } from "react";
import { sendHelpFeedback, streamHelp, HelpStreamError, type HelpTurn } from "./help-stream";
import { loadAiAvailability, requestAiReplyDraft } from "./api";
import { aiUnavailableReason } from "./ai-unavailable";
import type { ComposerTarget } from "./composer-bridge";

export interface HelpChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** Solo respuestas: escribiéndose, completa, detenida por la persona o con error. */
  status?: "streaming" | "done" | "stopped" | "error";
  source?: "ia" | "guia";
  /** Secciones que la respuesta ofrece abrir (ya validadas por el servidor). */
  sections?: string[];
  error?: string;
  rating?: "up" | "down";
  /** Sección abierta cuando se preguntó (para la valoración). */
  view?: string;
  /** Pedido al orbe para el compositor: no viaja en la historia del asistente de ayuda. */
  composerRequest?: boolean;
  /** La respuesta escribió en el compositor del chat (nunca envía). */
  composer?: {
    warnings: string[];
    requiresHuman?: boolean;
    /** Ya se deshizo, o el chat cambió y no se puede deshacer. */
    undone?: boolean;
  };
}

export interface HelpChatState {
  messages: HelpChatMessage[];
  busy: boolean;
  /** Llegó una respuesta con el panel cerrado y nadie la vio todavía (punto verde en el orbe). */
  unseen: boolean;
}

const STORAGE_KEY = "wiwo-nodes-help-chat";
const MAX_STORED = 40;
/** Tope de una respuesta: si el proveedor se cuelga, la persona no queda esperando para siempre. */
export const HELP_ANSWER_TIMEOUT_MS = 90_000;
/** Turnos de historia que viajan con cada pregunta (el servidor igual usa los últimos 8). */
const HISTORY_TURNS = 8;

function load(): HelpChatMessage[] {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) as unknown : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is HelpChatMessage => Boolean(item) && typeof item.id === "string" && typeof item.content === "string")
      // Una respuesta que se estaba escribiendo al recargar quedó cortada.
      .map((item) => (item.status === "streaming" ? { ...item, status: "stopped" as const } : item));
  } catch {
    return [];
  }
}

let state: HelpChatState = { messages: typeof window === "undefined" ? [] : load(), busy: false, unseen: false };
const listeners = new Set<() => void>();
let controller: AbortController | null = null;
let panelOpen = false;
let frame = 0;

function persist() {
  try {
    const stored = state.messages.filter((message) => message.status !== "streaming").slice(-MAX_STORED);
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Sin almacenamiento (modo privado estricto) la conversación vive solo en memoria.
  }
}

function emit(save = true) {
  if (save) persist();
  for (const listener of listeners) listener();
}

function set(next: Partial<HelpChatState>, save = true) {
  state = { ...state, ...next };
  emit(save);
}

/** Durante el streaming se redibuja a lo sumo una vez por cuadro, como en Ops. */
function scheduleEmit() {
  if (frame) return;
  const flush = () => {
    frame = 0;
    for (const listener of listeners) listener();
  };
  frame = typeof window.requestAnimationFrame === "function"
    ? window.requestAnimationFrame(flush)
    : window.setTimeout(flush, 16) as unknown as number;
}

function updateMessage(id: string, patch: Partial<HelpChatMessage> | ((message: HelpChatMessage) => Partial<HelpChatMessage>)) {
  state = {
    ...state,
    messages: state.messages.map((message) => (message.id === id ? { ...message, ...(typeof patch === "function" ? patch(message) : patch) } : message)),
  };
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** La historia que se manda: turnos completos, recortados, terminando en la pregunta nueva. */
export function historyFor(messages: HelpChatMessage[], question: string): HelpTurn[] {
  const turns = messages
    // Lo pedido para el chat de un cliente nunca va al asistente de ayuda, que no lee casos.
    .filter((message) => !message.composerRequest && !message.composer)
    .filter((message) => message.content.trim() && (message.role === "user" || message.status === "done" || message.status === "stopped"))
    .map((message) => ({ role: message.role, content: message.content.slice(0, 1_500) }));
  // Dos turnos seguidos del mismo rol (una pregunta cuya respuesta falló) confunden al modelo.
  const clean: HelpTurn[] = [];
  for (const turn of turns) {
    if (clean.at(-1)?.role === turn.role) clean[clean.length - 1] = turn;
    else clean.push(turn);
  }
  const recent = clean.slice(-HISTORY_TURNS);
  while (recent.length && recent[0].role !== "user") recent.shift();
  if (recent.at(-1)?.role === "user") recent.pop();
  return [...recent, { role: "user", content: question }];
}

export async function askHelp(text: string, view?: string): Promise<void> {
  const question = text.trim().slice(0, 2_000);
  if (!question || controller) return;
  const history = historyFor(state.messages, question);
  const answerId = newId();
  set({
    busy: true,
    messages: [
      ...state.messages,
      { id: newId(), role: "user", content: question },
      { id: answerId, role: "assistant", content: "", status: "streaming", view },
    ],
  });
  const abort = new AbortController();
  controller = abort;
  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    abort.abort();
  }, HELP_ANSWER_TIMEOUT_MS);
  try {
    for await (const event of streamHelp(history, view, abort.signal)) {
      if (event.type === "inicio") updateMessage(answerId, { source: event.source });
      else if (event.type === "delta") {
        updateMessage(answerId, (message) => ({ content: message.content + event.text }));
        scheduleEmit();
      } else if (event.type === "fin") {
        updateMessage(answerId, { status: "done", source: event.source, sections: event.sections });
      } else if (event.type === "error") {
        updateMessage(answerId, { status: "error", error: event.message });
      }
    }
    updateMessage(answerId, (message) => (message.status === "streaming"
      ? { status: "error", error: "La respuesta se cortó antes de terminar. Puedes volver a preguntar." }
      : {}));
  } catch (failure) {
    if (abort.signal.aborted && !timedOut) {
      updateMessage(answerId, { status: "stopped" });
    } else {
      updateMessage(answerId, {
        status: "error",
        error: timedOut
          ? "La respuesta tardó demasiado. Puedes volver a intentar."
          : failure instanceof HelpStreamError ? failure.message : "No se pudo conectar con el asistente. Revisa tu conexión e intenta de nuevo.",
      });
    }
  } finally {
    window.clearTimeout(timer);
    if (controller === abort) controller = null;
    const answer = state.messages.find((message) => message.id === answerId);
    set({ busy: false, unseen: !panelOpen && answer?.status === "done" ? true : state.unseen });
  }
}

/** Lo que había en el compositor antes de que el orbe escribiera, para «Deshacer» (solo en memoria). */
const composerUndo = new Map<string, { target: ComposerTarget; previous: string; written: string }>();

/**
 * La persona le pide al orbe escribir o corregir la respuesta del chat abierto: se pide la
 * recomendación con IA del caso con su indicación (y lo ya escrito) y el texto queda en el
 * compositor para revisarlo. Nunca envía.
 */
export async function askComposer(text: string, target: ComposerTarget): Promise<void> {
  const instruction = text.trim().slice(0, 600);
  if (!instruction || controller || state.busy) return;
  const answerId = newId();
  set({
    busy: true,
    messages: [
      ...state.messages,
      { id: newId(), role: "user", content: instruction, composerRequest: true },
      { id: answerId, role: "assistant", content: "", status: "streaming", source: "ia", composer: { warnings: [] } },
    ],
  });
  try {
    const unavailable = aiUnavailableReason(await loadAiAvailability(), target.accountId);
    if (unavailable) {
      updateMessage(answerId, { status: "error", error: `No puedo escribir en este chat: ${unavailable} Puedes escribir la respuesta a mano.` });
      return;
    }
    const previous = target.getText();
    const draft = await requestAiReplyDraft(target.interactionId, false, { instruction, currentDraft: previous });
    target.setText(draft.texto);
    target.focus();
    composerUndo.set(answerId, { target, previous, written: draft.texto });
    updateMessage(answerId, {
      status: "done",
      content: "Listo, la escribí en el campo de respuesta del chat. Revísala y envíala tú: no se envía sola.",
      composer: { warnings: draft.advertencias, requiresHuman: draft.requiereHumano },
    });
  } catch (failure) {
    updateMessage(answerId, {
      status: "error",
      error: failure instanceof Error && failure.message ? failure.message : "No pude escribir la respuesta. Intenta de nuevo o escríbela a mano.",
    });
  } finally {
    const answer = state.messages.find((message) => message.id === answerId);
    set({ busy: false, unseen: !panelOpen && answer?.status === "done" ? true : state.unseen });
  }
}

/** Devuelve el compositor a como estaba, si sigue siendo el mismo chat y nadie cambió el texto. */
export function undoComposer(answerId: string, current: ComposerTarget | null): boolean {
  const entry = composerUndo.get(answerId);
  if (!entry || !current || current.interactionId !== entry.target.interactionId || current.getText() !== entry.written) {
    updateMessage(answerId, (message) => (message.composer ? { composer: { ...message.composer, undone: true } } : {}));
    composerUndo.delete(answerId);
    emit();
    return false;
  }
  current.setText(entry.previous);
  current.focus();
  composerUndo.delete(answerId);
  updateMessage(answerId, (message) => (message.composer ? { composer: { ...message.composer, undone: true } } : {}));
  emit();
  return true;
}

/** ¿Se puede deshacer todavía lo que escribió esta respuesta? */
export function canUndoComposer(answerId: string): boolean {
  return composerUndo.has(answerId);
}

/** Detiene la respuesta en curso; lo que ya llegó queda escrito. */
export function stopHelp(): void {
  controller?.abort();
}

/** Vuelve a preguntar lo mismo: quita la respuesta fallida (y su pregunta) y la pide de nuevo. */
export function retryHelp(answerId: string, composerTarget: ComposerTarget | null = null): void {
  if (controller || state.busy) return;
  const index = state.messages.findIndex((message) => message.id === answerId);
  const question = index > 0 ? state.messages[index - 1] : undefined;
  if (!question || question.role !== "user") return;
  if (question.composerRequest && !composerTarget) return;
  const view = state.messages[index].view;
  set({ messages: state.messages.slice(0, index - 1) });
  if (question.composerRequest && composerTarget) void askComposer(question.content, composerTarget);
  else void askHelp(question.content, view);
}

export function clearHelp(): void {
  controller?.abort();
  controller = null;
  composerUndo.clear();
  set({ messages: [], busy: false, unseen: false });
}

export function rateHelp(answerId: string, value: "up" | "down"): void {
  const answer = state.messages.find((message) => message.id === answerId);
  if (!answer || answer.rating) return;
  updateMessage(answerId, { rating: value });
  emit();
  void sendHelpFeedback(value, answer.source ?? "ia", answer.view);
}

/** El panel avisa si está abierto: una respuesta que llega con el panel abierto ya está vista. */
export function setHelpPanelOpen(open: boolean): void {
  panelOpen = open;
  if (open && state.unseen) set({ unseen: false }, false);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useHelpChat(): HelpChatState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}
