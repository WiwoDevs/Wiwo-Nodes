/**
 * Texto de las notas de voz (pedido del usuario, diciembre 2026: «Whisper en el VPS»; Whisper
 * transcribe y DeepSeek sigue con todo lo demás). La transcripción vive en
 * `metricoolRef.voiceTranscript` y nunca reemplaza el texto que trajo la red (`text`), para que la
 * deduplicación y los Reportes no cambien. Quien necesita leer lo que dijo el cliente (palabras
 * gatillo, temas, IA de sugerencias, Asistente IA, clasificación en sombra) usa `messageText`.
 */
import type { Interaction } from "./types.js";

export interface VoiceTranscript {
  status: "done" | "failed";
  /** Solo con `done`. */
  text?: string;
  at: string;
  language?: string;
  seconds?: number;
  attempts?: number;
}

/** Textos que la red pone cuando el mensaje es solo un archivo (no los escribió el cliente). */
const PLACEHOLDER = /^(?:\[(?:audio|archivo adjunto|nota de voz)\]|archivo adjunto|\d+ archivos adjuntos|contenido no disponible.*)$/iu;

export function voiceTranscriptOf(interaction: Pick<Interaction, "metricoolRef">): string | undefined {
  const transcript = interaction.metricoolRef?.voiceTranscript;
  return transcript?.status === "done" && transcript.text?.trim() ? transcript.text.trim() : undefined;
}

/** Lo que dijo el cliente: su texto y, si mandó una nota de voz, lo que se transcribió. */
export function messageText(interaction: Pick<Interaction, "text" | "metricoolRef">): string {
  const transcript = voiceTranscriptOf(interaction);
  const text = interaction.text ?? "";
  if (!transcript) return text;
  if (!text.trim() || PLACEHOLDER.test(text.trim())) return `Nota de voz: «${transcript}»`;
  return `${text}\nNota de voz: «${transcript}»`;
}

/** Igual que `messageText`, sin la etiqueta: para las reglas (palabras gatillo, temas, reclamos). */
export function ruleText(interaction: Pick<Interaction, "text" | "metricoolRef">): string {
  const transcript = voiceTranscriptOf(interaction);
  const text = interaction.text ?? "";
  if (!transcript) return text;
  if (!text.trim() || PLACEHOLDER.test(text.trim())) return transcript;
  return `${text}\n${transcript}`;
}
