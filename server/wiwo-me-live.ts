/**
 * Reporte a Live de wiwo.me (hub MCP del ecosistema WiWO, pedido del usuario, diciembre 2026; contrato
 * en el docs/MCP_ESTANDAR.md de wiwo.me). Cuando cierra cada día (Santiago), wiwo.sac le cuenta a
 * wiwo.me:
 *
 * - `live_report_progress`: cuántos mensajes de clientes se respondieron ese día, para las metas de
 *   empresa vinculadas a wiwo.sac (clave de fuente `sac.respondidos`). Va con la fecha, así solo cuenta
 *   para las metas cuyo período incluye ese día.
 * - `live_log_activity`: cuántos respondió cada persona del equipo, para que Live sepa que estuvo
 *   activa (sus avisos de inactividad).
 *
 * Solo conteos y correos del equipo: nunca texto, nombres ni datos de clientes. Cada envío lleva un
 * `external_id` estable, así reintentar (o reiniciar el servidor) nunca duplica en wiwo.me. Los
 * registros de planilla, el historial importado de WhatsApp y los clientes ocultos no cuentan.
 *
 * La llave la pega un admin en Configuración → Integraciones → «wiwo.me · Live» (rutas más abajo) y se
 * guarda cifrada; sin llave no se envía nada.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { ApiError } from "./api-error.js";
import type { CredentialVault } from "./credential-vault.js";
import { isAnsweredReceived, santiagoDate } from "./figures.js";
import type { ActorContext, Brand, Interaction, UserAccessRecord, WiwoMeConnection, WiwoMeLastResult } from "./types.js";

const TIME_ZONE = "America/Santiago";
/** Clave con que wiwo.me reconoce las metas que mueve wiwo.sac (la misma en su formulario de metas). */
export const WIWO_ME_SOURCE_KEY = "sac.respondidos";
/** Días cerrados que se revisan en cada vuelta (los ya aplicados, wiwo.me los ignora). */
const LOOKBACK_DAYS = 7;
/** Un día se reporta desde las 02:00 del siguiente: da tiempo a que lleguen las respuestas por Metricool. */
const CLOSE_MARGIN_HOURS = 2;
const REQUEST_TIMEOUT_MS = 10_000;

function santiagoHour(at: number): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, hour: "2-digit", hourCycle: "h23" }).format(new Date(at)));
}

/** Días cerrados por revisar, del más antiguo al más reciente. Ayer solo pasado el margen. */
export function closedDays(now: number, lookback = LOOKBACK_DAYS): string[] {
  const today = santiagoDate(now);
  const days = new Set<string>();
  for (let back = 1; back <= lookback + 1 && days.size < lookback; back += 1) {
    const day = santiagoDate(now - back * 24 * 60 * 60 * 1000);
    if (day !== today) days.add(day);
  }
  const yesterday = santiagoDate(now - 24 * 60 * 60 * 1000);
  if (santiagoHour(now) < CLOSE_MARGIN_HOURS) days.delete(yesterday);
  return [...days].sort();
}

export interface DayReport {
  day: string;
  /** Mensajes de clientes respondidos ese día (por el equipo o el Asistente IA). */
  replied: number;
  /** Respuestas hechas a mano desde wiwo.sac, por correo de la persona. */
  people: Array<{ email: string; replies: number; lastAt: string }>;
}

const normalized = (value: string | null | undefined) => (value ?? "").trim().toLocaleLowerCase("es-CL");

/** Correo de quien respondió: el caso guarda el nombre; solo vale si hay una persona con ese nombre (o correo). */
function emailOf(respondedBy: string, users: UserAccessRecord[]): string | null {
  const wanted = normalized(respondedBy);
  const matches = users.filter((user) => normalized(user.name) === wanted || normalized(user.email) === wanted);
  const email = matches.length === 1 ? normalized(matches[0]!.email) : "";
  return /^[^\s@]+@[^\s@]+$/.test(email) ? email : null;
}

/** Quién respondió a mano desde wiwo.sac: el nombre que guarda la auditoría del envío (`reply_sent`). */
function responderOf(item: Interaction): string | null {
  for (let index = item.audit.length - 1; index >= 0; index -= 1) {
    const entry = item.audit[index]!;
    if (entry.action !== "reply_sent") continue;
    const name = entry.metadata?.["respondedBy"];
    return typeof name === "string" && name.trim() ? name : null;
  }
  return null;
}

