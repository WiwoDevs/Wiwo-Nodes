/**
 * Atajos de teclado de wiwo.sac (ideas de Vistasocial, diciembre 2026): una sola lista visible con
 * «?» o desde el menú de perfil, y las mismas teclas en el panel del caso y en los chats.
 */

/** Los atajos solo actúan cuando la persona no está escribiendo en un campo. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/** Hay un diálogo modal abierto (confirmación, panel del caso, atajos): los chats no reaccionan. */
export function modalIsOpen(): boolean {
  return typeof document !== "undefined" && Boolean(document.querySelector('[aria-modal="true"]'));
}

export type ShortcutGroup = { title: string; items: Array<{ keys: string[]; label: string }> };

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: "En toda la app",
    items: [
      { keys: ["?"], label: "Ver esta lista de atajos" },
      { keys: ["Ctrl", "J"], label: "Abrir o cerrar el asistente de ayuda" },
    ],
  },
  {
    title: "Mensajes directos, Comentarios y DM WhatsApp",
    items: [
      { keys: ["J"], label: "Siguiente conversación o publicación de la lista" },
      { keys: ["K"], label: "Conversación o publicación anterior" },
      { keys: ["R"], label: "Escribir la respuesta" },
      { keys: ["Ctrl", "Enter"], label: "Enviar la respuesta" },
    ],
  },
  {
    title: "Panel del caso (Bandeja SAC)",
    items: [
      { keys: ["J"], label: "Siguiente caso" },
      { keys: ["K"], label: "Caso anterior" },
      { keys: ["R"], label: "Escribir la respuesta" },
      { keys: ["E"], label: "Escalar el caso" },
      { keys: ["Esc"], label: "Cerrar el panel" },
    ],
  },
];

type Listener = () => void;
const listeners = new Set<Listener>();

export function onOpenShortcuts(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function openShortcuts(): void {
  for (const listener of listeners) listener();
}
