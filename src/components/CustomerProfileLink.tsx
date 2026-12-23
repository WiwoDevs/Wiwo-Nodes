import { ArrowSquareOut } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { customerProfileUrl } from "../lib/profile-link";
import type { Interaction } from "../types";

/** Nombre o usuario que abre el perfil de la persona en otra pestaña; sin perfil, solo el texto. */
export function CustomerProfileLink({ interaction, children }: {
  interaction: Pick<Interaction, "platform" | "customerName" | "customerHandle">;
  children: ReactNode;
}) {
  const url = customerProfileUrl(interaction);
  if (!url) return <>{children}</>;
  return (
    <a
      className="customer-profile-link"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
      title="Ver su perfil de Instagram"
    >
      {children}
      <ArrowSquareOut size={13} weight="bold" aria-hidden="true" />
      <span className="sr-only"> (abre su perfil de Instagram en otra pestaña)</span>
    </a>
  );
}
