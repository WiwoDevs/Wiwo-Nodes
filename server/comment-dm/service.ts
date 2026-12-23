/**
 * Respuesta privada (DM) a comentarios de posts elegidos (pedido del usuario, diciembre 2026, para
 * dejar de usar Vistasocial).
 *
 * Ni Metricool ni la API de HighLevel permiten enviar la respuesta privada directamente, pero el
 * workflow de HighLevel sí (acción «Instagram interactive messenger», tipo «Reply to comment via
 * DM», verificado con Umbro Chile el 1/12/2026). Por eso cada marca tiene, en su subcuenta de
 * WiWO Talk, un workflow fijo:
 *
 *   comentario en un post → borra el campo «respuesta_ia» del contacto → avisa a wiwo.sac (webhook)
 *   → espera a que el campo tenga texto → si es «-» termina; si no, lo envía como respuesta privada.
 *
 * wiwo.sac decide todo lo demás con lo que ya trae de Metricool:
 * - calza el aviso con el comentario (mismo texto, de los últimos minutos; el nombre del contacto
 *   desempata). Si Metricool aún no lo trae, lo pide en vivo y reintenta hasta 10 minutos;
 * - responde solo si el post está elegido, la oferta está vigente y, si hay palabras clave, el
 *   comentario dice alguna; nunca comentarios anteriores a encenderlo;
 * - lo delicado (reclamo, pagos, temas legales…) recibe el pedido de datos fijo (no lo escribe la
 *   IA) y queda para el equipo; lo demás lo redacta la IA con la personalidad de la marca, la
 *   oferta y los enlaces del post, y espera el tiempo de lo no urgente (4 a 8 minutos por defecto);
 * - si la IA no sabe la respuesta o mencionaría algo no aprobado, no responde: queda para el equipo.
 *
 * Sin envíos automáticos permitidos (modo práctica) deja escrito lo que habría enviado y le dice al
 * workflow que no envíe nada. En demo no hay red. Los avisos pendientes viven en memoria: si la API
 * se reinicia, el workflow espera su plazo y termina sin enviar.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { AgentReplyError, agentDueAt, dataRequestText, generateAgentReply, isDelicateTheme, sensitiveForAgent, wantsHuman } from "../ai-agent.js";
import type { AiProvider } from "../ai-provider.js";
import { applicableApprovedAnswers, fillName } from "../ai-reply-draft.js";
import { findAutomation } from "../automations.js";
import type { SacFlowRepository } from "../repository-contract.js";
import { greetingName } from "../sac-automation.js";
import { isImportedHistory, type Brand, type BrandAiAgent, type CommentDmConnection, type CommentDmPost, type Interaction, type Workflow } from "../types.js";
import { webhookTarget } from "../wiwo-talk/service.js";
import { WiwoTalkClient, WiwoTalkError, type FetchLike } from "../wiwo-talk/client.js";

export const COMMENT_DM_WEBHOOK_PREFIX = "/api/webhooks/comment-dm/";
/** Campo del contacto donde wiwo.sac deja la respuesta para el workflow. */
export const COMMENT_DM_FIELD_NAME = "respuesta_ia";
/** Valor que le dice al workflow que no envíe nada. */
export const COMMENT_DM_SKIP = "-";
/** El comentario de Metricool debe ser de estos minutos alrededor del aviso. */
const MATCH_WINDOW_MS = 15 * 60_000;
/** Si en este tiempo Metricool no trae el comentario, no se responde. */
const MATCH_GIVE_UP_MS = 10 * 60_000;
const RETRY_MS = 30_000;
const MAX_PENDING = 500;

export class CommentDmServiceError extends Error {
  constructor(readonly statusCode: number, readonly code: string, message: string) {
    super(message);
    this.name = "CommentDmServiceError";
  }
}

interface Vault {
  encrypt(data: Record<string, unknown>): string;
  decrypt(payload: string): Record<string, unknown>;
}

