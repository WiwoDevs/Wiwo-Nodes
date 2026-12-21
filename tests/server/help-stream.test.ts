/**
 * Asistente en streaming (orbe de ayuda al estilo de WiWO Ops): marcadores «Ir a…» validados en el
 * servidor, cortes de Server-Sent Events, el stream de BytePlus, las rutas /api/help/stream y
 * /api/help/feedback, y las piezas puras del cliente (eventos, Markdown, historia y tamaño del panel).
 * Sin red: los proveedores y el fetch son falsos.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BYTEPLUS_DEFAULT_MODEL,
  createBytePlusProvider,
  splitSseFrames as splitProviderFrames,
  type AiProvider,
} from "../../server/ai-provider.js";
import { buildApp, type SacFlowApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { extractSectionLinks, HELP_SUGGESTIONS, SectionMarkerFilter } from "../../server/help-assistant.js";
import { historyFor, type HelpChatMessage } from "../../src/lib/help-chat.js";
import { parseHelpInline, parseHelpMarkdown } from "../../src/lib/help-markdown.js";
import { clampHelpPanelSize, HELP_PANEL_MAX, HELP_PANEL_MIN } from "../../src/lib/help-panel-size.js";
import { parseHelpFrame, splitSseFrames } from "../../src/lib/help-stream.js";

const apps: SacFlowApp[] = [];
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("Marcadores «Ir a…»", () => {
  it("quita los marcadores y acepta solo secciones del menú, sin repetir", () => {
    const { text, sections } = extractSectionLinks(
      "Ve a **Reportes** [ir:reports] y luego a Clientes [ir:accounts]. [ir:reports] [ir:workflow] [ir:inventada]",
    );
    expect(sections).toEqual(["reports", "accounts"]);
    expect(text).not.toContain("[ir:");
    expect(text).toContain("Ve a **Reportes** y luego a Clientes.");
  });

  it("retiene un marcador partido entre trozos del streaming", () => {
    const filter = new SectionMarkerFilter();
    const out = [filter.push("Abre la Bandeja ["), filter.push("ir:inter"), filter.push("actions] y responde."), filter.flush()].join("");
    expect(out).toBe("Abre la Bandeja  y responde.");
    expect(filter.sections).toEqual(["interactions"]);
  });

  it("no se come un corchete que no era marcador", () => {
    const filter = new SectionMarkerFilter();
    const out = [filter.push("Escribe [nombre"), filter.push("] en el saludo."), filter.flush()].join("");
    expect(out).toBe("Escribe [nombre] en el saludo.");
    expect(filter.sections).toEqual([]);
  });
});

describe("Cortes de Server-Sent Events", () => {
  it("separa frames completos, normaliza \\r\\n y retiene lo incompleto", () => {
    for (const split of [splitSseFrames, splitProviderFrames]) {
      const first = split("data: uno\r\n\r\n: ping\n\ndata: do");
      // El ping es un frame más: lo descarta quien interpreta (parseHelpFrame), no el corte.
      expect(first.frames).toEqual(["data: uno", ": ping"]);
      expect(first.rest).toBe("data: do");
      // Un \r final puede ser la mitad de un \r\n: se retiene.
      const hanging = split("data: tres\r\n\r");
      expect(hanging.frames).toEqual([]);
      expect(split(`${hanging.rest}\n`).frames).toEqual(["data: tres"]);
    }
  });

  it("interpreta los eventos del asistente e ignora comentarios y desconocidos", () => {
    expect(parseHelpFrame('event: inicio\ndata: {"fuente":"guia"}')).toEqual({ type: "inicio", source: "guia" });
    expect(parseHelpFrame('event: delta\ndata: {"t":"Hola"}')).toEqual({ type: "delta", text: "Hola" });
    expect(parseHelpFrame('event: fin\ndata: {"fuente":"ia","secciones":["reports",3]}')).toEqual({ type: "fin", source: "ia", sections: ["reports"] });
    expect(parseHelpFrame('event: error\ndata: {"code":"AI_HELP_FAILED","message":"No"}')).toEqual({ type: "error", code: "AI_HELP_FAILED", message: "No" });
    expect(parseHelpFrame(": ping")).toBeNull();
    expect(parseHelpFrame('event: otro\ndata: {"x":1}')).toBeNull();
    expect(parseHelpFrame("event: delta\ndata: no-json")).toBeNull();
  });
});

describe("Stream de BytePlus", () => {
  function sseResponse(chunks: string[]): Response {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  }

  it("entrega los trozos a medida que llegan, aunque un evento venga partido", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const provider = createBytePlusProvider({
      apiKey: "test-key-not-real",
      model: BYTEPLUS_DEFAULT_MODEL,
      baseUrl: "https://example.invalid/api/v3",
      timeoutMs: 5_000,
      fetchImpl: async (_input, init) => {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return sseResponse([
          'data: {"choices":[{"delta":{"content":"Ve a "}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"**Repor',
          'tes**."}}]}\r\n\r\n',
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":12,"completion_tokens":4}}\n\n',
          "data: [DONE]\n\n",
        ]);
      },
    });
    const deltas: string[] = [];
    const result = await provider.streamText!({ system: "s", messages: [{ role: "user", content: "¿Dónde?" }], maxTokens: 100 }, (text) => deltas.push(text));
    expect(deltas).toEqual(["Ve a ", "**Reportes**."]);
    expect(result.text).toBe("Ve a **Reportes**.");
    expect(result.usage.inputTokens).toBe(12);
    expect(result.usage.outputTokens).toBe(4);
    expect(bodies[0]!.stream).toBe(true);
  });

  it("una respuesta cortada por largo es un error, no un texto a medias", async () => {
    const provider = createBytePlusProvider({
      apiKey: "test-key-not-real",
      model: BYTEPLUS_DEFAULT_MODEL,
      baseUrl: "https://example.invalid/api/v3",
      timeoutMs: 5_000,
      fetchImpl: async () => sseResponse([
        'data: {"choices":[{"delta":{"content":"Hola"}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n',
      ]),
    });
    await expect(provider.streamText!({ system: "s", messages: [{ role: "user", content: "x" }], maxTokens: 5 }, () => undefined))
      .rejects.toMatchObject({ code: "invalid_output" });
  });
});

describe("POST /api/help/stream y /api/help/feedback", () => {
  const headers = (role: "viewer" | "agent" | "admin") => ({
    "x-sac-user-id": `user-${role}`,
    "x-sac-user-name": `Usuario ${role}`,
    "x-sac-tenant-id": "tenant-test",
    "x-sac-role": role,
    "x-sac-brand-ids": "*",
  });

  async function makeApp(extra: Record<string, string>, provider?: AiProvider) {
    const directory = await mkdtemp(path.join(os.tmpdir(), "sac-flow-help-stream-"));
    directories.push(directory);
    const config = loadConfig({
      METRICOOL_MODE: "demo",
      SAC_FLOW_DATA_FILE: path.join(directory, "store.json"),
      SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY: "test-automation-credentials-key-32-chars",
      SAC_FLOW_TRUST_ACTOR_HEADERS: "true",
      ...extra,
    }, directory);
    const app = await buildApp({ config, ...(provider ? { aiProvider: provider } : {}) });
    apps.push(app);
    return app;
  }

  const stream = (app: SacFlowApp, content: string, role: "viewer" | "agent" | "admin" = "agent") =>
    app.inject({ method: "POST", url: "/api/help/stream", headers: headers(role), payload: { messages: [{ role: "user", content }], view: "platform-home" } });

  function events(body: string) {
    return splitSseFrames(`${body}\n\n`).frames.map(parseHelpFrame).filter((event) => event !== null);
  }

  it("sin IA envía la respuesta escrita de la guía como eventos, con sus secciones", async () => {
    const app = await makeApp({});
    const response = await stream(app, HELP_SUGGESTIONS[1]);
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/event-stream");
    const parsed = events(response.body);
    expect(parsed[0]).toEqual({ type: "inicio", source: "guia" });
    expect(parsed.filter((event) => event.type === "delta").map((event) => event.type === "delta" ? event.text : "").join("")).toContain("Enviar");
    expect(parsed.at(-1)).toEqual({ type: "fin", source: "guia", sections: ["interactions", "manual-dms", "manual-comments"] });
  });

  it("los errores antes del stream vuelven como JSON con su código real", async () => {
    const app = await makeApp({});
    const off = await stream(app, "¿Cómo cambio mi foto?");
    expect(off.statusCode).toBe(503);
    expect(off.headers["content-type"]).toContain("application/json");
    expect(off.json().error.code).toBe("AI_NOT_AVAILABLE");
    const invalid = await app.inject({ method: "POST", url: "/api/help/stream", headers: headers("agent"), payload: { messages: [] } });
    expect(invalid.statusCode).toBe(400);
  });

  it("con IA transmite el texto sin los marcadores y valida las secciones", async () => {
    const provider: AiProvider = {
      name: "byteplus",
      model: BYTEPLUS_DEFAULT_MODEL,
      completeJson: async () => { throw new Error("no debería usarse"); },
      async streamText(_request, onDelta) {
        const pieces = ["Abre **Reportes** [ir:rep", "orts] o [ir:workflow] Clientes [ir:accounts]."];
        for (const piece of pieces) onDelta(piece);
        return { text: pieces.join(""), model: BYTEPLUS_DEFAULT_MODEL, usage: { inputTokens: 20, outputTokens: 9, cachedInputTokens: 0 } };
      },
    };
    const app = await makeApp({ SAC_FLOW_AI_ENABLED: "true", BYTEPLUS_API_KEY: "test-key-not-real" }, provider);
    const parsed = events((await stream(app, "¿Dónde veo el informe?", "admin")).body);
    expect(parsed[0]).toEqual({ type: "inicio", source: "ia" });
    const text = parsed.map((event) => (event.type === "delta" ? event.text : "")).join("");
    expect(text).not.toContain("[ir:");
    expect(text).toContain("Abre **Reportes**");
    expect(parsed.at(-1)).toEqual({ type: "fin", source: "ia", sections: ["reports", "accounts"] });
  });

  it("si el proveedor falla antes de escribir, la guía responde las sugeridas", async () => {
    const provider: AiProvider = {
      name: "byteplus",
      model: BYTEPLUS_DEFAULT_MODEL,
      completeJson: async () => { throw new Error("no debería usarse"); },
      streamText: async () => { throw new Error("caído"); },
    };
    const app = await makeApp({ SAC_FLOW_AI_ENABLED: "true", BYTEPLUS_API_KEY: "test-key-not-real" }, provider);
    const suggested = events((await stream(app, HELP_SUGGESTIONS[3])).body);
    expect(suggested.at(-1)).toMatchObject({ type: "fin", source: "guia" });
    const free = events((await stream(app, "¿Algo más?")).body);
    expect(free.at(-1)).toMatchObject({ type: "error", code: "AI_HELP_FAILED" });
  });

  it("registra la valoración y rechaza valores desconocidos", async () => {
    const app = await makeApp({});
    const ok = await app.inject({ method: "POST", url: "/api/help/feedback", headers: headers("agent"), payload: { value: "up", source: "guia", view: "platform-home" } });
    expect(ok.statusCode).toBe(204);
    const bad = await app.inject({ method: "POST", url: "/api/help/feedback", headers: headers("agent"), payload: { value: "meh", source: "ia" } });
    expect(bad.statusCode).toBe(400);
  });
});

describe("Piezas del cliente", () => {
  it("dibuja párrafos, listas y negritas sin HTML", () => {
    expect(parseHelpMarkdown("Hola **Ana**.\n\n- uno\n- dos\n  sigue\n\n3. tres\n4. cuatro\n## Título")).toEqual([
      { type: "p", inlines: [{ type: "text", text: "Hola " }, { type: "strong", text: "Ana" }, { type: "text", text: "." }] },
      { type: "ul", items: [[{ type: "text", text: "uno" }], [{ type: "text", text: "dos sigue" }]] },
      { type: "ol", start: 3, items: [[{ type: "text", text: "tres" }], [{ type: "text", text: "cuatro" }]] },
      { type: "p", inlines: [{ type: "strong", text: "Título" }] },
    ]);
    // Un ** sin cerrar (a mitad del streaming) queda como texto, y una etiqueta es solo texto.
    expect(parseHelpInline("Ve a **Repo")).toEqual([{ type: "text", text: "Ve a **Repo" }]);
    expect(parseHelpInline("<b>x</b>")).toEqual([{ type: "text", text: "<b>x</b>" }]);
  });

  it("manda turnos alternados que terminan en la pregunta nueva", () => {
    const messages: HelpChatMessage[] = [
      { id: "1", role: "user", content: "¿Uno?" },
      { id: "2", role: "assistant", content: "Respuesta uno", status: "done" },
      { id: "3", role: "user", content: "¿Dos?" },
      { id: "4", role: "assistant", content: "", status: "error", error: "falló" },
      { id: "5", role: "user", content: "¿Dos otra vez?" },
      { id: "6", role: "assistant", content: "A medias", status: "stopped" },
    ];
    expect(historyFor(messages, "¿Tres?")).toEqual([
      { role: "user", content: "¿Uno?" },
      { role: "assistant", content: "Respuesta uno" },
      { role: "user", content: "¿Dos otra vez?" },
      { role: "assistant", content: "A medias" },
      { role: "user", content: "¿Tres?" },
    ]);
  });

  it("ajusta el tamaño del panel a sus límites y a la ventana", () => {
    expect(clampHelpPanelSize({ width: 10, height: 10 })).toEqual(HELP_PANEL_MIN);
    expect(clampHelpPanelSize({ width: 5_000, height: 5_000 })).toEqual(HELP_PANEL_MAX);
    expect(clampHelpPanelSize({ width: 700, height: 900 }, { width: 600, height: 700 })).toEqual({ width: 568, height: 580 });
    expect(clampHelpPanelSize({ width: Number.NaN, height: 500 })).toEqual({ width: 440, height: 500 });
  });
});

describe("Los pedidos al orbe para el chat no viajan al asistente de ayuda", () => {
  it("historyFor salta el pedido y lo que el orbe escribió en el compositor", () => {
    const messages: HelpChatMessage[] = [
      { id: "1", role: "user", content: "¿Dónde están los reportes?" },
      { id: "2", role: "assistant", content: "En Reportes.", status: "done" },
      { id: "3", role: "user", content: "respóndele a Cliente Demo que llega el jueves", composerRequest: true },
      { id: "4", role: "assistant", content: "Listo, la escribí en el campo de respuesta del chat.", status: "done", composer: { warnings: [] } },
    ];
    const history = historyFor(messages, "¿Y cómo escalo?");
    expect(history.map((turn) => turn.content).join(" ")).not.toContain("Cliente Demo");
    expect(history).toEqual([
      { role: "user", content: "¿Dónde están los reportes?" },
      { role: "assistant", content: "En Reportes." },
      { role: "user", content: "¿Y cómo escalo?" },
    ]);
  });
});
