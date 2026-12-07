/**
 * Adaptador de proveedores de IA.
 *
 * El resto del servidor pide "este JSON, con este esquema" y no sabe qué proveedor responde.
 * Hoy hay dos: DeepSeek servido por BytePlus ModelArk (API compatible con OpenAI) y Claude
 * (SDK de Anthropic). Cambiar de proveedor es configuración, no código, y la evaluación de
 * calidad puede compararlos sobre la misma muestra.
 *
 * Las credenciales viven solo aquí, en el servidor: ningún error, registro ni respuesta de la
 * API incluye la clave ni el texto enviado.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { AppConfig } from "./config.js";

export type AiProviderName = "byteplus" | "anthropic";

export interface AiJsonRequest {
  system: string;
  user: string;
  /** Nombre corto del esquema (lo exige el modo json_schema compatible con OpenAI). */
  schemaName: string;
  /** JSON Schema estricto: todas las propiedades requeridas y sin propiedades adicionales. */
  jsonSchema: Record<string, unknown>;
  maxTokens: number;
}

export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
}

export interface AiJsonResult {
  json: unknown;
  model: string;
  usage: AiUsage;
}

export interface AiTextRequest {
  system: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  maxTokens: number;
}

export interface AiTextResult {
  text: string;
  model: string;
  usage: AiUsage;
}

export interface AiStreamRequest extends AiTextRequest {
  /** Corta la generación cuando quien pregunta se va (cierra el panel, detiene o pierde la conexión). */
  signal?: AbortSignal;
}

export interface AiProvider {
  readonly name: AiProviderName;
  readonly model: string;
  completeJson(request: AiJsonRequest): Promise<AiJsonResult>;
  /** Respuesta en texto libre, para conversar (el asistente de ayuda). */
  completeText?(request: AiTextRequest): Promise<AiTextResult>;
  /**
   * Igual que completeText, pero entrega el texto a medida que el modelo lo escribe (`onDelta`), como
   * el orbe de WiWO Ops. Devuelve el texto completo y el consumo al terminar.
   */
  streamText?(request: AiStreamRequest, onDelta: (text: string) => void): Promise<AiTextResult>;
}

/**
 * Parte un buffer de Server-Sent Events en frames completos (los separa una línea en blanco).
 * Es el mismo corte que usa WiWO Ops en el navegador (`partirEventos`): normaliza \r\n, retiene un
 * \r final que puede ser la mitad de un \r\n y descarta frames vacíos (pings).
 */
export function splitSseFrames(buffer: string): { frames: string[]; rest: string } {
  const hanging = buffer.endsWith("\r") ? "\r" : "";
  const safe = hanging ? buffer.slice(0, -1) : buffer;
  const parts = safe.replace(/\r\n|\r/g, "\n").split("\n\n");
  const rest = parts.pop() ?? "";
  return { frames: parts.filter((frame) => frame.trim() !== ""), rest: rest + hanging };
}

/** El `data` de un frame SSE (varias líneas `data:` se unen con salto de línea). */
export function sseFrameData(frame: string): string {
  return frame
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).replace(/^ /, ""))
    .join("\n");
}

