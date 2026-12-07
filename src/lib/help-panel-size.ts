/**
 * Tamaño del panel del asistente (como `dominio/tamano-chat.ts` de WiWO Ops): se agranda arrastrando la
 * esquina de arriba a la izquierda (el panel está anclado abajo a la derecha, sobre el orbe) o con las
 * flechas, y se recuerda por navegador. Tiene techo: un panel que tapa la pantalla dejó de ser flotante.
 */
export interface HelpPanelSize {
  width: number;
  height: number;
}

export const HELP_PANEL_DEFAULT: HelpPanelSize = { width: 440, height: 600 };
export const HELP_PANEL_MIN: HelpPanelSize = { width: 320, height: 380 };
export const HELP_PANEL_MAX: HelpPanelSize = { width: 760, height: 920 };
/** Lo que se mueve la esquina con cada flecha. */
export const HELP_PANEL_STEP = 32;
const STORAGE_KEY = "wiwo-nodes-help-size";

/** Ajusta a los límites y a la ventana (deja el margen del orbe y de los bordes). */
export function clampHelpPanelSize(size: HelpPanelSize, viewport?: { width: number; height: number }): HelpPanelSize {
  const maxWidth = Math.min(HELP_PANEL_MAX.width, viewport ? viewport.width - 32 : HELP_PANEL_MAX.width);
  const maxHeight = Math.min(HELP_PANEL_MAX.height, viewport ? viewport.height - 120 : HELP_PANEL_MAX.height);
  const clamp = (value: number, min: number, max: number) => Math.round(Math.max(min, Math.min(Math.max(min, max), value)));
  return {
    width: clamp(Number.isFinite(size.width) ? size.width : HELP_PANEL_DEFAULT.width, HELP_PANEL_MIN.width, maxWidth),
    height: clamp(Number.isFinite(size.height) ? size.height : HELP_PANEL_DEFAULT.height, HELP_PANEL_MIN.height, maxHeight),
  };
}

export function loadHelpPanelSize(): HelpPanelSize {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null") as Partial<HelpPanelSize> | null;
    if (parsed && typeof parsed.width === "number" && typeof parsed.height === "number") {
      return clampHelpPanelSize({ width: parsed.width, height: parsed.height });
    }
  } catch {
    // Sin almacenamiento se usa el tamaño por defecto.
  }
  return HELP_PANEL_DEFAULT;
}

export function saveHelpPanelSize(size: HelpPanelSize): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(size));
  } catch {
    // Igual queda el tamaño de esta visita.
  }
}