export interface CommentDmServiceOptions {
  repository: SacFlowRepository;
  vault: Vault;
  demoMode: boolean;
  provider: () => AiProvider | undefined;
  aiAllowedForBrand: (brandId: string) => boolean;
  /** El servidor permite envíos automáticos (si no, modo práctica). */
  canSend: () => boolean;
  /** Pide a Metricool los comentarios recientes de la cuenta (lectura en vivo). */
  refreshComments?: (brand: Brand) => Promise<void>;
  fetchImpl?: FetchLike;
  log?: (event: string, detail: Record<string, unknown>) => void;
  now?: () => number;
}

export interface CommentDmConnectionView {
  brandId: string;
  locationId: string;
  locationName?: string;
  tokenHint: string;
  status: CommentDmConnection["status"];
  fieldReady: boolean;
  fieldKey?: string;
  lastError?: string;
  lastErrorAt?: string;
  lastWebhookAt?: string;
  lastResult?: CommentDmConnection["lastResult"];
  updatedAt: string;
  webhookPath: string;
  /** Solo para admins (el aviso del workflow lo lleva). */
  webhookSecret?: string;
}

interface Job {
  key: string;
  brandId: string;
  contactId: string;
  comment: string;
  contactName?: string;
  receivedAt: number;
  nextAt: number;
  /** Comentario de Metricool ya calzado. */
  interactionId?: string;
}

export type CommentDmDecision =
  /** `quiet`: no hay nada que mostrar en el comentario (apagado, post no elegido, comentario anterior). */
  | { action: "skip"; reason: string; quiet?: boolean }
  | { action: "notice"; text: string; reason: string; automation?: AutomationTag }
  | { action: "ai"; post: CommentDmPost; automation?: AutomationTag };

/** La respuesta sale por una automatización (Operación SAC → Automatizaciones). */
type AutomationTag = { automationId: string; automationName: string };

function asText(value: unknown, max = 2_000): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;
}

function normalized(text: string): string {
  return text.toLocaleLowerCase("es-CL").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/^@/, "").replace(/\s+/g, " ").trim();
}

/** Lo que trae el aviso del workflow: contacto, texto del comentario y nombre del contacto. */
export function commentWebhookPayload(body: unknown): { contactId?: string; comment?: string; contactName?: string } {
  const { contactId } = webhookTarget(body);
  const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const custom = record.customData && typeof record.customData === "object" ? record.customData as Record<string, unknown> : {};
  const message = record.message && typeof record.message === "object" ? record.message as Record<string, unknown> : {};
  const comment = asText(custom.comment) ?? asText(custom.comentario) ?? asText(record.comment) ?? asText(record.comment_body) ?? asText(message.body);
  const contactName = asText(custom.name, 120) ?? asText(record.full_name, 120) ?? asText(record.first_name, 120) ?? asText(record.contact_name, 120);
  return {
    ...(contactId ? { contactId } : {}),
    ...(comment ? { comment } : {}),
    ...(contactName ? { contactName } : {}),
  };
}

function inWindow(post: CommentDmPost, at: number): boolean {
  if (post.startsAt && at < Date.parse(post.startsAt)) return false;
  if (post.endsAt && at > Date.parse(post.endsAt)) return false;
  return true;
}

