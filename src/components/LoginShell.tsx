/**
 * Fondo compartido de las pantallas previas a la app (inicio de sesión, verificación): el mismo
 * lienzo de las páginas WiWO (MetriQ), oscuro con el lavado de marca tenue, sin ilustraciones.
 */
import { type CSSProperties, type ReactNode } from "react";
import wiwoSacLogo from "../assets/wiwo-sac-logo.png";
import "@fontsource-variable/outfit";
import "../styles/login.css";

export function LoginShell({ children }: { children: ReactNode }) {
  return (
    <div className="wl-shell" style={{ "--wl-logo-url": `url("${wiwoSacLogo}")` } as CSSProperties}>
      <main className="wl-main">{children}</main>
    </div>
  );
}

export function WiwoSacLogo({ size }: { size: "large" | "small" }) {
  return <span role="img" aria-label="wiwo.sac" className={`wl-logo wl-logo--${size}`} />;
}
