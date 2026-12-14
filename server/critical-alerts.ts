/**
 * Avisos por correo de casos críticos nuevos (pedido del usuario, diciembre 2026: «configura las
 * notificaciones de alerta», con el correo del VPS). Cada minuto toma los críticos abiertos con la
 * misma regla de la alerta roja y la Bandeja (`openCriticalCases`, palabra gatillo) y escribe a
 * supervisores y admins que ven esa marca, una vez por mensaje.
 *
 * - Un correo por persona y vuelta, con todos los críticos nuevos que ve (nunca uno por mensaje).
 * - Solo mensajes de las últimas 24 h: al encender el correo no se escribe por lo antiguo, que
 *   sigue en la alerta roja.
 * - El correo no lleva el mensaje ni datos del cliente: marca, red, tipo, palabra gatillo y hora.
 * - Quien tiene WhatsApp apagado no recibe críticos de WhatsApp; los clientes ocultos a una
 *   persona tampoco. Se marca enviado en `metricoolRef.criticalEmailedAt`; si el SMTP falla para
 *   todos, se reintenta en la vuelta siguiente.
 * Sin SMTP (`SAC_FLOW_SMTP_URL`) no hace nada.
 */
import type { Mailer } from "./promised-contact-alerts.js";
import type { SacFlowRepository } from "./repository-contract.js";
import type { OpenCriticalCase } from "./smart-display.js";
import type { UserAccessRecord } from "./types.js";

const RECENT_MS = 24 * 60 * 60 * 1000;
const NETWORK_LABEL: Record<string, string> = { instagram: "Instagram", facebook: "Facebook", whatsapp: "WhatsApp", tiktok: "TikTok", linkedin: "LinkedIn", youtube: "YouTube", google: "Google" };
const TYPE_LABEL: Record<string, string> = { dm: "mensaje directo", comment: "comentario", review: "reseña" };

const normalized = (value: string | null | undefined) => (value ?? "").trim().toLocaleLowerCase("es-CL");
const validEmail = (email: string) => /^[^\s@]+@[^\s@]+$/.test(email);

export interface CriticalRecipient {
  email: string;
  /** Marcas que no ve (ocultas para esa persona). */
  hiddenBrandIds: Set<string>;
  whatsapp: boolean;
}

/**
 * Supervisores y admins: el rol asignado en Usuarios y roles o, sin él, el de las listas del
 * servidor (`SAC_FLOW_AUTH_ADMIN_EMAILS` siempre es admin; `SAC_FLOW_AUTH_SUPERVISOR_EMAILS`).
 */
export function criticalRecipients(
  users: UserAccessRecord[],
  serverRoles: { adminEmails?: string[]; supervisorEmails?: string[] } = {},
): CriticalRecipient[] {
  const admins = new Set((serverRoles.adminEmails ?? []).map(normalized));
  const supervisors = new Set((serverRoles.supervisorEmails ?? []).map(normalized));
  const records = new Map(users.map((user) => [normalized(user.email), user]));
  const emails = new Set([...records.keys(), ...admins, ...supervisors]);
  const result: CriticalRecipient[] = [];
  for (const email of emails) {
    if (!validEmail(email)) continue;
    const user = records.get(email);
    const role = admins.has(email) ? "admin" : user?.role ?? (supervisors.has(email) ? "supervisor" : undefined);
    if (role !== "admin" && role !== "supervisor") continue;
    result.push({
      email,
      // Los admins ven todos los clientes.
      hiddenBrandIds: new Set(role === "admin" ? [] : user?.hiddenBrandIds ?? []),
      whatsapp: user?.whatsappEnabled !== false,
    });
  }
  return result;
}