/** Qué hacer con un comentario (sin red ni IA): omitir, pedir datos o pedir la respuesta a la IA. */
export function decideCommentDm(
  agent: BrandAiAgent,
  interaction: Interaction,
  workflow: Pick<Workflow, "minimumConfidence" | "requireHumanFor">,
  now: number,
): CommentDmDecision {
  // Automatizaciones de comentarios: responden por privado lo que dice sus palabras clave, en cualquier
  // publicación, aunque la respuesta privada por posts esté apagada. Nunca lo delicado.
  const automation = findAutomation(agent, interaction, "comment");
  if (automation) {
    const tag = { automationId: automation.id, automationName: automation.name };
    if (wantsHuman(interaction.text, agent.handoff.keywords) || sensitiveForAgent(interaction, workflow) || isDelicateTheme(interaction)) {
      return { action: "skip", reason: `Comentario delicado: la automatización «${automation.name}» no responde; queda para el equipo.` };
    }
    if (automation.action === "text") {
      return { action: "notice", text: fillName(automation.text.trim(), greetingName(interaction)).slice(0, 1_000), reason: `Automatización «${automation.name}».`, automation: tag };
    }
    const postId = interaction.metricoolRef?.postId ?? interaction.metricoolRef?.post?.id ?? "";
    return {
      action: "ai",
      post: { postId, label: automation.name, instructions: automation.instruction, links: [], keywords: [], active: true },
      automation: tag,
    };
  }
  const config = agent.commentDm;
  if (!config?.enabled) return { action: "skip", reason: "La respuesta privada está apagada.", quiet: true };
  const created = Date.parse(interaction.createdAt);
  if (!config.enabledAt || !Number.isFinite(created) || created < Date.parse(config.enabledAt)) {
    return { action: "skip", reason: "El comentario es anterior a encender la respuesta privada.", quiet: true };
  }
  const postId = interaction.metricoolRef?.postId ?? interaction.metricoolRef?.post?.id;
  const chosen = postId ? config.posts.find((item) => item.postId === postId) : undefined;
  if (chosen && !chosen.active) return { action: "skip", reason: "El post está en pausa para respuesta privada.", quiet: true };
  // «Todas las publicaciones»: los posts sin oferta propia responden con lo que la marca puede contar.
  const post: CommentDmPost | undefined = chosen ?? (config.allPosts && postId
    ? { postId, label: "", instructions: "", links: [], keywords: config.allKeywords ?? [], active: true }
    : undefined);
  if (!post) return { action: "skip", reason: "El post no está elegido para respuesta privada.", quiet: true };
  if (!inWindow(post, now)) return { action: "skip", reason: "La oferta del post no está vigente." };
  if (post.keywords.length) {
    const text = ` ${normalized(interaction.text)} `;
    if (!post.keywords.some((keyword) => text.includes(normalized(keyword)))) {
      return { action: "skip", reason: "El comentario no dice ninguna palabra clave del post." };
    }
  }
  const delicate = wantsHuman(interaction.text, agent.handoff.keywords)
    || sensitiveForAgent(interaction, workflow)
    || isDelicateTheme(interaction);
  if (delicate) {
    const text = dataRequestText(agent) || agent.handoff.message.trim();
    return text
      ? { action: "notice", text, reason: "Comentario delicado: se le piden los datos y queda para el equipo." }
      : { action: "skip", reason: "Comentario delicado: queda para el equipo." };
  }
  return { action: "ai", post };
}

/** La personalidad de la marca con la oferta y los enlaces del post como lo que puede contar. */
function campaignAgent(agent: BrandAiAgent, brand: Brand, post: CommentDmPost, interaction: Interaction): BrandAiAgent {
  const postText = interaction.metricoolRef?.post?.text?.slice(0, 1_000);
  const knowledge = [
    agent.persona.knowledge,
    `Respondes por mensaje privado a un comentario que la persona dejó en un post de ${brand.name}.`,
    postText ? `Texto del post: ${postText}` : "",
    post.instructions ? `Cómo responder en este post (oferta o campaña): ${post.instructions}` : "",
    post.links.length ? `Enlaces que puedes enviar (cópialos tal cual): ${post.links.join(" ")}` : "",
    post.endsAt ? `La oferta vale hasta: ${post.endsAt}.` : "",
  ].filter(Boolean).join("\n\n");
  return { ...agent, persona: { ...agent.persona, knowledge: knowledge.slice(0, 12_000) } };
}

