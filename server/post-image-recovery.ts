/**
 * Recupera miniaturas de publicaciones cuyo enlace de Meta venció antes de que wiwo.sac guardara
 * su copia (pedido del usuario, diciembre 2026: en Comentarios a DM había publicaciones sin imagen).
 *
 * La analítica de Metricool (solo lectura) lista las publicaciones y los reels de cada red con un
 * enlace fresco a la imagen. Se verificó con Umbro Chile el 1/12/2026:
 * - `GET /v2/analytics/posts/instagram`: `businessId`/`contentId` = el id del post que trae el
 *   inbox, imagen en `imageUrl`.
 * - `GET /v2/analytics/reels/instagram`: igual, con la portada del reel en `imageUrl` (JPG).
 * - `GET /v2/analytics/posts/facebook`: `postId` = `<pageId>_<id>` como en el inbox, imagen en
 *   `picture`.
 * - `GET /v2/analytics/reels/facebook`: `reelId`, portada en `thumbnailUrl`.
 *
 * Cada lista se pide como mucho una vez cada 6 horas por marca, red y período, así que muchas
 * miniaturas vencidas no multiplican las llamadas. Solo se devuelven enlaces que
 * `isCacheableThumbnailUrl` acepta; el registro no guarda enlaces.
 */
import type { MetricoolAccountReference } from "./types.js";
import type { MetricoolGateway } from "./metricool-client.js";
import { isCacheableThumbnailUrl } from "./post-thumbnails.js";

type Network = "instagram" | "facebook";
type Kind = "posts" | "reels";

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 300;
const RECENT_DAYS = 180;
const RETRY_AFTER_FAILURE_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function text(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

/** Ids y enlace de imagen de cada elemento de la respuesta de analítica. */
export function analyticsPostImages(network: Network, kind: Kind, body: unknown): Array<{ ids: string[]; imageUrl: string }> {
  const list = Array.isArray(body) ? body : Array.isArray(record(body)?.data) ? record(body)!.data as unknown[] : [];
  const out: Array<{ ids: string[]; imageUrl: string }> = [];
  for (const item of list) {
    const row = record(item);
    if (!row) continue;
    const imageUrl = text(row.imageUrl) ?? text(row.picture) ?? text(row.thumbnailUrl);
    if (!imageUrl || !isCacheableThumbnailUrl(imageUrl)) continue;
    const ids = new Set<string>();
    for (const key of ["businessId", "contentId", "postId", "reelId", "internalSearchId"]) {
      const value = text(row[key]);
      if (value) ids.add(value);
    }
    // Reels de Facebook: el inbox los nombra `<pageId>_<reelId>`.
    const pageId = text(row.pageId);
    const reelId = text(row.reelId);
    if (network === "facebook" && kind === "reels" && pageId && reelId) ids.add(`${pageId}_${reelId}`);
    if (ids.size) out.push({ ids: [...ids], imageUrl });
  }
  return out;
}

/** El id del inbox coincide con alguno, o termina en `_<id>` (Facebook antepone la página). */
export function matchPostImage(postId: string, entries: Array<{ ids: string[]; imageUrl: string }>): string | undefined {
  for (const entry of entries) if (entry.ids.includes(postId)) return entry.imageUrl;
  for (const entry of entries) if (entry.ids.some((id) => postId.endsWith(`_${id}`) || id.endsWith(`_${postId}`))) return entry.imageUrl;
  return undefined;
}

const metricoolDate = (at: number) => new Date(at).toISOString().slice(0, 19);

export class PostImageRecovery {
  private readonly cache = new Map<string, { at: number; entries: Promise<Array<{ ids: string[]; imageUrl: string }>> }>();

  constructor(
    private readonly gateway: MetricoolGateway,
    private readonly resolveAccount: (brandId: string) => Promise<MetricoolAccountReference | undefined>,
    private readonly now: () => number = Date.now,
    private readonly log?: (event: string, detail: Record<string, unknown>) => void,
  ) {}

  get available(): boolean {
    return typeof this.gateway.listAnalyticsPosts === "function";
  }

  /** Enlace fresco de la imagen de la publicación, o undefined si Metricool no la trae. */
  async find(brandId: string, network: string, postId: string, publishedAt?: string): Promise<string | undefined> {
    if (!this.available || (network !== "instagram" && network !== "facebook")) return undefined;
    const now = this.now();
    const published = publishedAt ? Date.parse(publishedAt) : Number.NaN;
    // Lo reciente se pide una vez por marca (180 días); lo más antiguo, alrededor de su fecha.
    const window = Number.isFinite(published) && published < now - RECENT_DAYS * DAY_MS
      ? { key: new Date(published).toISOString().slice(0, 10), from: published - 3 * DAY_MS, to: published + 3 * DAY_MS }
      : { key: "recent", from: now - RECENT_DAYS * DAY_MS, to: now };
    const entries = await this.entries(brandId, network, window);
    return matchPostImage(postId, entries);
  }

  private entries(brandId: string, network: Network, window: { key: string; from: number; to: number }) {
    const cacheKey = `${brandId}\u0000${network}\u0000${window.key}`;
    const cached = this.cache.get(cacheKey);
    if (cached && this.now() - cached.at < CACHE_TTL_MS) return cached.entries;
    const entries = (async () => {
      const account = await this.resolveAccount(brandId);
      if (!account) return [];
      const out: Array<{ ids: string[]; imageUrl: string }> = [];
      let failed = false;
      for (const kind of ["posts", "reels"] as const) {
        try {
          const body = await this.gateway.listAnalyticsPosts!(account, kind, network, metricoolDate(window.from), metricoolDate(window.to));
          out.push(...analyticsPostImages(network, kind, body));
        } catch (error) {
          failed = true;
          this.log?.("post_image_recovery_failed", { network, kind, reason: error instanceof Error ? error.name : "desconocido" });
        }
      }
      this.log?.("post_image_recovery_listed", { network, items: out.length });
      // Si Metricool falló (p. ej. límite de uso), se reintenta en 10 minutos y no en 6 horas.
      if (failed) {
        const entry = this.cache.get(cacheKey);
        if (entry) entry.at = this.now() - CACHE_TTL_MS + RETRY_AFTER_FAILURE_MS;
      }
      return out;
    })();
    this.cache.set(cacheKey, { at: this.now(), entries });
    if (this.cache.size > MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    return entries;
  }
}
