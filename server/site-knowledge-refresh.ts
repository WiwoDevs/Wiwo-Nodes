/**
 * Lectura diaria del sitio de cada marca para el Asistente IA (pedido del usuario, diciembre 2026:
 * «que vaya leyendo las páginas que están puestas ahí, diariamente, a las 23:59»).
 *
 * Cada día a las 23:59 hora de Chile vuelve a leer las direcciones de «Sitio web de la marca» de cada
 * asistente (las mismas reglas de «Leer el sitio con IA»: solo HTTPS público, sin credenciales, hasta
 * 8 páginas) y guarda el resumen en `agent.siteKnowledge`, aparte de «Lo que puede contar»: así nunca
 * borra lo que escribió una persona ni lo que se cargó desde archivos. El asistente usa los dos.
 * Si la lectura falla, conserva el resumen anterior y anota el error. Solo marcas autorizadas para
 * IA (`SAC_FLOW_AI_BRAND_IDS`) y nunca en modo demo. Registra solo eventos y conteos.
 */
import type { AiProvider } from "./ai-provider.js";
import type { SacFlowRepository } from "./repository-contract.js";
import type { BrandAiAgent } from "./types.js";
import { learnFromWebsite, WebsiteKnowledgeError, type FetchFn, type LookupFn } from "./website-knowledge.js";

/** Hora local (Chile) a la que se lee cada día. */
export const SITE_REFRESH_TIME = "23:59";
const TIME_ZONE = "America/Santiago";

/** Las direcciones escritas en «Sitio web de la marca», igual que las arma la web. */
export function siteUrlsOf(agent: Pick<BrandAiAgent, "persona">): string[] {
  return (agent.persona.website ?? "").split(/[\s,]+/).map((item) => item.trim()).filter(Boolean)
    .map((item) => (/^https?:\/\//i.test(item) ? item.replace(/^http:/i, "https:") : `https://${item}`))
    .slice(0, 5);
}

function chileClock(now: Date): { day: string; time: string } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now).map((part) => [part.type, part.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export interface SiteKnowledgeRefreshOptions {
  repository: SacFlowRepository;
  provider: () => AiProvider | undefined;
  brandAllowed: (brandId: string) => boolean;
  fetchImpl?: FetchFn;
  lookup?: LookupFn;
  log?: (event: string, detail: Record<string, string | number | boolean>) => void;
  now?: () => Date;
}

export class SiteKnowledgeRefresher {
  private timer?: NodeJS.Timeout;
  private lastDay?: string;
  private running = false;

  constructor(private readonly options: SiteKnowledgeRefreshOptions) {}

  start(intervalMs = 30_000): void {
    this.stop();
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Lee una vez al día, en el primer tick desde las 23:59 de Chile. */
  async tick(): Promise<number> {
    const { day, time } = chileClock(this.options.now?.() ?? new Date());
    if (time < SITE_REFRESH_TIME || this.lastDay === day || this.running) return 0;
    this.lastDay = day;
    return this.refreshAll();
  }

  /** Vuelve a leer el sitio de cada asistente que tenga direcciones. Devuelve cuántos actualizó. */
  async refreshAll(): Promise<number> {
    const provider = this.options.provider();
    if (!provider || this.running) return 0;
    this.running = true;
    let updated = 0;
    try {
      const catalog = await this.options.repository.snapshotCatalog();
      const visible = new Set(catalog.brands.filter((brand) => brand.active && brand.account.active).map((brand) => brand.id));
      const agents = await this.options.repository.listBrandAiAgents();
      for (const agent of agents) {
        const urls = siteUrlsOf(agent);
        if (!urls.length || !visible.has(agent.brandId) || !this.options.brandAllowed(agent.brandId)) continue;
        const brandName = catalog.brands.find((brand) => brand.id === agent.brandId)?.name ?? agent.brandId;
        const at = new Date().toISOString();
        try {
          const result = await learnFromWebsite({ brandName, urls }, provider, {
            ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
            ...(this.options.lookup ? { lookup: this.options.lookup } : {}),
          });
          await this.save(agent.brandId, {
            text: result.knowledge,
            readAt: at,
            pagesRead: result.pages.filter((page) => page.ok).length,
            pagesTotal: result.pages.length,
          });
          updated += 1;
          this.options.log?.("site_knowledge_refreshed", { brandId: agent.brandId, pages: result.pages.filter((page) => page.ok).length });
        } catch (error) {
          const message = error instanceof WebsiteKnowledgeError ? error.message : "No se pudo leer el sitio.";
          // Conserva el resumen anterior: un sitio caído una noche no deja al asistente sin datos.
          await this.save(agent.brandId, {
            ...(agent.siteKnowledge ?? { text: "", readAt: at, pagesRead: 0, pagesTotal: 0 }),
            error: message,
            failedAt: at,
          });
          this.options.log?.("site_knowledge_failed", { brandId: agent.brandId, code: error instanceof WebsiteKnowledgeError ? error.code : "unknown" });
        }
      }
    } finally {
      this.running = false;
    }
    return updated;
  }

  /** Relee el asistente justo antes de guardar para no pisar cambios hechos mientras se leía. */
  private async save(brandId: string, siteKnowledge: NonNullable<BrandAiAgent["siteKnowledge"]>): Promise<void> {
    const current = (await this.options.repository.listBrandAiAgents()).find((item) => item.brandId === brandId);
    if (!current) return;
    await this.options.repository.saveBrandAiAgent({ ...current, siteKnowledge });
  }
}