export class CommentDmService {
  private readonly jobs = new Map<string, Job>();
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly options: CommentDmServiceOptions) {}

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private log(event: string, detail: Record<string, unknown>): void {
    this.options.log?.(event, detail);
  }

  private secretsOf(connection: CommentDmConnection): { token: string; webhookSecret: string } {
    const data = this.options.vault.decrypt(connection.encryptedSecrets);
    const token = asText(data.token, 512);
    const webhookSecret = asText(data.webhookSecret, 512);
    if (!token || !webhookSecret) throw new CommentDmServiceError(500, "COMMENT_DM_SECRETS_INVALID", "Las claves guardadas de la conexión no se pueden leer.");
    return { token, webhookSecret };
  }

  /** También la usa la foto de perfil de Instagram (server/instagram-avatars.ts), solo lectura. */
  client(connection: CommentDmConnection): WiwoTalkClient {
    return new WiwoTalkClient(this.secretsOf(connection).token, this.options.fetchImpl);
  }

  view(connection: CommentDmConnection, withSecret: boolean): CommentDmConnectionView {
    return {
      brandId: connection.brandId,
      locationId: connection.locationId,
      ...(connection.locationName ? { locationName: connection.locationName } : {}),
      tokenHint: connection.tokenHint,
      status: connection.status,
      fieldReady: Boolean(connection.fieldId),
      ...(connection.fieldKey ? { fieldKey: connection.fieldKey } : {}),
      ...(connection.lastError ? { lastError: connection.lastError } : {}),
      ...(connection.lastErrorAt ? { lastErrorAt: connection.lastErrorAt } : {}),
      ...(connection.lastWebhookAt ? { lastWebhookAt: connection.lastWebhookAt } : {}),
      ...(connection.lastResult ? { lastResult: connection.lastResult } : {}),
      updatedAt: connection.updatedAt,
      webhookPath: `${COMMENT_DM_WEBHOOK_PREFIX}${encodeURIComponent(connection.brandId)}`,
      ...(withSecret ? { webhookSecret: this.secretsOf(connection).webhookSecret } : {}),
    };
  }

  async list(): Promise<CommentDmConnection[]> {
    return this.options.repository.listCommentDmConnections();
  }

  async find(brandId: string): Promise<CommentDmConnection | undefined> {
    return (await this.options.repository.listCommentDmConnections()).find((item) => item.brandId === brandId);
  }

  private async save(connection: CommentDmConnection): Promise<CommentDmConnection> {
    try {
      return await this.options.repository.saveCommentDmConnection(connection);
    } catch (error) {
      if (error instanceof Error && error.message === "COMMENT_DM_LOCATION_TAKEN") {
        throw new CommentDmServiceError(409, "COMMENT_DM_LOCATION_TAKEN", "Esa subcuenta ya está conectada a otra marca.");
      }
      throw error;
    }
  }

  /**
   * Conecta (o cambia el token de) la marca con su subcuenta: comprueba el token y deja listo el
   * campo «respuesta_ia» del contacto (lo crea si no existe). Conserva el secreto del webhook.
   */
  async connect(input: { brandId: string; locationId: string; token: string; by: string }): Promise<CommentDmConnection> {
    const previous = await this.find(input.brandId);
    let locationName: string | undefined;
    let field: { id: string; fieldKey?: string } | undefined;
    if (this.options.demoMode) {
      locationName = "Subcuenta de prueba";
      field = { id: "demo-field", fieldKey: `contact.${COMMENT_DM_FIELD_NAME}` };
    } else {
      const client = new WiwoTalkClient(input.token, this.options.fetchImpl);
      try {
        locationName = (await client.getLocation(input.locationId)).name;
        const fields = await client.listContactFields(input.locationId);
        field = fields.find((item) => item.name.toLowerCase() === COMMENT_DM_FIELD_NAME || item.fieldKey === `contact.${COMMENT_DM_FIELD_NAME}`)
          ?? await client.createContactField(input.locationId, COMMENT_DM_FIELD_NAME);
      } catch (error) {
        if (error instanceof WiwoTalkError) throw new CommentDmServiceError(error.status === 0 ? 502 : 422, error.code, error.message);
        throw error;
      }
    }
    const keepSecret = previous && previous.locationId === input.locationId ? this.secretsOf(previous).webhookSecret : undefined;
    const at = new Date(this.now()).toISOString();
    const connection = await this.save({
      brandId: input.brandId,
      locationId: input.locationId,
      ...(locationName ? { locationName } : {}),
      encryptedSecrets: this.options.vault.encrypt({ token: input.token, webhookSecret: keepSecret ?? randomBytes(24).toString("base64url") }),
      tokenHint: input.token.slice(-4),
      fieldId: field.id,
      ...(field.fieldKey ? { fieldKey: field.fieldKey } : {}),
      status: "active",
      ...(previous?.lastWebhookAt ? { lastWebhookAt: previous.lastWebhookAt } : {}),
      ...(previous?.lastResult ? { lastResult: previous.lastResult } : {}),
      createdBy: previous?.createdBy ?? input.by,
      createdAt: previous?.createdAt ?? at,
      updatedAt: at,
    });
    this.log("comment_dm_connected", { brandId: input.brandId });
    return connection;
  }

  async rotateWebhookSecret(brandId: string): Promise<CommentDmConnection> {
    const connection = await this.find(brandId);
    if (!connection) throw new CommentDmServiceError(404, "COMMENT_DM_NOT_CONNECTED", "La marca no está conectada a WiWO Talk para comentarios.");
    const { token } = this.secretsOf(connection);
    return this.save({
      ...connection,
      encryptedSecrets: this.options.vault.encrypt({ token, webhookSecret: randomBytes(24).toString("base64url") }),
      updatedAt: new Date(this.now()).toISOString(),
    });
  }

  async remove(brandId: string): Promise<boolean> {
    for (const [key, job] of this.jobs) if (job.brandId === brandId) this.jobs.delete(key);
    return this.options.repository.deleteCommentDmConnection(brandId);
  }

  /**
   * Aviso del workflow. Devuelve false si la marca no está conectada o la clave no coincide (la
   * ruta responde 404). Con clave válida siempre acepta: lo que no sirve se descarta en silencio.
   */
  async acceptWebhook(brandId: string, key: string | undefined, body: unknown): Promise<boolean> {
    const connection = await this.find(brandId);
    if (!connection || !key) return false;
    const expected = Buffer.from(this.secretsOf(connection).webhookSecret);
    const given = Buffer.from(key);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
    const at = this.now();
    await this.save({ ...connection, lastWebhookAt: new Date(at).toISOString() }).catch(() => undefined);
    const payload = commentWebhookPayload(body);
    if (!payload.contactId || !payload.comment) {
      this.log("comment_dm_webhook_incomplete", { brandId, contact: Boolean(payload.contactId), comment: Boolean(payload.comment) });
      return true;
    }
    const jobKey = `${brandId}\u0000${payload.contactId}\u0000${normalized(payload.comment)}`;
    if (this.jobs.has(jobKey) || this.jobs.size >= MAX_PENDING) return true;
    this.jobs.set(jobKey, {
      key: jobKey,
      brandId,
      contactId: payload.contactId,
      comment: payload.comment,
      ...(payload.contactName ? { contactName: payload.contactName } : {}),
      receivedAt: at,
      nextAt: at,
    });
    this.log("comment_dm_received", { brandId });
    // Pide a Metricool lo recién comentado para no esperar la sincronización.
    void this.refresh(brandId);
    return true;
  }

  pendingCount(): number {
    return this.jobs.size;
  }

  private async refresh(brandId: string): Promise<void> {
    if (!this.options.refreshComments) return;
    const brand = (await this.options.repository.snapshotCatalog()).brands.find((item) => item.id === brandId);
    if (brand) await this.options.refreshComments(brand).catch(() => undefined);
  }

  /**
   * Busca en lo que trajo Metricool el comentario del aviso. Nunca toma uno ya atendido ni uno que
   * otro aviso pendiente ya tomó: si la persona repite el mismo texto, espera a que Metricool traiga
   * el nuevo (antes calzaba con el anterior y respondía «-» al instante).
   */
  private async match(job: Job): Promise<Interaction | "ambiguous" | undefined> {
    const comments = await this.options.repository.listInteractions({
      brandId: job.brandId,
      type: "comment",
      from: new Date(job.receivedAt - MATCH_WINDOW_MS).toISOString(),
    });
    const claimed = new Set([...this.jobs.values()].filter((other) => other !== job && other.interactionId).map((other) => other.interactionId));
    const text = normalized(job.comment);
    const candidates = comments.filter((item) => item.direction === "inbound"
      && (item.channel === "instagram" || item.channel === "facebook")
      && !isImportedHistory(item)
      && !item.metricoolRef?.aiAgent?.commentDm
      && !claimed.has(item.id)
      && Date.parse(item.createdAt) <= job.receivedAt + 2 * 60_000
      && normalized(item.text) === text)
      .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
    if (!candidates.length) return undefined;
    if (candidates.length === 1) return candidates[0];
    const name = job.contactName ? normalized(job.contactName) : "";
    const byName = name ? candidates.filter((item) => [item.customerHandle, item.customerName].some((value) => value && normalized(value) === name)) : [];
    if (byName.length) return byName[0];
    // Mismo texto en el mismo post: da igual cuál; se toma el más antiguo. En posts distintos no se adivina.
    const postOf = (item: Interaction) => item.metricoolRef?.postId ?? item.metricoolRef?.post?.id ?? "";
    return candidates.every((item) => postOf(item) === postOf(candidates[0]!)) ? candidates[0] : "ambiguous";
  }

  /** Procesa los avisos a los que les toca (lo llama el reloj cada 15 s; las pruebas lo llaman directo). */
  async runDue(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let handled = 0;
    try {
      for (const job of [...this.jobs.values()]) {
        if (job.nextAt > this.now()) continue;
        try {
          if (await this.handle(job)) {
            this.jobs.delete(job.key);
            handled += 1;
          }
        } catch (error) {
          this.log("comment_dm_failed", { brandId: job.brandId, code: error instanceof Error ? error.name : "unknown" });
          this.jobs.delete(job.key);
          await this.answer(job, COMMENT_DM_SKIP).catch(() => undefined);
        }
      }
    } finally {
      this.running = false;
    }
    return handled;
  }

  /** true si el aviso quedó resuelto; false si hay que volver a intentarlo más tarde. */
  private async handle(job: Job): Promise<boolean> {
    const now = this.now();
    let interaction = job.interactionId ? await this.options.repository.findInteraction(job.interactionId) : undefined;
    if (!interaction) {
      const found = await this.match(job);
      if (found === "ambiguous") return this.finish(job, undefined, { reason: "Varios comentarios iguales: no se pudo saber cuál era." });
      if (!found) {
        if (now - job.receivedAt >= MATCH_GIVE_UP_MS) {
          return this.finish(job, undefined, { reason: "Metricool no trajo el comentario a tiempo." });
        }
        job.nextAt = now + RETRY_MS;
        void this.refresh(job.brandId);
        return false;
      }
      interaction = found;
      job.interactionId = found.id;
    }
    if (interaction.metricoolRef?.aiAgent?.commentDm) return this.finish(job, undefined, { reason: "Ya se había atendido este comentario.", record: false });

    const catalog = await this.options.repository.snapshotCatalog();
    const brand = catalog.brands.find((item) => item.id === job.brandId);
    const agent = (await this.options.repository.listBrandAiAgents()).find((item) => item.brandId === job.brandId);
    if (!brand || !brand.active || !brand.account.active || !agent) return this.finish(job, interaction, { reason: "La marca no tiene el asistente configurado." });
    const decision = decideCommentDm(agent, interaction, catalog.workflow, now);
    if (decision.action === "skip") return this.finish(job, interaction, { reason: decision.reason, ...(decision.quiet ? { quiet: true } : {}) });
    if (decision.action === "notice") return this.finish(job, interaction, { text: decision.text, reason: decision.reason, automation: decision.automation });
    const automation = decision.automation;

    // Lo no urgente espera su tiempo (4 a 8 minutos por defecto) desde el comentario; las
    // automatizaciones responden de inmediato.
    const due = automation ? now : agentDueAt(interaction, agent, catalog.workflow);
    if (now < due) {
      job.nextAt = due;
      return false;
    }
    const provider = this.options.provider();
    if (!provider || !this.options.aiAllowedForBrand(brand.id)) {
      return this.finish(job, interaction, { reason: "La IA no está disponible para esta marca." });
    }
    try {
      const reply = await generateAgentReply({
        brand,
        agent: campaignAgent(agent, brand, decision.post, interaction),
        message: interaction.text,
        history: [],
        answers: applicableApprovedAnswers(brand, interaction),
        firstReply: true,
        customerName: greetingName(interaction),
        customerTexts: [interaction.text],
      }, provider);
      if (reply.requiereHumano) {
        if (automation) return this.finish(job, interaction, { reason: reply.motivo || "La IA consideró que necesita a una persona." });
        const text = dataRequestText(agent) || agent.handoff.message.trim();
        return this.finish(job, interaction, text
          ? { text, reason: reply.motivo || "La IA consideró que necesita a una persona." }
          : { reason: reply.motivo || "La IA consideró que necesita a una persona." });
      }
      if (reply.sinRespuesta) return this.finish(job, interaction, { reason: reply.motivo || "La IA no tenía la respuesta: queda para el equipo." });
      if (reply.advertencias.length) return this.finish(job, interaction, { reason: reply.advertencias[0]! });
      return this.finish(job, interaction, { text: reply.texto, reason: reply.motivo, automation });
    } catch (error) {
      if (error instanceof AgentReplyError) return this.finish(job, interaction, { reason: "La IA no respondió a tiempo." });
      throw error;
    }
  }

  /** Deja la respuesta (o «-») en el contacto y lo registra en el comentario. */
  private async finish(
    job: Job,
    interaction: Interaction | undefined,
    outcome: { text?: string; reason: string; record?: boolean; quiet?: boolean; automation?: AutomationTag },
  ): Promise<true> {
    const practice = Boolean(outcome.text) && !this.options.canSend();
    const value = outcome.text && !practice ? outcome.text : COMMENT_DM_SKIP;
    await this.answer(job, value);
    if (interaction && outcome.record !== false) {
      const at = new Date(this.now()).toISOString();
      await this.options.repository.updateMessageDetail(interaction.id, (item) => {
        if (item.metricoolRef?.aiAgent?.commentDm) return false;
        if (!item.metricoolRef) item.metricoolRef = {};
        item.metricoolRef.aiAgent = {
          ...item.metricoolRef.aiAgent,
          commentDm: {
            at,
            ...(outcome.text ? { text: outcome.text.slice(0, 1_000) } : {}),
            ...(outcome.automation && outcome.text ? outcome.automation : {}),
            ...(practice ? { practice: true } : {}),
            ...(!outcome.text ? { skippedReason: outcome.reason.slice(0, 300) } : {}),
            ...(!outcome.text && outcome.quiet ? { quiet: true } : {}),
          },
        };
        return true;
      });
    }
    await this.recordResult(job.brandId, outcome.text ? (practice ? "practice" : "sent") : "skipped", outcome.text ? undefined : outcome.reason);
    this.log(outcome.text ? (practice ? "comment_dm_practiced" : "comment_dm_answered") : "comment_dm_skipped", { brandId: job.brandId });
    return true;
  }

  /** Último resultado en la conexión, para verlo en Asistente IA (sin texto del cliente). */
  private async recordResult(brandId: string, outcome: "sent" | "practice" | "skipped", reason?: string): Promise<void> {
    const connection = await this.find(brandId);
    if (!connection) return;
    const at = new Date(this.now()).toISOString();
    await this.save({ ...connection, lastResult: { at, outcome, ...(reason ? { reason: reason.slice(0, 300) } : {}) } }).catch(() => undefined);
  }

  /** Escribe el campo «respuesta_ia» del contacto (en demo no hay red). */
  private async answer(job: Job, value: string): Promise<void> {
    if (this.options.demoMode) return;
    const connection = await this.find(job.brandId);
    if (!connection?.fieldId) return;
    try {
      await this.client(connection).setContactField(job.contactId, connection.fieldId, value);
      if (connection.status === "error") await this.save({ ...connection, status: "active", updatedAt: new Date(this.now()).toISOString() });
    } catch (error) {
      const code = error instanceof WiwoTalkError ? error.code : "COMMENT_DM_WRITE_FAILED";
      const at = new Date(this.now()).toISOString();
      await this.save({ ...connection, status: "error", lastError: code, lastErrorAt: at, updatedAt: at }).catch(() => undefined);
      this.log("comment_dm_write_failed", { brandId: job.brandId, code });
      throw error;
    }
  }

  start(intervalMs = 15_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.runDue(); }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.jobs.clear();
  }
}
