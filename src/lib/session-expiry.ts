/**
 * Sesión vencida (revisión de diciembre 2026): cuando la API responde 401 a una llamada de la app,
 * la sesión ya no vale (venció, se cerró en otro lado o el servidor cambió su clave) y la app vuelve
 * a la pantalla de inicio de sesión, en vez de quedar en «Cargando…» o con avisos de error sueltos.
 *
 * Se mira en un solo lugar (envolviendo `fetch`) porque cada sección llama a la API a su manera.
 * No cuentan las rutas de inicio de sesión ni `/api/me`, que ya devuelven 401 a propósito.
 */
const EXEMPT_PATH = /\/api\/(?:auth\/|session$|me$)/;

export function isSessionExpiredResponse(url: string, status: number, base = "http://localhost/"): boolean {
  if (status !== 401) return false;
  let path: string;
  try {
    path = new URL(url, base).pathname;
  } catch {
    return false;
  }
  return path.includes("/api/") && !EXEMPT_PATH.test(path);
}

/** Avisa una sola vez cuando una llamada a la API responde 401. Devuelve cómo dejar de mirar. */
export function watchSessionExpiry(onExpired: () => void): () => void {
  const original = window.fetch;
  let fired = false;
  const wrapped: typeof window.fetch = async (input, init) => {
    const response = await original(input, init);
    if (!fired) {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (isSessionExpiredResponse(url, response.status, window.location.href)) {
        fired = true;
        onExpired();
      }
    }
    return response;
  };
  window.fetch = wrapped;
  return () => {
    if (window.fetch === wrapped) window.fetch = original;
  };
}
