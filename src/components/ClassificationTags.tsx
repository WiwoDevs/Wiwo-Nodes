/**
 * Clasificación de un mensaje del cliente en las listas de Mensajes directos y Comentarios
 * (pedido del usuario, noviembre 2026): crítico, prioridad (Urgente/Alta), «Revisión humana» y el
 * tema del Smart Display (Social, Reclamo, Sensible, General, Positivo, Mención). «Otros» y la
 * prioridad normal no se muestran: solo lo que ayuda a decidir qué atender primero.
 */
import type { Interaction } from "../types";

const THEME_LABEL: Record<NonNullable<Interaction["theme"]>, string | null> = {
  social: "Social",
  reclamo: "Reclamo",
  sensible: "Sensible",
  general: "General",
  positivo: "Positivo",
  menciones: "Mención",
  otros: null,
};

const THEME_HINT: Record<NonNullable<Interaction["theme"]>, string> = {
  social: "Funa, polémica o denuncia pública",
  reclamo: "Reclamo o mensaje negativo",
  sensible: "Legal, pagos, fraude, salud o datos personales",
  general: "Pregunta sobre producto, precio, despacho, tiendas…",
  positivo: "Saludo o agradecimiento",
  menciones: "Mención en historia, reacción o archivo sin texto",
  otros: "",
};

/**
 * Plazo que la IA le prometió al cliente («te contactaremos en 30 minutos»), mientras el caso espera
 * a una persona: cuánto queda o hace cuánto venció (pedido del usuario, diciembre 2026).
 */
export function PromiseTag({ promise, now = Date.now() }: { promise?: Interaction["aiPromise"]; now?: number }) {
  if (!promise) return null;
  const left = Date.parse(promise.dueAt) - now;
  if (!Number.isFinite(left)) return null;
  const minutes = Math.round(Math.abs(left) / 60_000);
  const span = minutes < 60 ? `${minutes} min` : minutes < 48 * 60 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} días`;
  const overdue = left <= 0;
  const title = `La IA le prometió al cliente que una persona lo contactaría en ${promise.label} (vence el ${new Date(promise.dueAt).toLocaleString("es-CL")}).`;
  return (
    <span className={`classification-tag classification-tag--promise${overdue ? " is-overdue" : ""}`} title={title}>
      {overdue ? `Plazo prometido vencido hace ${span}` : `Contacto prometido · vence en ${span}`}
    </span>
  );
}

/** Llegó fuera del horario de atención de la marca (y si el asistente le envió el aviso). */
export function AfterHoursTag({ afterHours }: { afterHours?: Interaction["afterHours"] }) {
  if (!afterHours) return null;
  const title = afterHours.noticeAt
    ? `Llegó fuera del horario de atención. El asistente le envió el aviso de fuera de horario (${new Date(afterHours.noticeAt).toLocaleString("es-CL")}).`
    : afterHours.practiceText
      ? `Llegó fuera del horario de atención. Modo práctica: el asistente habría enviado «${afterHours.practiceText}».`
      : "Llegó fuera del horario de atención de la marca.";
  return <span className="classification-tag classification-tag--after-hours" title={title}>{afterHours.noticeAt ? "Fuera de horario · avisado" : "Fuera de horario"}</span>;
}

export function ClassificationTags({ interaction }: { interaction: Pick<Interaction, "critical" | "criticalReason" | "priority" | "status" | "theme" | "direction"> & { aiPromise?: Interaction["aiPromise"]; afterHours?: Interaction["afterHours"] } }) {
  if (interaction.direction === "outbound") return null;
  const theme = interaction.theme ? THEME_LABEL[interaction.theme] : null;
  const tags = [
    interaction.aiPromise ? <PromiseTag key="promise" promise={interaction.aiPromise} /> : null,
    interaction.critical ? <span key="critical" className="classification-tag classification-tag--critical" title={interaction.criticalReason === "marcado por el equipo" ? "Crítico: una persona del equipo lo marcó a mano" : interaction.criticalReason ? `Crítico: «${interaction.criticalReason}»` : "Crítico: el mensaje tiene una palabra de alerta (demanda, ley, funa, incumplimiento…)"}>Crítico{interaction.criticalReason ? ` · ${interaction.criticalReason}` : ""}</span> : null,
    // «Crítico» ya es lo urgente: no se repite «Urgente».
    !interaction.critical && interaction.priority === "urgent" ? <span key="urgent" className="classification-tag classification-tag--urgent">Urgente</span> : null,
    interaction.priority === "high" ? <span key="high" className="classification-tag classification-tag--high" title="Reclamo o tono negativo">Alta</span> : null,
    interaction.status === "needs_review" ? <span key="review" className="classification-tag classification-tag--review">Revisión humana</span> : null,
    interaction.afterHours ? <AfterHoursTag key="after-hours" afterHours={interaction.afterHours} /> : null,
    theme && interaction.theme ? <span key="theme" className={`classification-tag classification-tag--theme classification-tag--${interaction.theme}`} title={THEME_HINT[interaction.theme]}>{theme}</span> : null,
  ].filter(Boolean);
  if (!tags.length) return null;
  return <span className="classification-tags">{tags}</span>;
}
