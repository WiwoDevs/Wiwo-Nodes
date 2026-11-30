/**
 * Estilo Navidad de WiwoLab en wiwo.sac: cuándo es temporada y qué decidió cada persona.
 *
 * - La temporada es la misma de WiwoLab (29/11 → 15/12/2026, hora de Santiago, extremos inclusivos),
 *   para que todo el ecosistema WiWO cambie a la vez.
 * - Al entrar en temporada aparece el aviso «Feliz Navidad»: la persona activa el estilo o se queda
 *   con el predeterminado. Se recuerda en este navegador por temporada (otra temporada vuelve a
 *   preguntar) y se puede cambiar cuando quiera con el botón del árbol en la barra superior.
 * - Fuera de temporada no se ve nada ni se pregunta.
 */
import { useCallback, useSyncExternalStore } from "react";

export interface NavidadSeason {
  /** `YYYY-MM-DD`, inclusive desde las 00:00 de Santiago. */
  from: string;
  /** `YYYY-MM-DD`, inclusive hasta las 23:59 de Santiago. */
  to: string;
}

/** Temporadas de Navidad (como DEFAULT_APP_STYLE de WiwoLab). Agregar aquí las de años siguientes. */
export const NAVIDAD_SEASONS: NavidadSeason[] = [
  { from: "2026-11-29", to: "2026-12-15" },
];

export type NavidadDecision = "activate" | "keep-default";

const DECISIONS_KEY = "wiwo-nodes-navidad";
const listeners = new Set<() => void>();
/** Copia en memoria por si el navegador no deja guardar. */
let memoryDecisions: Record<string, NavidadDecision> = {};

/** Fecha de hoy en Santiago como `YYYY-MM-DD` (comparación de texto = cronológica). */
export function santiagoDateKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santiago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** La temporada que contiene `today`, o null. */
export function navidadSeasonFor(today: string, seasons: NavidadSeason[] = NAVIDAD_SEASONS): NavidadSeason | null {
  return seasons.find((season) => season.from <= today && today <= season.to) ?? null;
}

function readDecisions(): Record<string, NavidadDecision> {
  try {
    const raw = window.localStorage.getItem(DECISIONS_KEY);
    const parsed = raw ? JSON.parse(raw) as unknown : {};
    return parsed && typeof parsed === "object" ? parsed as Record<string, NavidadDecision> : {};
  } catch {
    // Sin almacenamiento (modo privado, vistas previas): se pregunta y se recuerda solo en memoria.
    return memoryDecisions;
  }
}


function writeDecision(season: NavidadSeason, decision: NavidadDecision): void {
  const next = { ...readDecisions(), [season.from]: decision };
  memoryDecisions = next;
  try {
    window.localStorage.setItem(DECISIONS_KEY, JSON.stringify(next));
  } catch {
    // Se queda en memoria hasta recargar.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === DECISIONS_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export interface NavidadState {
  /** Hay temporada de Navidad hoy. */
  inSeason: boolean;
  /** La persona activó el estilo (se ven la paleta y la escena). */
  active: boolean;
  /** Todavía no decidió: se muestra el aviso. */
  asking: boolean;
  setDecision: (decision: NavidadDecision) => void;
}

/** Estado del estilo Navidad para esta persona y este navegador. */
export function useNavidad(): NavidadState {
  const season = navidadSeasonFor(santiagoDateKey());
  const seasonFrom = season?.from ?? null;
  const decision = useSyncExternalStore(
    subscribe,
    () => (seasonFrom ? readDecisions()[seasonFrom] ?? null : null),
    () => null,
  );
  const setDecision = useCallback((next: NavidadDecision) => {
    if (seasonFrom) writeDecision({ from: seasonFrom, to: seasonFrom }, next);
  }, [seasonFrom]);
  return {
    inSeason: Boolean(season),
    active: Boolean(season) && decision === "activate",
    asking: Boolean(season) && decision === null,
    setDecision,
  };
}
