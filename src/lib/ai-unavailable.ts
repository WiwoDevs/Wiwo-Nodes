import type { AiAvailability } from "./api";

/** Por qué la IA no puede leer ni escribir los casos de esta cuenta, en palabras simples; undefined si puede. */
export function aiUnavailableReason(availability: AiAvailability | null, accountId: string): string | undefined {
  if (!availability) return undefined;
  if (availability.reason === "disabled") return "La IA está apagada en este servidor.";
  if (availability.reason === "missing_api_key") return "Falta la clave del proveedor de IA en el servidor.";
  if (availability.reason === "no_brands") return "Esta marca no está autorizada para usar la IA.";
  if (!availability.replyDrafts) return "Tu rol no puede usar la IA en los casos.";
  if (!availability.accountIds.includes(accountId)) return "Esta marca no está autorizada para usar la IA.";
  return undefined;
}