export function buildDayReports(
  interactions: Interaction[],
  brands: Pick<Brand, "id" | "active">[],
  users: UserAccessRecord[],
  days: string[],
): DayReport[] {
  const wanted = new Set(days);
  const hidden = new Set(brands.filter((brand) => brand.active === false).map((brand) => brand.id));
  const reports = new Map(days.map((day) => [day, { day, replied: 0, people: new Map<string, { replies: number; lastAt: string }>() }]));
  for (const item of interactions) {
    if (!item.respondedAt || !isAnsweredReceived(item) || hidden.has(item.brandId)) continue;
    const day = santiagoDate(item.respondedAt);
    if (!wanted.has(day)) continue;
    const report = reports.get(day)!;
    report.replied += 1;
    const respondedBy = responderOf(item);
    if (!respondedBy) continue;
    const email = emailOf(respondedBy, users);
    if (!email) continue;
    const person = report.people.get(email) ?? { replies: 0, lastAt: item.respondedAt };
    person.replies += 1;
    if (item.respondedAt > person.lastAt) person.lastAt = item.respondedAt;
    report.people.set(email, person);
  }
  return days.map((day) => {
    const report = reports.get(day)!;
    return {
      day,
      replied: report.replied,
      people: [...report.people.entries()]
        .map(([email, person]) => ({ email, replies: person.replies, lastAt: person.lastAt }))
        .sort((a, b) => a.email.localeCompare(b.email)),
    };
  });
}

/** Lo que wiwo.me no aceptó por la persona (no entró nunca, otra empresa): no se reintenta. */
class WiwoMeToolError extends Error {}
/** La llave no existe o fue revocada en wiwo.me: se deja de enviar y se avisa en Configuración. */
export class WiwoMeKeyError extends Error {}

interface WiwoMeRepository {
  snapshot(): Promise<{ interactions: Interaction[]; brands: Pick<Brand, "id" | "active">[] }>;
  listUserAccess(): Promise<UserAccessRecord[]>;
  getWiwoMeConnection(): Promise<WiwoMeConnection | null>;
  saveWiwoMeConnection(connection: WiwoMeConnection | null): Promise<void>;
  saveWiwoMeResult(connectedAt: string, result: WiwoMeLastResult): Promise<void>;
}

export interface WiwoMeLiveOptions {
  repository: WiwoMeRepository;
  vault: CredentialVault;
  mcpUrl: string;
  fetch?: typeof fetch;
  now?: () => number;
  log?: (event: string, detail: Record<string, unknown>) => void;
}

export interface WiwoMeRunResult {
  days: number;
  progressSent: number;
  activitySent: number;
  skipped: number;
  failed: number;
}

export interface WiwoMeConnectionView {
  keyHint: string;
  connectedBy: string;
  connectedAt: string;
  lastResult: WiwoMeLastResult;
}

export class WiwoMeLiveReporter {
  private timer: ReturnType<typeof setInterval> | undefined;
  private firstRun: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<WiwoMeRunResult> | undefined;
  private requestId = 0;
  /** external_id ya aceptados por wiwo.me con la conexión actual: no se vuelven a mandar. */
  private readonly done = new Set<string>();
  private doneFor = "";

  constructor(private readonly options: WiwoMeLiveOptions) {}

  start(intervalMs = 60 * 60 * 1000): void {
    if (this.timer || intervalMs <= 0) return;
    this.firstRun = setTimeout(() => { void this.runOnce(); }, 30_000);
    this.firstRun.unref?.();
    this.timer = setInterval(() => { void this.runOnce(); }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.firstRun) clearTimeout(this.firstRun);
    if (this.timer) clearInterval(this.timer);
    this.firstRun = undefined;
    this.timer = undefined;
  }

  async view(): Promise<WiwoMeConnectionView | null> {
    const connection = await this.options.repository.getWiwoMeConnection();
    if (!connection) return null;
    const { keyHint, connectedBy, connectedAt, lastResult } = connection;
    return { keyHint, connectedBy, connectedAt, lastResult };
  }

