/**
 * Notas de voz con Whisper en el VPS (pedido del usuario, diciembre 2026): se transcriben, se
 * guardan sin tocar el texto original ni la versión del caso, y las reglas y la IA las leen.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type SacFlowApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { criticalReasonOf, themeOf } from "../../server/smart-display.js";
import { createWhisperTranscriber, sniffAudio, type Transcriber } from "../../server/transcription.js";
import { messageText, ruleText } from "../../server/voice-transcript.js";
import { classifierPayload } from "../../server/ai-classifier.js";
import { needsShadowTriage } from "../../server/ai-shadow-triage.js";
import type { Interaction } from "../../server/types.js";

const apps: SacFlowApp[] = [];
const directories: string[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const OGG = Buffer.concat([Buffer.from("OggS"), Buffer.alloc(60)]);
const M4A = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from("ftypM4A "), Buffer.alloc(40)]);
const MP4_VIDEO = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from("ftypisom"), Buffer.alloc(40)]);

function withTranscript(text: string, transcript: string): Pick<Interaction, "text" | "metricoolRef"> {
  return { text, metricoolRef: { voiceTranscript: { status: "done", text: transcript, at: "2026-12-14T12:00:00.000Z" } } };
}

describe("texto de la nota de voz", () => {
  it("reemplaza el marcador y se suma al texto escrito", () => {
    expect(messageText(withTranscript("[Audio]", "quiero saber el precio"))).toBe("Nota de voz: «quiero saber el precio»");
    expect(messageText(withTranscript("Hola", "quiero saber el precio"))).toBe("Hola\nNota de voz: «quiero saber el precio»");
    expect(ruleText(withTranscript("Archivo adjunto", "los voy a demandar"))).toBe("los voy a demandar");
    expect(messageText({ text: "[Audio]" })).toBe("[Audio]");
  });

  it("las palabras gatillo y los temas leen lo que dijo", () => {
    const base = { direction: "inbound", status: "pending", category: "sin_clasificar", sentiment: "neutral" } as const;
    const spoken = { ...base, ...withTranscript("[Audio]", "voy a ir al Sernac por esto") };
    expect(criticalReasonOf(spoken)).toBeTruthy();
    expect(themeOf(spoken)).toBe("sensible");
    expect(criticalReasonOf({ ...base, text: "[Audio]" })).toBeUndefined();
  });

  it("la IA en sombra la vuelve a clasificar con el texto", () => {
    const item = {
      id: "x", direction: "inbound", source: "metricool", channel: "whatsapp", type: "dm", text: "[Audio]",
      aiTriage: { clasificadoEn: "2026-12-14T11:00:00.000Z" },
      metricoolRef: { voiceTranscript: { status: "done", text: "necesito una devolución", at: "2026-12-14T12:00:00.000Z" } },
    } as unknown as Interaction;
    expect(needsShadowTriage(item)).toBe(true);
    expect(classifierPayload(item).texto).toContain("necesito una devolución");
  });

  it("reconoce audio por sus bytes y descarta videos", () => {
    expect(sniffAudio(OGG)).toBe("audio/ogg");
    expect(sniffAudio(M4A)).toBe("audio/mp4");
    expect(sniffAudio(MP4_VIDEO)).toBeUndefined();
    // Instagram manda las notas de voz como video/mp4 «isom» con una sola pista de sonido.
    const handler = (kind: string) => Buffer.concat([Buffer.from("hdlr"), Buffer.alloc(8), Buffer.from(kind), Buffer.alloc(12)]);
    expect(sniffAudio(Buffer.concat([MP4_VIDEO, handler("soun")]))).toBe("audio/mp4");
    expect(sniffAudio(Buffer.concat([MP4_VIDEO, handler("vide"), handler("soun")]))).toBeUndefined();
  });
});

describe("cliente de Whisper", () => {
  it("envía los bytes con la clave y lee el texto", async () => {
    let seen: { url: string; auth?: string; type?: string; size?: number } | undefined;
    const fetcher = (async (url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      seen = { url, auth: headers.Authorization, type: headers["Content-Type"], size: (init.body as Uint8Array).length };
      return new Response(JSON.stringify({ text: " hola ", language: "es", seconds: 3.2 }), { status: 200 });
    }) as unknown as typeof fetch;
    const transcribe = createWhisperTranscriber("http://whisper:9000/", "clave", fetcher);
    await expect(transcribe(OGG, "audio/ogg")).resolves.toEqual({ text: "hola", language: "es", seconds: 3.2 });
    expect(seen).toEqual({ url: "http://whisper:9000/transcribe", auth: "Bearer clave", type: "audio/ogg", size: OGG.length });
  });
});

describe("proceso de transcripción", () => {
  it("transcribe el audio de WhatsApp una vez, sin cambiar la versión ni el texto", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "sac-flow-voice-"));
    directories.push(directory);
    const calls: string[] = [];
    const transcriber: Transcriber = async (audio, mime) => { calls.push(mime); return { text: "quiero cambiar mi pedido", language: "es", seconds: 4 }; };
    const app = await buildApp({
      config: loadConfig({
        METRICOOL_MODE: "demo",
        SAC_FLOW_DATA_FILE: path.join(directory, "store.json"),
        SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY: "test-automation-credentials-key-32-chars",
      }, directory),
      transcriber,
    });
    apps.push(app);
    const repository = app.sacFlow.repository;
    const target = (await repository.snapshot()).interactions.find((item) => item.direction === "inbound" && item.status === "pending")!;
    const key = "a".repeat(64);
    await repository.saveWhatsAppMedia({ key, brandId: target.brandId, mimeType: "audio/ogg", data: OGG, size: OGG.length, createdAt: new Date().toISOString() } as never);
    await repository.mutate((store) => {
      const item = store.interactions.find((entry) => entry.id === target.id)!;
      item.channel = "whatsapp";
      item.text = "[Audio]";
      item.createdAt = new Date().toISOString();
      item.metricoolRef = { ...item.metricoolRef, whatsapp: { lineId: "l", chatId: "c", messageId: "m", media: { key, mimeType: "audio/ogg", kind: "audio", size: OGG.length } } };
    });
    const before = (await repository.findInteraction(target.id))!;

    expect(await app.sacFlow.transcription!.runOnce()).toBe(1);
    const after = (await repository.findInteraction(target.id))!;
    expect(after.metricoolRef?.voiceTranscript).toMatchObject({ status: "done", text: "quiero cambiar mi pedido", language: "es" });
    expect(after.text).toBe("[Audio]");
    expect(after.version).toBe(before.version);
    expect(calls).toEqual(["audio/ogg"]);

    expect(await app.sacFlow.transcription!.runOnce()).toBe(0);
    expect(calls).toHaveLength(1);
  });
});
