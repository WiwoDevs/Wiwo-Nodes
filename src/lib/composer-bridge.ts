/**
 * Puente entre el orbe (asistente de ayuda) y el compositor del chat abierto (user's request,
 * diciembre 2026: «escribirle al orb para que escriba en el chat… que le responda al cliente sobre
 * su solicitud de tal manera»). El compositor de Mensajes directos, Comentarios o DM WhatsApp se
 * registra aquí mientras se puede escribir; el orbe solo puede leer y reemplazar su texto. Nunca
 * envía: la persona revisa y pulsa Enviar como siempre.
 */
import { useSyncExternalStore } from "react";

export interface ComposerTarget {
  interactionId: string;
  accountId: string;
  /** Nombre del cliente tal como se ve en el chat (solo para mostrarlo; no viaja a la IA). */
  customerName: string;
  getText(): string;
  setText(text: string): void;
  focus(): void;
}

let active: ComposerTarget | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

/** Registra el compositor visible; devuelve la función que lo quita (solo si sigue siendo él). */
export function registerComposer(target: ComposerTarget): () => void {
  active = target;
  emit();
  return () => {
    if (active !== target) return;
    active = null;
    emit();
  };
}

export function activeComposer(): ComposerTarget | null {
  return active;
}

export function useActiveComposer(): ComposerTarget | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => active,
    () => null,
  );
}

const normalize = (text: string) => text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();

/**
 * ¿La persona le pide al orbe escribir o corregir la respuesta del chat, o le hace una pregunta de
 * uso? Mira cómo empieza: «respóndele…», «dile que…», «hazla más corta», «más formal»…
 */
export function isComposerRequest(text: string): boolean {
  const value = normalize(text).replace(/^(por favor|porfa|oye|ya|ok|okay|ahora)[,\s]+/, "");
  if (!value || (value.endsWith("?") && /^(como|donde|que|cuando|por que|puedo|se puede)\b/.test(value))) return false;
  return /^(respondele|responde|respondale|contestale|contesta|contestele|escribele|escribe|escribale|redacta|redactale|dile|digale|pidele|pidale|ofrecele|ofrezcale|agradecele|agradezcale|disculpate|explicale|expliquele|cuentale|cuentele|avisale|aviselo|informale|informele|saludalo|saludala|confirmale|recomiendale|invitalo|invitala|reescribe|reescribela|reescribelo|mejora|mejorala|corrige|corrigela|acorta|acortala|alarga|alargala|resume la respuesta|hazla|hazlo|haz la respuesta|haz una respuesta|cambia la respuesta|cambiala|ponle|agrega|agregale|quita|quitale|traduce|traducela|mas (corta|corto|largo|larga|formal|cercano|cercana|amable|breve|simple|directo|directa|calido|calida|empatico|empatica)|menos (formal|largo|larga))\b/.test(value);
}