  /** Comprueba la llave con wiwo.me y, solo si es de wiwo.sac, la guarda cifrada. */
  async connect(key: string, connectedBy: string): Promise<void> {
    let who: Record<string, unknown>;
    try {
      who = await this.callTool(key, "wiwo_whoami", {});
    } catch (error) {
      if (error instanceof WiwoMeKeyError) {
        throw new ApiError(422, "WIWO_ME_KEY_INVALID", "wiwo.me no reconoce esa llave. Revisa que la copiaste completa y que no esté revocada.");
      }
      throw new ApiError(502, "WIWO_ME_UNREACHABLE", "No se pudo comprobar la llave con wiwo.me. Inténtalo de nuevo en un momento.");
    }
    if (who["app"] !== "sac") {
      throw new ApiError(422, "WIWO_ME_KEY_OTHER_APP", "Esa llave es de otra app. En wiwo.me, crea una eligiendo «Wiwo SAC».");
    }
    await this.options.repository.saveWiwoMeConnection({
      encryptedKey: this.options.vault.encrypt({ key }),
      keyHint: key.slice(-4),
      connectedBy,
      connectedAt: new Date(this.options.now?.() ?? Date.now()).toISOString(),
      lastResult: {},
    });
    this.options.log?.("wiwo_me_connected", {});
  }

  async disconnect(): Promise<void> {
    await this.options.repository.saveWiwoMeConnection(null);
    this.options.log?.("wiwo_me_disconnected", {});
  }

  private async callTool(key: string, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const doFetch = this.options.fetch ?? fetch;
    this.requestId += 1;
    const response = await doFetch(this.options.mcpUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ jsonrpc: "2.0", id: this.requestId, method: "tools/call", params: { name, arguments: args } }),
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status === 401 || response.status === 403) throw new WiwoMeKeyError("llave rechazada");
    if (!response.ok) throw new Error(`wiwo.me respondió ${response.status}`);
    const body = (await response.json()) as {
      error?: { message?: string };
      result?: { isError?: boolean; structuredContent?: Record<string, unknown> };
    };
    if (body.error) throw new Error("wiwo.me rechazó la llamada");
    if (body.result?.isError) throw new WiwoMeToolError("wiwo.me no aceptó el dato");
    return body.result?.structuredContent ?? {};
  }

  /** Una vuelta a la vez: si ya hay una en curso, devuelve esa. */
  runOnce(): Promise<WiwoMeRunResult> {
    this.running ??= this.run().finally(() => { this.running = undefined; });
    return this.running;
  }

  /** Tras cambiar la llave: espera la vuelta en curso (con la anterior) y hace una nueva. */
  async runFresh(): Promise<WiwoMeRunResult> {
    await this.running;
    return this.runOnce();
  }

  private async run(): Promise<WiwoMeRunResult> {
    const result: WiwoMeRunResult = { days: 0, progressSent: 0, activitySent: 0, skipped: 0, failed: 0 };
    try {
      const connection = await this.options.repository.getWiwoMeConnection();
      if (!connection) return result;
      if (this.doneFor !== connection.connectedAt) {
        this.done.clear();
        this.doneFor = connection.connectedAt;
      }
      const key = this.options.vault.decrypt(connection.encryptedKey)["key"];
      if (typeof key !== "string") throw new Error("llave ilegible");
      const now = this.options.now?.() ?? Date.now();
      const days = closedDays(now);
      result.days = days.length;
      const store = await this.options.repository.snapshot();
      const users = await this.options.repository.listUserAccess();
      const last: WiwoMeLastResult = { ...connection.lastResult, checkedAt: new Date(now).toISOString() };
      delete last.error;
      try {
        for (const report of buildDayReports(store.interactions, store.brands, users, days)) {
          if (report.replied > 0) {
            const goals = await this.sendProgress(key, report, result);
            if (goals !== null) Object.assign(last, { day: report.day, replied: report.replied, goals });
          }
          for (const person of report.people) await this.sendActivity(key, report.day, person, result);
        }
        if (result.failed) last.error = "unreachable";
      } catch (error) {
        if (!(error instanceof WiwoMeKeyError)) throw error;
        result.failed += 1;
        last.error = "invalid_key";
      }
      await this.options.repository.saveWiwoMeResult(connection.connectedAt, last);
      if (result.progressSent || result.activitySent || result.skipped || result.failed) {
        // Solo conteos: nunca la llave, correos ni contenido.
        this.options.log?.("wiwo_me_live_report", { ...result });
      }
      return result;
    } catch (error) {
      this.options.log?.("wiwo_me_live_failed", { reason: error instanceof Error ? error.name : "desconocido" });
      return result;
    }
  }

  /** Metas que recibieron el día, o null si ya estaba enviado o falló. Sin metas se reintenta en la próxima vuelta. */
  private async sendProgress(key: string, report: DayReport, result: WiwoMeRunResult): Promise<number | null> {
    const externalId = `sac:respondidos:${report.day}`;
    const [, month, date] = report.day.split("-");
    const answer = await this.sendOnce(key, externalId, "live_report_progress", {
      source_key: WIWO_ME_SOURCE_KEY,
      mode: "add",
      amount: report.replied,
      date: report.day,
      note: `${report.replied} ${report.replied === 1 ? "mensaje respondido" : "mensajes respondidos"} en wiwo.sac el ${date}/${month}`,
    }, result);
    if (!answer) return null;
    const goals = Array.isArray(answer["metas"]) ? answer["metas"].length : 0;
    if (goals > 0) {
      this.done.add(externalId);
      result.progressSent += 1;
    }
    return goals;
  }

  private async sendActivity(key: string, day: string, person: DayReport["people"][number], result: WiwoMeRunResult): Promise<void> {
    const externalId = `sac:actividad:${day}:${person.email}`;
    const answer = await this.sendOnce(key, externalId, "live_log_activity", {
      email: person.email,
      kind: "sac.respuestas",
      summary: `Respondió ${person.replies} ${person.replies === 1 ? "mensaje" : "mensajes"} en wiwo.sac`,
      value: person.replies,
      occurred_at: person.lastAt,
    }, result);
    if (!answer) return;
    this.done.add(externalId);
    result.activitySent += 1;
  }

  /** Un error de red queda para la próxima vuelta; un rechazo de wiwo.me no se reintenta. */
  private async sendOnce(key: string, externalId: string, name: string, args: Record<string, unknown>, result: WiwoMeRunResult): Promise<Record<string, unknown> | null> {
    if (this.done.has(externalId)) return null;
    try {
      return await this.callTool(key, name, { ...args, external_id: externalId });
    } catch (error) {
      if (error instanceof WiwoMeKeyError) throw error;
      if (error instanceof WiwoMeToolError) {
        this.done.add(externalId);
        result.skipped += 1;
      } else {
        result.failed += 1;
      }
      return null;
    }
  }
}