/** Une la señal de quien pregunta con un tope de tiempo propio del proveedor. */
function withTimeout(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/** Tope de una respuesta en streaming: llega por partes, así que puede durar más que una llamada normal. */
const STREAM_TIMEOUT_FLOOR_MS = 90_000;

export type AiProviderErrorCode = "rate_limited" | "auth" | "http" | "network" | "timeout" | "invalid_output" | "refusal";

export class AiProviderError extends Error {
  constructor(
    message: string,
    readonly code: AiProviderErrorCode,
    readonly status?: number,
  ) {
    super(message);
    this.name = "AiProviderError";
  }
}

/** Región de BytePlus ModelArk usada por defecto: Asia Pacífico (Johor, Malasia). */
export const BYTEPLUS_DEFAULT_BASE_URL = "https://ark.ap-southeast.bytepluses.com/api/v3";
/** DeepSeek V4.1 Flash en ModelArk; admite salida json_schema y razonamiento desactivable. */
export const BYTEPLUS_DEFAULT_MODEL = "deepseek-v4-1-flash-261017";
export const ANTHROPIC_DEFAULT_MODEL = "claude-opus-5-5";

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

interface BytePlusOptions {
  apiKey: string;
  model: string;
  baseUrl: string;
  timeoutMs: number;
  fetchImpl?: FetchLike;
}

interface ChatCompletionPayload {
  model?: string;
  choices?: Array<{ finish_reason?: string; message?: { content?: string | null } }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
  error?: { code?: string; message?: string };
}

function parseJsonContent(content: string | null | undefined): unknown {
  if (!content?.trim()) throw new AiProviderError("El proveedor devolvió una respuesta vacía.", "invalid_output");
  try {
    return JSON.parse(content);
  } catch {
    throw new AiProviderError("El proveedor devolvió un JSON inválido.", "invalid_output");
  }
}

export function createBytePlusProvider(options: BytePlusOptions): AiProvider {
  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const endpoint = `${options.baseUrl.replace(/\/$/, "")}/chat/completions`;

  /** Una llamada a chat/completions; devuelve el texto de la primera opción y el consumo. */
  async function call(body: Record<string, unknown>): Promise<{ content: string | null | undefined; model: string; usage: AiUsage }> {
    let response: Response;
    try {
      response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: options.model,
          ...body,
          // Clasificar y orientar son trabajo rutinario: el razonamiento encarece y alarga sin mejorar la respuesta.
          thinking: { type: "disabled" },
        }),
        signal: AbortSignal.timeout(options.timeoutMs),
      });
    } catch (error) {
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw new AiProviderError("BytePlus no respondió a tiempo.", "timeout");
      }
      throw new AiProviderError("No fue posible contactar a BytePlus.", "network");
    }

    const payload = await response.json().catch(() => undefined) as ChatCompletionPayload | undefined;
    if (response.status === 401 || response.status === 403) {
      throw new AiProviderError("BytePlus rechazó la credencial (BYTEPLUS_API_KEY).", "auth", response.status);
    }
    if (response.status === 429) {
      throw new AiProviderError("BytePlus está limitando por tasa; se reintenta más tarde.", "rate_limited", 429);
    }
    if (!response.ok) {
      // El código del proveedor ayuda a diagnosticar; el mensaje puede citar la entrada, así que no se copia.
      const code = payload?.error?.code ? ` (${String(payload.error.code).slice(0, 80)})` : "";
      throw new AiProviderError(`BytePlus respondió con estado ${response.status}${code}.`, "http", response.status);
    }

    const choice = payload?.choices?.[0];
    if (choice?.finish_reason === "length") {
      throw new AiProviderError("La respuesta de BytePlus quedó truncada por max_tokens.", "invalid_output");
    }
    if (choice?.finish_reason === "content_filter") {
      throw new AiProviderError("El filtro de contenido de BytePlus bloqueó la respuesta.", "refusal");
    }
    return {
      content: choice?.message?.content,
      model: payload?.model || options.model,
      usage: {
        inputTokens: payload?.usage?.prompt_tokens ?? 0,
        outputTokens: payload?.usage?.completion_tokens ?? 0,
        cachedInputTokens: payload?.usage?.prompt_tokens_details?.cached_tokens ?? 0,
      },
    };
  }

  return {
    name: "byteplus",
    model: options.model,
    async completeJson(request) {
      const result = await call({
        max_tokens: request.maxTokens,
        messages: [
          { role: "system", content: request.system },
          { role: "user", content: request.user },
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: request.schemaName, schema: request.jsonSchema, strict: true },
        },
      });
      return { json: parseJsonContent(result.content), model: result.model, usage: result.usage };
    },
    async completeText(request) {
      const result = await call({
        max_tokens: request.maxTokens,
        messages: [{ role: "system", content: request.system }, ...request.messages],
      });
      const text = result.content?.trim();
      if (!text) throw new AiProviderError("El proveedor devolvió una respuesta vacía.", "invalid_output");
      return { text, model: result.model, usage: result.usage };
    },
    async streamText(request, onDelta) {
      let response: Response;
      try {
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            "content-type": "application/json",
            accept: "text/event-stream",
          },
          body: JSON.stringify({
            model: options.model,
            max_tokens: request.maxTokens,
            messages: [{ role: "system", content: request.system }, ...request.messages],
            stream: true,
            stream_options: { include_usage: true },
            thinking: { type: "disabled" },
          }),
          signal: withTimeout(request.signal, Math.max(options.timeoutMs, STREAM_TIMEOUT_FLOOR_MS)),
        });
      } catch (error) {
        throw streamFailure(error, "BytePlus");
      }
      if (response.status === 401 || response.status === 403) {
        throw new AiProviderError("BytePlus rechazó la credencial (BYTEPLUS_API_KEY).", "auth", response.status);
      }
      if (response.status === 429) throw new AiProviderError("BytePlus está limitando por tasa; se reintenta más tarde.", "rate_limited", 429);
      if (!response.ok || !response.body) {
        const payload = await response.json().catch(() => undefined) as ChatCompletionPayload | undefined;
        const code = payload?.error?.code ? ` (${String(payload.error.code).slice(0, 80)})` : "";
        throw new AiProviderError(`BytePlus respondió con estado ${response.status}${code}.`, "http", response.status);
      }

      let text = "";
      let model = options.model;
      let finish: string | undefined;
      const usage: AiUsage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 };
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const handle = (frame: string) => {
        const data = sseFrameData(frame).trim();
        if (!data || data === "[DONE]") return;
        let chunk: ChatCompletionChunk;
        try {
          chunk = JSON.parse(data) as ChatCompletionChunk;
        } catch {
          return;
        }
        if (chunk.model) model = chunk.model;
        const choice = chunk.choices?.[0];
        const delta = choice?.delta?.content;
        if (delta) {
          text += delta;
          onDelta(delta);
        }
        if (choice?.finish_reason) finish = choice.finish_reason;
        if (chunk.usage) {
          usage.inputTokens = chunk.usage.prompt_tokens ?? usage.inputTokens;
          usage.outputTokens = chunk.usage.completion_tokens ?? usage.outputTokens;
          usage.cachedInputTokens = chunk.usage.prompt_tokens_details?.cached_tokens ?? usage.cachedInputTokens;
        }
      };
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const { frames, rest } = splitSseFrames(buffer);
          buffer = rest;
          frames.forEach(handle);
        }
        buffer += decoder.decode();
        if (buffer.trim()) handle(buffer);
      } catch (error) {
        throw streamFailure(error, "BytePlus");
      } finally {
        reader.cancel().catch(() => undefined);
      }
      if (finish === "content_filter") throw new AiProviderError("El filtro de contenido de BytePlus bloqueó la respuesta.", "refusal");
      if (finish === "length") throw new AiProviderError("La respuesta de BytePlus quedó truncada por max_tokens.", "invalid_output");
      if (!text.trim()) throw new AiProviderError("El proveedor devolvió una respuesta vacía.", "invalid_output");
      return { text, model, usage };
    },
  };
}

