/**
 * Transcripción de notas de voz con Whisper en el propio VPS (pedido del usuario, diciembre 2026:
 * «Whisper en el VPS», «whisper para transcripción y deepseek para lo otro»). El audio nunca sale
 * del servidor: la API se lo pasa al contenedor `whisper` (whisper/server.py) por la red interna.
 *
 * Cada `intervalMs` busca mensajes entrantes de los últimos 7 días con un audio sin transcribir:
 * - WhatsApp (Baileys y WiWO Talk): el archivo que la API ya guardó (`whatsapp.media`, tipo audio).
 * - Instagram y Facebook: el adjunto que trae Metricool (`contentContext.mediaUrls`), descargado
 *   solo desde las CDNs de Meta, sin credenciales; si no es audio, se ignora.
 * Guarda el texto en `metricoolRef.voiceTranscript` con `updateMessageDetail` (no cambia la
 * versión del caso ni su estado). Los más nuevos primero, pocos por vuelta, uno a la vez.
 * Nunca registra el texto, el audio ni enlaces: solo conteos y motivos.
 */
import type { SacFlowRepository } from "./repository-contract.js";
import type { Interaction } from "./types.js";
import { isImportedHistory } from "./types.js";
import type { VoiceTranscript } from "./voice-transcript.js";

export interface TranscriptionResult {
  text: string;
  language?: string;
  seconds?: number;
}

export type Transcriber = (audio: Buffer, mimeType: string) => Promise<TranscriptionResult>;

export class TranscriptionError extends Error {
  constructor(readonly reason: string, readonly retryable: boolean) {
    super(reason);
    this.name = "TranscriptionError";
  }
}

/** Cliente del servicio Whisper interno. */
export function createWhisperTranscriber(baseUrl: string, key?: string, fetcher: typeof fetch = fetch): Transcriber {
  const url = `${baseUrl.replace(/\/+$/, "")}/transcribe`;
  return async (audio, mimeType) => {
    let response: Response;
    try {
      response = await fetcher(url, {
        method: "POST",
        headers: { "Content-Type": mimeType || "application/octet-stream", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        body: new Uint8Array(audio),
        signal: AbortSignal.timeout(5 * 60_000),
      });
    } catch {
      throw new TranscriptionError("whisper_unreachable", true);
    }
    if (response.status === 413 || response.status === 422) throw new TranscriptionError(response.status === 413 ? "too_long" : "unreadable", false);
    if (!response.ok) throw new TranscriptionError(`whisper_${response.status}`, true);
    const body = await response.json() as Partial<TranscriptionResult>;
    return {
      text: typeof body.text === "string" ? body.text.trim() : "",
      ...(typeof body.language === "string" ? { language: body.language } : {}),
      ...(typeof body.seconds === "number" ? { seconds: body.seconds } : {}),
    };
  };
}

const MAX_AUDIO_BYTES = 16 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
const RECENT_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 3;
/** Adjuntos de Instagram y Facebook: solo desde las CDNs de Meta. */
const META_HOST_SUFFIXES = [".fbsbx.com", ".cdninstagram.com", ".fbcdn.net"];

function allowedMetaUrl(value: string): URL | undefined {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return undefined;
    const host = url.hostname.toLowerCase();
    return META_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix)) ? url : undefined;
  } catch {
    return undefined;
  }
}

/** Tipo de audio por sus primeros bytes (Meta a veces lo sirve como octet-stream o video/mp4). */
/** Tipos de pista de un MP4 (`soun`, `vide`…), leídos de sus cajas `hdlr`. */
function mp4TrackKinds(data: Buffer): Set<string> {
  const kinds = new Set<string>();
  for (let index = data.indexOf("hdlr"); index >= 0 && index + 16 <= data.length; index = data.indexOf("hdlr", index + 4)) {
    kinds.add(data.subarray(index + 12, index + 16).toString("latin1"));
  }
  return kinds;
}

export function sniffAudio(data: Buffer): string | undefined {
  const starts = (...bytes: number[]) => bytes.every((byte, index) => data[index] === byte);
  if (starts(0x4f, 0x67, 0x67, 0x53)) return "audio/ogg";
  if (starts(0x49, 0x44, 0x33) || (data[0] === 0xff && ((data[1] ?? 0) & 0xe0) === 0xe0)) return "audio/mpeg";
  if (starts(0x52, 0x49, 0x46, 0x46) && data.subarray(8, 12).toString("latin1") === "WAVE") return "audio/wav";
  if (starts(0x1a, 0x45, 0xdf, 0xa3)) return "audio/webm";
  if (data.subarray(4, 8).toString("latin1") === "ftyp") {
    const brand = data.subarray(8, 12).toString("latin1");
    if (/^M4A|^M4B/.test(brand)) return "audio/mp4";
    // Instagram manda las notas de voz como `video/mp4` con marca genérica (isom): se reconocen
    // por sus pistas (solo sonido, ninguna de video). Un video real no se transcribe.
    const tracks = mp4TrackKinds(data);
    return tracks.has("soun") && !tracks.has("vide") ? "audio/mp4" : undefined;
  }
  return undefined;
}

async function readLimited(response: Response): Promise<Buffer | undefined> {
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > MAX_AUDIO_BYTES) return undefined;
  const data = Buffer.from(await response.arrayBuffer());
  return data.length > MAX_AUDIO_BYTES ? undefined : data;
}