export function criticalEmail(cases: OpenCriticalCase[], appUrl?: string): { subject: string; text: string } {
  const brands = [...new Set(cases.map((item) => item.brandName))];
  const subject = cases.length === 1
    ? `wiwo.sac · Caso crítico: ${cases[0]!.brandName} («${cases[0]!.trigger}»)`
    : `wiwo.sac · ${cases.length} casos críticos nuevos (${brands.slice(0, 3).join(", ")}${brands.length > 3 ? "…" : ""})`;
  const lines = cases.map((item) => {
    const at = new Date(item.createdAt).toLocaleString("es-CL", { timeZone: "America/Santiago", dateStyle: "short", timeStyle: "short" });
    return `• ${item.brandName} · ${NETWORK_LABEL[item.channel] ?? item.channel} · ${TYPE_LABEL[item.type] ?? item.type} · «${item.trigger}» · ${at}`;
  });
  const text = [
    cases.length === 1 ? "Entró un caso crítico que nadie ha respondido todavía:" : "Entraron casos críticos que nadie ha respondido todavía:",
    "",
    ...lines,
    "",
    "Crítico = el mensaje del cliente contiene una palabra gatillo (demanda, Sernac, funa, estafa…).",
    appUrl ? `Revísalos en la alerta roja o en Bandeja SAC → Críticos: ${appUrl}` : "Revísalos en la alerta roja o en Bandeja SAC → Críticos de wiwo.sac.",
  ].join("\n");
  return { subject, text };
}

export interface CriticalAlertsOptions {
  repository: SacFlowRepository;
  /** Críticos abiertos de todas las marcas visibles, con la regla de la alerta roja. */
  loadCases: () => Promise<OpenCriticalCase[]>;
  serverRoles?: { adminEmails?: string[]; supervisorEmails?: string[] };
  mailer?: Mailer;
  appUrl?: string;
  now?: () => number;
  log?: (event: string, detail: Record<string, unknown>) => void;
}

export class CriticalAlerts {
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;
  /** Ya avisados en este proceso (evita releer cada mensaje en cada vuelta). */
  private readonly emailed = new Set<string>();

  constructor(private readonly options: CriticalAlertsOptions) {}

  start(intervalMs = 60_000): void {
    if (this.timer || !this.options.mailer || intervalMs <= 0) return;
    this.timer = setInterval(() => { void this.runOnce().catch(() => undefined); }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async runOnce(): Promise<number> {
    const mailer = this.options.mailer;
    if (!mailer || this.running) return 0;
    this.running = true;
    try {
      const now = this.options.now?.() ?? Date.now();
      const recent = (await this.options.loadCases()).filter((item) => {
        const at = Date.parse(item.createdAt);
        return Number.isFinite(at) && now - at <= RECENT_MS && !this.emailed.has(item.id);
      });
      if (!recent.length) return 0;
      const fresh: OpenCriticalCase[] = [];
      for (const item of recent) {
        const interaction = await this.options.repository.findInteraction(item.id);
        if (interaction && !interaction.metricoolRef?.criticalEmailedAt) fresh.push(item);
      }
      if (!fresh.length) return 0;
      const recipients = criticalRecipients(await this.options.repository.listUserAccess(), this.options.serverRoles);
      let sent = 0;
      const delivered = new Set<string>();
      const attempted = new Set<string>();
      for (const recipient of recipients) {
        const visible = fresh.filter((item) => !recipient.hiddenBrandIds.has(item.brandId) && (recipient.whatsapp || item.channel !== "whatsapp"));
        if (!visible.length) continue;
        visible.forEach((item) => attempted.add(item.id));
        const { subject, text } = criticalEmail(visible, this.options.appUrl);
        try {
          await mailer({ to: recipient.email, subject, text });
          sent += 1;
          visible.forEach((item) => delivered.add(item.id));
        } catch (error) {
          this.options.log?.("critical_email_failed", { reason: error instanceof Error ? error.name : "desconocido" });
        }
      }
      const at = new Date(now).toISOString();
      for (const item of fresh) {
        // Falló el SMTP para todos los que lo ven: se reintenta en la próxima vuelta.
        if (attempted.has(item.id) && !delivered.has(item.id)) continue;
        this.emailed.add(item.id);
        await this.options.repository.updateMessageDetail(item.id, (interaction) => {
          if (interaction.metricoolRef?.criticalEmailedAt) return false;
          interaction.metricoolRef = { ...interaction.metricoolRef, criticalEmailedAt: at };
          return true;
        });
      }
      this.options.log?.("critical_email_sent", { cases: fresh.length, emails: sent });
      return sent;
    } finally {
      this.running = false;
    }
  }
}
