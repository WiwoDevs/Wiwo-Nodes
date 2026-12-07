/**
 * Foto de perfil de la cuenta de Google de quien inició sesión (pedido del usuario, diciembre
 * 2026). Google la entrega en el id_token (`picture`, alcance `profile`) como un enlace de
 * `*.googleusercontent.com`; se guarda en la cookie de sesión firmada y el navegador nunca recibe
 * ese enlace: la pide a `GET /api/me/picture`, que la descarga de Google y la sirve desde aquí,
 * con una copia en memoria por persona.
 *
 * Solo HTTPS, solo hosts de googleusercontent.com, sin credenciales, sin seguir redirecciones,
 * solo imágenes reconocibles por sus bytes, como mucho 1 MB y 8 s.
 */
import { sniffImageType } from "./post-thumbnails.js";

const MAX_BYTES = 1024 * 1024;
const TIMEOUT_MS = 8_000;
const CACHE_TTL_MS = 12 * 60 * 60_000;
const FAILURE_TTL_MS = 10 * 60_000;
const MAX_ENTRIES = 500;

/** Enlace de foto de Google aceptable: https y host de googleusercontent.com, sin usuario ni clave. */
export function isGooglePictureUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 1024) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    return url.hostname === "googleusercontent.com" || url.hostname.endsWith(".googleusercontent.com");
  } catch {
    return false;
  }
}

/** Pide la foto a 128 px (suficiente para el avatar de 32 px en pantallas 2x y 3x). */
export function sizedGooglePictureUrl(value: string): string {
  return /=s\d+(-c)?$/.test(value) ? value.replace(/=s\d+(-c)?$/, "=s128-c") : value;
}

export interface GooglePicture {
  data: Buffer;
  contentType: string;
}

type Entry = { url: string; at: number; picture: GooglePicture | null };
type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export function createGooglePictureCache(fetcher: Fetcher = fetch) {
  const cache = new Map<string, Entry>();

  async function download(url: string): Promise<GooglePicture | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetcher(sizedGooglePictureUrl(url), {
        redirect: "error",
        credentials: "omit",
        signal: controller.signal,
        headers: { accept: "image/*" },
      });
      if (!response.ok) return null;
      const declared = Number(response.headers.get("content-length") ?? 0);
      if (declared > MAX_BYTES) return null;
      const data = Buffer.from(await response.arrayBuffer());
      if (!data.length || data.length > MAX_BYTES) return null;
      const contentType = sniffImageType(data);
      return contentType ? { data, contentType } : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    /** La foto de esa persona, o null si no se pudo obtener (se reintenta a los 10 minutos). */
    async get(userId: string, url: string): Promise<GooglePicture | null> {
      if (!isGooglePictureUrl(url)) return null;
      const now = Date.now();
      const hit = cache.get(userId);
      if (hit && hit.url === url && now - hit.at < (hit.picture ? CACHE_TTL_MS : FAILURE_TTL_MS)) return hit.picture;
      const picture = await download(url);
      cache.delete(userId);
      if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
      cache.set(userId, { url, at: now, picture });
      return picture;
    },
  };
}
