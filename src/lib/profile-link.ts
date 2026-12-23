/**
 * Enlace al perfil público de quien escribe (pedido del usuario, diciembre 2026). Solo Instagram:
 * Metricool trae el usuario. En Facebook llega un id interno que no abre el perfil, y WhatsApp
 * abriría el WhatsApp personal de quien atiende.
 */
import type { Interaction } from "../types";

export function customerProfileUrl(
  item: Pick<Interaction, "platform" | "customerName" | "customerHandle">,
): string | undefined {
  if (item.platform !== "instagram") return undefined;
  // El usuario llega en el handle o, cuando el handle es un id numérico, en el nombre.
  for (const value of [item.customerHandle, item.customerName]) {
    const username = (value ?? "").trim().replace(/^@/, "");
    if (/^[A-Za-z0-9._]{1,30}$/.test(username) && !/^\d+$/.test(username) && username.toLowerCase() !== "usuario") {
      return `https://www.instagram.com/${username}/`;
    }
  }
  return undefined;
}