const connectBody = z.object({
  key: z.string().trim().min(16).max(256).regex(/^wmcp_\S+$/, "La llave de wiwo.me empieza con wmcp_ y no lleva espacios."),
}).strict();

/** `/api/wiwo-me/connection`: ver, conectar y desconectar wiwo.me. Solo admins; la llave nunca vuelve. */
export function registerWiwoMeRoutes(app: FastifyInstance, deps: {
  reporter: WiwoMeLiveReporter;
  demoMode: boolean;
  requireActor: (request: FastifyRequest) => ActorContext;
}): void {
  const { reporter } = deps;
  const requireAdmin = (request: FastifyRequest) => {
    const actor = deps.requireActor(request);
    if (actor.role !== "admin") throw new ApiError(403, "ADMIN_REQUIRED", "Solo un admin puede administrar la conexión con wiwo.me.");
    return actor;
  };
  const answer = async () => ({
    data: { connection: await reporter.view(), demo: deps.demoMode },
    meta: { generatedAt: new Date().toISOString() },
  });

  app.get("/api/wiwo-me/connection", async (request) => {
    requireAdmin(request);
    return answer();
  });

  app.put("/api/wiwo-me/connection", async (request) => {
    const actor = requireAdmin(request);
    const { key } = connectBody.parse(request.body);
    if (deps.demoMode) throw new ApiError(409, "WIWO_ME_DEMO", "En modo demo no se conecta con wiwo.me: los datos son ficticios.");
    await reporter.connect(key, actor.email ?? actor.userId);
    // El primer envío (los últimos 7 días cerrados) sigue de fondo; la pantalla lo va mostrando.
    void reporter.runFresh();
    return answer();
  });

  app.delete("/api/wiwo-me/connection", async (request) => {
    requireAdmin(request);
    await reporter.disconnect();
    return answer();
  });
}