interface ChatCompletionChunk {
  model?: string;
  choices?: Array<{ finish_reason?: string | null; delta?: { content?: string | null } }>;
  usage?: ChatCompletionPayload["usage"];
}

/** Traduce un corte de red, de tiempo o de quien pregunta en un error del proveedor. */
function streamFailure(error: unknown, name: string): AiProviderError {
  if (error instanceof AiProviderError) return error;
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return new AiProviderError(`${name} no terminó de responder a tiempo.`, "timeout");
  }
  return new AiProviderError(`Se cortó la conexión con ${name}.`, "network");
}

interface AnthropicOptions {
  apiKey?: string;
  model: string;
  timeoutMs: number;
  client?: Pick<Anthropic["messages"], "create" | "stream">;
}

export function createAnthropicProvider(options: AnthropicOptions): AiProvider {
  const messages = options.client ?? new Anthropic({ apiKey: options.apiKey, timeout: options.timeoutMs }).messages;

  async function call(params: Omit<Anthropic.MessageCreateParamsNonStreaming, "model">): Promise<{ text: string; model: string; usage: AiUsage }> {
    let response: Anthropic.Message;
    try {
      response = await messages.create({ model: options.model, ...params }) as Anthropic.Message;
    } catch (error) {
      if (error instanceof Anthropic.RateLimitError) throw new AiProviderError("Claude está limitando por tasa.", "rate_limited", 429);
      if (error instanceof Anthropic.AuthenticationError) throw new AiProviderError("La ANTHROPIC_API_KEY no es válida.", "auth", 401);
      if (error instanceof Anthropic.APIConnectionTimeoutError) throw new AiProviderError("Claude no respondió a tiempo.", "timeout");
      if (error instanceof Anthropic.APIError) throw new AiProviderError(`Claude respondió con estado ${error.status}.`, "http", error.status);
      throw new AiProviderError("No fue posible contactar a Claude.", "network");
    }
    if (response.stop_reason === "refusal") throw new AiProviderError("Claude declinó la solicitud.", "refusal");
    if (response.stop_reason === "max_tokens") throw new AiProviderError("La respuesta de Claude quedó truncada por max_tokens.", "invalid_output");
    return {
      text: response.content.map((block) => (block.type === "text" ? block.text : "")).join(""),
      model: response.model,
      usage: {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        cachedInputTokens: response.usage.cache_read_input_tokens ?? 0,
      },
    };
  }

  return {
    name: "anthropic",
    model: options.model,
    async completeJson(request) {
      const result = await call({
        max_tokens: request.maxTokens,
        // Las instrucciones no cambian entre lotes: cachearlas evita reenviarlas cada vez.
        system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
        output_config: {
          effort: "low",
          format: { type: "json_schema", schema: request.jsonSchema },
        },
        messages: [{ role: "user", content: request.user }],
      });
      return { json: parseJsonContent(result.text), model: result.model, usage: result.usage };
    },
    async completeText(request) {
      const result = await call({
        max_tokens: request.maxTokens,
        system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
        output_config: { effort: "low" },
        messages: request.messages,
      });
      const text = result.text.trim();
      if (!text) throw new AiProviderError("El proveedor devolvió una respuesta vacía.", "invalid_output");
      return { text, model: result.model, usage: result.usage };
    },
    async streamText(request, onDelta) {
      let final: Anthropic.Message;
      try {
        const stream = messages.stream({
          model: options.model,
          max_tokens: request.maxTokens,
          system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
          output_config: { effort: "low" },
          messages: request.messages,
        }, { signal: request.signal });
        stream.on("text", (delta) => {
          if (delta) onDelta(delta);
        });
        final = await stream.finalMessage();
      } catch (error) {
        if (error instanceof Anthropic.RateLimitError) throw new AiProviderError("Claude está limitando por tasa.", "rate_limited", 429);
        if (error instanceof Anthropic.AuthenticationError) throw new AiProviderError("La ANTHROPIC_API_KEY no es válida.", "auth", 401);
        if (error instanceof Anthropic.APIUserAbortError) throw new AiProviderError("Se detuvo la respuesta.", "timeout");
        if (error instanceof Anthropic.APIConnectionTimeoutError) throw new AiProviderError("Claude no respondió a tiempo.", "timeout");
        if (error instanceof Anthropic.APIError) throw new AiProviderError(`Claude respondió con estado ${error.status}.`, "http", error.status);
        throw streamFailure(error, "Claude");
      }
      if (final.stop_reason === "refusal") throw new AiProviderError("Claude declinó la solicitud.", "refusal");
      if (final.stop_reason === "max_tokens") throw new AiProviderError("La respuesta de Claude quedó truncada por max_tokens.", "invalid_output");
      const text = final.content.map((block) => (block.type === "text" ? block.text : "")).join("");
      if (!text.trim()) throw new AiProviderError("El proveedor devolvió una respuesta vacía.", "invalid_output");
      return {
        text,
        model: final.model,
        usage: {
          inputTokens: final.usage.input_tokens,
          outputTokens: final.usage.output_tokens,
          cachedInputTokens: final.usage.cache_read_input_tokens ?? 0,
        },
      };
    },
  };
}

export type AiProviderState =
  | { ready: true; provider: AiProvider }
  | { ready: false; reason: "disabled" | "missing_api_key" };

/** Arma el proveedor configurado, o explica por qué no hay ninguno (apagado o sin clave). */
export function createAiProvider(config: AppConfig["ai"], fetchImpl?: FetchLike): AiProviderState {
  if (!config.enabled) return { ready: false, reason: "disabled" };
  if (!config.apiKey) return { ready: false, reason: "missing_api_key" };
  if (config.provider === "anthropic") {
    return { ready: true, provider: createAnthropicProvider({ apiKey: config.apiKey, model: config.model, timeoutMs: config.timeoutMs }) };
  }
  return {
    ready: true,
    provider: createBytePlusProvider({
      apiKey: config.apiKey,
      model: config.model,
      baseUrl: config.baseUrl,
      timeoutMs: config.timeoutMs,
      fetchImpl,
    }),
  };
}
