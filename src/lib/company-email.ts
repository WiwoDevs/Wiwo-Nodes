/**
 * Dominios de correo de la empresa. Dar acceso a otro dominio (p. ej. un Gmail personal) pide
 * confirmar en Usuarios y roles (pedido del usuario, diciembre 2026). Es un aviso, no un bloqueo:
 * quien decide el acceso sigue siendo el rol asignado (server/identity.ts).
 */
export const COMPANY_EMAIL_DOMAINS = ["wiwo.me", "mgcglobalgroup.com"] as const;

/** true si el correo no es de la empresa ni de los dominios autorizados en el servidor. */
export function isExternalEmail(email: string, allowedDomains: readonly string[] = []): boolean {
  const domain = email.trim().toLowerCase().split("@").pop() ?? "";
  return ![...COMPANY_EMAIL_DOMAINS, ...allowedDomains.map((item) => item.toLowerCase())].includes(domain);
}
