/**
 * «Mis cuentas»: las cuentas que cada persona elige atender (pedido del usuario, diciembre 2026:
 * «yo quiero responder Vans, Converse y stevemadden. Que las selecciono y esas 3 veré, pero también
 * puedo ver las otras, pero que estén separadas»). Ordena y separa las cuentas en los selectores y
 * ofrece el alcance «Mis cuentas» en el Inicio y la Bandeja; nunca cambia permisos ni oculta otras
 * cuentas. Con inicio de sesión se guarda por persona en la base (`PUT /api/me/my-accounts`, revisión
 * de diciembre 2026: antes vivía solo en el navegador) y este almacenamiento local es la copia de
 * trabajo; sin sesión con correo (modo local) queda solo en el navegador.
 */
import { useCallback, useSyncExternalStore } from "react";

const STORAGE_KEY = "wiwo-nodes-my-accounts";
const CHANGE_EVENT = "wiwo-nodes-my-accounts-change";
const EMPTY: string[] = [];

let cachedRaw: string | null = null;
let cachedIds: string[] = EMPTY;

export function parseMyAccounts(raw: string | null): string[] {
  if (!raw) return EMPTY;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return EMPTY;
    return [...new Set(parsed.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 200))].slice(0, 500);
  } catch {
    return EMPTY;
  }
}

export function readMyAccounts(): string[] {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    // Sin almacenamiento: sin cuentas elegidas.
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedIds = parseMyAccounts(raw);
  }
  return cachedIds;
}

let remoteSave: ((ids: string[]) => Promise<unknown>) | undefined;
let savesInFlight = 0;

function sameIds(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((id) => right.includes(id));
}

/**
 * Conecta «Mis cuentas» con lo guardado para la persona. Lo de la base manda; si la persona nunca
 * guardó nada (`remote` ausente) y este navegador tenía una elección, se sube para no perderla.
 */
export function connectMyAccounts(remote: string[] | undefined, save: (ids: string[]) => Promise<unknown>): void {
  remoteSave = save;
  if (savesInFlight) return; // Un guardado en camino es más nuevo que lo que trajo la sesión.
  const local = readMyAccounts();
  if (remote) {
    if (!sameIds(remote, local)) writeLocal(remote);
  } else if (local.length) {
    persist(local);
  }
}

export function disconnectMyAccounts(): void {
  remoteSave = undefined;
}

function persist(ids: string[]): void {
  if (!remoteSave) return;
  savesInFlight += 1;
  void remoteSave(ids).catch(() => undefined).finally(() => { savesInFlight -= 1; });
}

export function writeMyAccounts(ids: string[]): void {
  writeLocal(ids);
  persist([...new Set(ids)]);
}

function writeLocal(ids: string[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...new Set(ids)]));
  } catch {
    // Sin almacenamiento: dura hasta recargar.
    cachedRaw = JSON.stringify([...new Set(ids)]);
    cachedIds = parseMyAccounts(cachedRaw);
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => { if (event.key === STORAGE_KEY) onChange(); };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** Cuentas elegidas por la persona en este navegador, sincronizadas entre componentes y pestañas. */
export function useMyAccounts(): [string[], (ids: string[]) => void] {
  const ids = useSyncExternalStore(subscribe, readMyAccounts, () => EMPTY);
  const set = useCallback((next: string[]) => writeMyAccounts(next), []);
  return [ids, set];
}

/**
 * Valor de «Mis cuentas (N)» en el selector de Mensajes y comentarios y DM WhatsApp (pedido del
 * usuario, diciembre 2026: «cuando se seleccionen varias cuentas, solo aparezcan los chats de esas
 * cuentas unificados»): la lista une los chats y publicaciones de todas las cuentas marcadas.
 */
export const MY_ACCOUNTS_OPTION = "mine";
const MANUAL_MINE_KEY = "wiwo-nodes-manual-mine";

/** Si la persona dejó elegida «Mis cuentas» en Mensajes y comentarios (se recuerda por navegador). */
export function readManualMineChoice(): boolean {
  try { return window.localStorage.getItem(MANUAL_MINE_KEY) === "1"; } catch { return false; }
}

export function writeManualMineChoice(mine: boolean): void {
  try { window.localStorage.setItem(MANUAL_MINE_KEY, mine ? "1" : "0"); } catch { /* sin almacenamiento */ }
}
