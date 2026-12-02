/**
 * Avisos por correo del plazo prometido por la IA (pedido del usuario, diciembre 2026). Cada minuto
 * busca casos abiertos cuyo plazo ya venció y que nadie del equipo respondió, y escribe una vez al
 * responsable del caso y a los supervisores que ven la marca. La campana y la Bandeja lo muestran
 * aparte, en el navegador (aiPromise en las interacciones públicas).
 *
 * El correo no lleva el mensaje del cliente ni sus datos: solo marca, red, plazo prometido y el
 * enlace a wiwo.sac. Sin SMTP configurado (SAC_FLOW_SMTP_URL) no hace nada.
 */
import nodemailer from "nodemailer";
import { PROMISE_OPEN_STATUSES } from "./promised-contact.js";
import type { SacFlowRepository } from "./repository-contract.js";
import type { Interaction, UserAccessRecord } from "./types.js";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

export type Mailer = (message: MailMessage) => Promise<void>;

export function createSmtpMailer(smtpUrl: string, from: string): Mailer {
  const transport = nodemailer.createTransport(smtpUrl);
  return async (message) => {
    await transport.sendMail({ from, to: message.to, subject: message.subject, text: message.text });
  };
}

/** Solo plazos vencidos hace menos de esto: al encender el correo no se escribe por casos viejos. */
const MAX_LATE_MS = 3 * 24 * 60 * 60 * 1000;
const NETWORK_LABEL: Record<string, string> = { instagram: "Instagram", facebook: "Facebook", whatsapp: "WhatsApp", tiktok: "TikTok", linkedin: "LinkedIn" };

const normalized = (value: string | null | undefined) => (value ?? "").trim().toLocaleLowerCase("es-CL");

/**
 * Responsable del caso y supervisores que ven la marca (sin la marca oculta para ellos). El
 * responsable se reconoce por su nombre o correo en Usuarios y roles (el caso guarda el nombre).
 */
export function promiseRecipients(interaction: Interaction, users: UserAccessRecord[]): string[] {
  const emails = new Set<string>();
  const owner = interaction.assignedTo?.displayName;
  if (owner) {
    const matches = users.filter((user) => normalized(user.name) === normalized(owner) || normalized(user.email) === normalized(owner));
    if (matches.length === 1) emails.add(normalized(matches[0]!.email));
  }
  for (const user of users) {
    if (user.role !== "supervisor") continue;
    if (user.hiddenBrandIds?.includes(interaction.brandId)) continue;
    emails.add(normalized(user.email));
  }
  return [...emails].filter((email) => /^[^\s@]+@[^\s@]+$/.test(email));
}

export interface PromisedContactAlertsOptions {
  repository: SacFlowRepository;
  mailer?: Mailer;
  appUrl?: string;
  now?: () => number;
  log?: (event: string, detail: Record<string, unknown>) => void;
}

export class PromisedContactAlerts {
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;

  constructor(private readonly options: PromisedContactAlertsOptions) {}

  start(intervalMs = 60_000): void {
    if (this.timer || !this.options.mailer || intervalMs <= 0) return;
    this.timer = setInterval(() => { void this.runOnce(); }, intervalMs);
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
    let sent = 0;
    try {
      const now = this.options.now?.() ?? Date.now();
      const store = await this.options.repository.snapshot();
      const due = store.interactions.filter((item) => {
        const promise = item.metricoolRef?.aiAgent?.promise;
        if (!promise || promise.emailedAt || item.direction !== "inbound" || !PROMISE_OPEN_STATUSES.has(item.status)) return false;
        const dueAt = Date.parse(promise.dueAt);
        return Number.isFinite(dueAt) && dueAt <= now && now - dueAt <= MAX_LATE_MS;
      });
      if (!due.length) return 0;
      const users = await this.options.repository.listUserAccess();
      for (const interaction of due) {
        const promise = interaction.metricoolRef!.aiAgent!.promise!;
        const brand = store.brands.find((item) => item.id === interaction.brandId);
        const recipients = promiseRecipients(interaction, users);
        const network = NETWORK_LABEL[interaction.channel] ?? interaction.channel;
        const subject = `wiwo.sac · Venció el plazo prometido: ${brand?.name ?? "cliente"} (${network})`;
        const text = [
          `La IA le prometió a un cliente de ${brand?.name ?? "una marca"} (${network}) que una persona lo contactaría en ${promise.label}.`,
          `El plazo venció el ${new Date(promise.dueAt).toLocaleString("es-CL", { timeZone: "America/Santiago" })} y nadie del equipo ha respondido todavía.`,
          interaction.assignedTo ? `Responsable: ${interaction.assignedTo.displayName}.` : "El caso no tiene responsable.",
          "",
          this.options.appUrl ? `Ábrelo en la Bandeja SAC: ${this.options.appUrl}` : "Ábrelo en la Bandeja SAC de wiwo.sac.",
        ].join("\n");
        let delivered = 0;
        for (const to of recipients) {
          try {
            await mailer({ to, subject, text });
            delivered += 1;
          } catch (error) {
            this.options.log?.("promised_contact_email_failed", { reason: error instanceof Error ? error.name : "desconocido" });
          }
        }
        // Si el SMTP falló para todos, se reintenta en la próxima vuelta.
        if (recipients.length && !delivered) continue;
        // Una sola vez por plazo, aunque no haya destinatarios (la campana lo sigue mostrando).
        await this.options.repository.updateMessageDetail(interaction.id, (item) => {
          const current = item.metricoolRef?.aiAgent?.promise;
          if (!current || current.emailedAt) return false;
          current.emailedAt = new Date(now).toISOString();
          return true;
        });
        sent += delivered;
        this.options.log?.("promised_contact_overdue", { recipients: recipients.length, delivered });
      }
      return sent;
    } finally {
      this.running = false;
    }
  }
}