/** Descarga un adjunto de Meta siguiendo redirecciones solo dentro de sus CDNs. */
async function fetchMetaAttachment(rawUrl: string, fetcher: typeof fetch): Promise<{ data: Buffer; mimeType: string } | undefined> {
  let url = allowedMetaUrl(rawUrl);
  for (let hop = 0; url && hop < 3; hop += 1) {
    const response = await fetcher(url, { redirect: "manual", credentials: "omit", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (response.status >= 300 && response.status < 400) {
      const next = response.headers.get("location");
      url = next ? allowedMetaUrl(new URL(next, url).toString()) : undefined;
      continue;
    }
    if (!response.ok) return undefined;
    const type = (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    // Imágenes y videos se descartan sin leerlos enteros.
    if (type.startsWith("image/") || (type.startsWith("video/") && type !== "video/mp4")) return undefined;
    const data = await readLimited(response);
    if (!data) return undefined;
    const sniffed = sniffAudio(data);
    if (type.startsWith("audio/")) return { data, mimeType: sniffed ?? type };
    return sniffed ? { data, mimeType: sniffed } : undefined;
  }
  return undefined;
}

function isAudioCandidate(interaction: Interaction, now: number): boolean {
  if (interaction.direction !== "inbound" || interaction.source === "planilla" || isImportedHistory(interaction)) return false;
  const created = Date.parse(interaction.createdAt);
  if (!Number.isFinite(created) || now - created > RECENT_MS) return false;
  const previous = interaction.metricoolRef?.voiceTranscript;
  if (previous?.status === "done" || (previous?.attempts ?? 0) >= MAX_ATTEMPTS) return false;
  if (interaction.metricoolRef?.whatsapp?.media?.kind === "audio") return true;
  const context = interaction.metricoolRef?.contentContext;
  return (interaction.channel === "instagram" || interaction.channel === "facebook")
    && interaction.type === "dm"
    && context?.kind === "attachment"
    && Boolean(context.mediaUrls?.some((url) => allowedMetaUrl(url)));
}

export interface TranscriptionRunnerOptions {
  repository: SacFlowRepository;
  transcriber?: Transcriber;
  fetcher?: typeof fetch;
  now?: () => number;
  /** Mensajes por vuelta (uno a la vez). */
  batchSize?: number;
  log?: (event: string, detail: Record<string, unknown>) => void;
}

export class TranscriptionRunner {
  private unreachable = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;
  /** Adjuntos de Meta que resultaron no ser audio (fotos, videos): no se vuelven a descargar. */
  private readonly notAudio = new Set<string>();

  constructor(private readonly options: TranscriptionRunnerOptions) {}

  get enabled(): boolean {
    return Boolean(this.options.transcriber);
  }

  start(intervalMs = 30_000): void {
    if (this.timer || !this.options.transcriber || intervalMs <= 0) return;
    this.timer = setInterval(() => { void this.runOnce().catch(() => undefined); }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private async audioFor(interaction: Interaction): Promise<{ data: Buffer; mimeType: string } | undefined> {
    const media = interaction.metricoolRef?.whatsapp?.media;
    if (media?.kind === "audio") {
      const stored = await this.options.repository.getWhatsAppMedia(media.key);
      return stored ? { data: stored.data, mimeType: stored.mimeType } : undefined;
    }
    for (const url of interaction.metricoolRef?.contentContext?.mediaUrls ?? []) {
      const audio = await fetchMetaAttachment(url, this.options.fetcher ?? fetch).catch(() => undefined);
      if (audio) return audio;
    }
    return undefined;
  }

  async runOnce(): Promise<number> {
    const transcriber = this.options.transcriber;
    if (!transcriber || this.running) return 0;
    this.running = true;
    let done = 0;
    try {
      const now = this.options.now?.() ?? Date.now();
      const candidates = (await this.options.repository.listInteractions({ from: new Date(now - RECENT_MS).toISOString() }))
        .filter((interaction) => !this.notAudio.has(interaction.id) && isAudioCandidate(interaction, now))
        .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
        .slice(0, this.options.batchSize ?? 5);
      for (const interaction of candidates) {
        const audio = await this.audioFor(interaction);
        if (!audio) {
          // WhatsApp sin archivo guardado todavía: se reintenta; un adjunto de Meta que no es audio, no.
          if (!interaction.metricoolRef?.whatsapp) this.notAudio.add(interaction.id);
          continue;
        }
        let result: VoiceTranscript;
        try {
          const transcript = await transcriber(audio.data, audio.mimeType);
          this.unreachable = false;
          result = {
            status: "done",
            text: transcript.text,
            at: new Date(this.options.now?.() ?? Date.now()).toISOString(),
            ...(transcript.language ? { language: transcript.language } : {}),
            ...(transcript.seconds !== undefined ? { seconds: transcript.seconds } : {}),
          };
        } catch (error) {
          const reason = error instanceof TranscriptionError ? error.reason : "error";
          // Whisper caído: no gasta intentos, se reintenta en la próxima vuelta y se avisa una sola vez.
          if (reason === "whisper_unreachable") {
            if (!this.unreachable) this.options.log?.("voice_transcription_failed", { reason });
            this.unreachable = true;
            break;
          }
          this.unreachable = false;
          this.options.log?.("voice_transcription_failed", { reason });
          const attempts = (interaction.metricoolRef?.voiceTranscript?.attempts ?? 0) + 1;
          result = { status: "failed", at: new Date(now).toISOString(), attempts: error instanceof TranscriptionError && !error.retryable ? MAX_ATTEMPTS : attempts };
        }
        await this.options.repository.updateMessageDetail(interaction.id, (item) => {
          if (item.metricoolRef?.voiceTranscript?.status === "done") return false;
          item.metricoolRef = { ...item.metricoolRef, voiceTranscript: result };
          return true;
        });
        if (result.status === "done") done += 1;
      }
      if (done) this.options.log?.("voice_transcribed", { count: done });
      return done;
    } finally {
      this.running = false;
    }
  }
}
