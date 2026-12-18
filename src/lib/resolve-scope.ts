import type { Interaction } from "../types";

/**
 * Qué cierra «Resolver» (server/conversation-resolve.ts): toda la conversación de esa persona en
 * mensajes directos y reseñas, y sus comentarios abiertos en esa publicación. Lo que escriba
 * después entra como un caso nuevo, salvo un agradecimiento poco después del cierre.
 */
export function resolveScopeHint(interaction: Pick<Interaction, "kind">): string {
  const scope = interaction.kind === "comment"
    ? "Resuelve todos los comentarios abiertos de esta persona en esta publicación."
    : "Resuelve todos los mensajes abiertos de esta conversación.";
  return `${scope} Si vuelve a escribir, entra como un caso nuevo; un «gracias» u «ok» poco después no abre trabajo.`;
}
