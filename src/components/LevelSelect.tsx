/**
 * Nivel de un mensaje del cliente puesto a mano (pedido del usuario, diciembre 2026: «los agentes
 * podrían calificar si son críticos o no, cambiar el nivel. Quitarlo»). «Automático» vuelve a la
 * regla (palabras gatillo e IA); Crítico, Alta y Normal ganan sobre ella para todo el equipo.
 */
import type { InteractionLevel } from "../types";

const OPTIONS: Array<{ value: InteractionLevel | "auto"; label: string }> = [
  { value: "auto", label: "Automático" },
  { value: "critical", label: "Crítico" },
  { value: "high", label: "Alta" },
  { value: "normal", label: "Normal" },
];

const LABEL: Record<InteractionLevel, string> = { critical: "Crítico", high: "Alta", normal: "Normal" };

/** Nivel que hoy muestra el mensaje según la regla automática. */
function automaticLevel(detail: { critical?: boolean; priority?: string }): string {
  if (detail.critical) return "Crítico";
  if (detail.priority === "high" || detail.priority === "urgent") return "Alta";
  return "Normal";
}

export function LevelSelect({ detail, disabled, onChange, className }: {
  detail: { id: string; critical?: boolean; priority?: string; levelOverride?: { level: InteractionLevel; by: string; at: string } };
  disabled?: boolean;
  onChange: (level: InteractionLevel | null) => void;
  className?: string;
}) {
  const override = detail.levelOverride;
  const title = override
    ? `Nivel puesto a mano por ${override.by} (${new Date(override.at).toLocaleString("es-CL")}). «Automático» lo devuelve a la regla.`
    : `Nivel automático: ${automaticLevel(detail)} (palabras de alerta e IA). Elige otro para corregirlo para todo el equipo.`;
  return (
    <label className={`level-select${override ? ` level-select--${override.level}` : ""}${className ? ` ${className}` : ""}`} title={title}>
      <span>Nivel</span>
      <select
        value={override?.level ?? "auto"}
        disabled={disabled}
        aria-label="Nivel del mensaje"
        onChange={(event) => {
          const value = event.target.value as InteractionLevel | "auto";
          onChange(value === "auto" ? null : value);
        }}
      >
        {OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.value === "auto" && !override ? `Automático · ${automaticLevel(detail)}` : option.label}
          </option>
        ))}
      </select>
      {override ? <small className="sr-only">{`${LABEL[override.level]}, puesto por ${override.by}`}</small> : null}
    </label>
  );
}
