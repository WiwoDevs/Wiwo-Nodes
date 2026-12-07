/**
 * Cliente del asistente en streaming (POST /api/help/stream), con el contrato del orbe de WiWO Ops.
 *
 * Usa `fetch` + `getReader()` y no `EventSource`: hace falta POST, un cuerpo y poder cortar con un
 * `AbortSignal` (al detener la respuesta). Los errores anteriores al stream llegan como JSON con su
 * código HTTP real; una vez abierto, como un evento `error` más.
 */

const API_BASE = (import.meta.env.VITE_API_BASE_URL || "/api").replace(/\/$/, "");

export interface HelpTurn {
  role: "user" | "assistant";
  content: string;
}

export type HelpStreamEvent =
  | { type: "inicio"; source: "ia" | "guia" }
  | { type: "delta"; text: string }
  | { type: "fin"; source: "ia" | "guia"; sections: string[] }
  | { type: "error"; code: string; message: string };

export class HelpStreamError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "HelpStreamError";
  }
}

/**
 * Parte un buffer en frames SSE completos (copiado de `partirEventos` de Ops). Si se equivoca no lanza:
 * se come el último pedazo o parte un frame, y la respuesta sale truncada sin error. Por eso normaliza
 * \r\n, retiene un \r final (puede ser la mitad de un \r\n) y descarta los frames vacíos de los pings.
 */
export function splitSseFrames(buffer: string): { frames: string[]; rest: string } {
  const hanging = buffer.endsWith("\r") ? "\r" : "";
  const safe = hanging ? buffer.slice(0, -1) : buffer;
  const parts = safe.replace(/\r\n|\r/g, "\n").split("\n\n");
  const rest = parts.pop() ?? "";
  return { frames: parts.filter((frame) => frame.trim() !== ""), rest: rest + hanging };
}

/** Interpreta un frame. Los eventos desconocidos y los comentarios (`: ping`) se ignoran. */
export function parseHelpFrame(frame: string): HelpStreamEvent | null {
  let event = "message";
  const data: string[] = [];
  for (const line of frame.split("\n")) {
    if (line.startsWith(":")) continue;
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
  }
  if (!data.length) return null;
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(data.join("\n")) as Record<string, unknown>;
  } catch {
    return null;
  }
  const source = payload.fuente === "guia" ? "guia" : "ia";
  switch (event) {
    case "inicio":
      return { type: "inicio", source };
    case "delta":
      return typeof payload.t === "string" ? { type: "delta", text: payload.t } : null;
    case "fin":
      return {
        type: "fin",
        source,
        sections: Array.isArray(payload.secciones) ? payload.secciones.filter((id): id is string => typeof id === "string") : [],
      };
    case "error":
      return {
        type: "error",
        code: typeof payload.code === "string" ? payload.code : "ERROR",
        message: typeof payload.message === "string" ? payload.message : "El asistente no pudo responder.",
      };
    default:
      return null;
  }
}

/** Pide la respuesta y entrega los eventos a medida que llegan. */
export async function* streamHelp(
  messages: HelpTurn[],
  view: string | undefined,
  signal: AbortSignal,
): AsyncGenerator<HelpStreamEvent> {
  const response = await fetch(`${API_BASE}/help/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(view ? { messages, view } : { messages }),
    signal,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null;
    throw new HelpStreamError(
      response.status === 401
        ? "Tu sesión no pudo validarse. Recarga la página."
        : payload?.error?.message || "No se pudo consultar al asistente.",
      response.status,
    );
  }
  if (!response.body) throw new HelpStreamError("El servidor respondió sin contenido.", response.status);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const { frames, rest } = splitSseFrames(buffer);
      buffer = rest;
      for (const frame of frames) {
        const event = parseHelpFrame(frame);
        if (event) yield event;
      }
    }
    // Cerrar la conexión también termina un frame: sin esto se perdería un `fin` sin línea en blanco.
    buffer += decoder.decode();
    const last = buffer.trim() ? parseHelpFrame(buffer.replace(/\r\n|\r/g, "\n")) : null;
    if (last) yield last;
  } finally {
    // Si quien consume abandona a mitad, sin cancel() la conexión seguiría abierta generando para nadie.
    reader.cancel().catch(() => undefined);
  }
}

export async function sendHelpFeedback(value: "up" | "down", source: "ia" | "guia", view?: string): Promise<void> {
  await fetch(`${API_BASE}/help/feedback`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(view ? { value, source, view } : { value, source }),
  }).catch(() => undefined);
}
