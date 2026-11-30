/**
 * WiWO Talk en wiwo.sac: conexiones por subcuenta de HighLevel, lectura de sus chats de WhatsApp
 * y respuestas manuales. Cómo llegan los mensajes:
 *
 * - Webhook: un workflow de la subcuenta (disparador "Customer Replied") avisa a
 *   `/api/webhooks/wiwo-talk/:id?key=…`. El aviso solo dice "hay algo nuevo de este contacto": la
 *   API lee la conversación por la API de HighLevel, así no depende de cómo venga armado el aviso.
 * - Conciliación: cada pocos minutos se leen las conversaciones con actividad reciente, por si se
 *   perdió un aviso, y entran también las respuestas del bot y de las personas en WiWO Talk.
 *
 * Todo entra con el mismo camino que los demás WhatsApp (id externo estable, nunca duplica) y la
 * primera lectura de una conexión llega como historial, salvo el último mensaje reciente de cada
 * cliente, que queda como caso.
 */
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { CredentialVault } from "../credential-vault.js";
import type { SacFlowRepository } from "../repository-contract.js";
import type { Brand, Interaction, WiwoTalkAgency, WiwoTalkConnection } from "../types.js";
import { buildWhatsAppInteraction, historyMessageIds, whatsappExternalId } from "../whatsapp/ingest.js";
import {
  baseMime,
  mediaKey,
  mediaKindFor,
  WHATSAPP_MEDIA_MAX_BYTES,
  whatsappMediaUrl,
  type WhatsAppMediaKind,
  type WhatsAppMediaRef,
} from "../whatsapp/media.js";
import type { NormalizedWhatsAppMessage } from "../whatsapp/messages.js";
import {
  isWhatsAppMessage,
  WiwoTalkClient,
  WiwoTalkError,
  type FetchLike,
  type WiwoTalkConversation,
  type WiwoTalkMessage,
} from "./client.js";

export const WIWO_TALK_WEBHOOK_PREFIX = "/api/webhooks/wiwo-talk/";
/** Conversaciones que lee cada conciliación y la primera lectura de una conexión. */
const RECONCILE_CONVERSATIONS = 25;
const INITIAL_CONVERSATIONS = 60;
const MESSAGES_PER_CONVERSATION = 50;
/** Varios avisos del mismo contacto seguidos se leen una sola vez. */
const WEBHOOK_DEBOUNCE_MS = 1_500;
const MEDIA_TIMEOUT_MS = 15_000;
/** Chats con adjuntos sin archivo que se vuelven a leer en cada conciliación, y cuántas veces cada uno. */
const MEDIA_REPAIR_PER_SYNC = 5;
const MEDIA_REPAIR_ATTEMPTS = 3;
/** Hosts desde donde HighLevel sirve los adjuntos. Nada más se descarga. */
const MEDIA_HOSTS = [
  "storage.googleapis.com",
  // Buckets de HighLevel como subdominio (p. ej. msgsndr-private.storage.googleapis.com, enlaces
  // firmados): ahí llegan las imágenes de WhatsApp. Sin esto se veía «[Archivo adjunto]».
  ".storage.googleapis.com",
  "firebasestorage.googleapis.com",
  ".leadconnectorhq.com",
  ".msgsndr.com",
  ".filesafe.space",
  ".usercontent.site",
];
/** Redirecciones que se siguen al bajar un adjunto (solo hacia hosts permitidos). */
const MEDIA_MAX_REDIRECTS = 3;
/** Tipos genéricos con los que algunos buckets sirven los archivos: se mira el contenido. */
const GENERIC_MIME = new Set(["", "application/octet-stream", "binary/octet-stream", "application/binary"]);

/** Tipo real de un archivo por sus primeros bytes (cuando el servidor no lo dice). */
export function sniffMime(data: Buffer): string | undefined {
  const starts = (...bytes: number[]) => bytes.every((byte, index) => data[index] === byte);
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (starts(0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (starts(0x52, 0x49, 0x46, 0x46) && data.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (starts(0x25, 0x50, 0x44, 0x46)) return "application/pdf";
  if (starts(0x4f, 0x67, 0x67, 0x53)) return "audio/ogg";
  if (starts(0x49, 0x44, 0x33) || starts(0xff, 0xfb)) return "audio/mpeg";
  if (data.subarray(4, 8).toString("latin1") === "ftyp") {
    const brand = data.subarray(8, 12).toString("latin1");
    return brand.startsWith("M4A") ? "audio/mp4" : "video/mp4";
  }
  return undefined;
}

export class WiwoTalkServiceError extends Error {
  constructor(readonly statusCode: number, readonly code: string, message: string) {
    super(message);
    this.name = "WiwoTalkServiceError";
  }
}

interface Secrets {
  token: string;
  webhookSecret: string;
}

/** Lo que ve un admin principal. El token nunca sale de la API; el secreto del webhook sí, para configurarlo. */
export interface WiwoTalkConnectionView {
  id: string;
  brandId: string;
  label: string;
  locationId: string;
  locationName?: string;
  tokenHint: string;
  status: WiwoTalkConnection["status"];
  lastError?: string;
  lastErrorAt?: string;
  lastSyncAt?: string;
  lastWebhookAt?: string;
  webhookPath: string;
  webhookSecret: string;
}

/** Guarda los mensajes como interacciones (repositorio + protocolo SAC + respuestas del equipo). */
export type WiwoTalkIngest = (brand: Brand, interactions: Interaction[]) => Promise<{ created: number; duplicates: number }>;

export interface WiwoTalkServiceOptions {
  repository: SacFlowRepository;
  vault: CredentialVault;
  ingest: WiwoTalkIngest;
  demoMode: boolean;
  fetchImpl?: FetchLike;
  log?: (event: string, detail: Record<string, unknown>) => void;
  now?: () => number;
}

function secretsEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function asText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** Ids que trae el aviso del workflow (acepta los nombres de HighLevel y los del workflow). */
export function webhookTarget(body: unknown): { contactId?: string; conversationId?: string } {
  if (!body || typeof body !== "object") return {};
  const record = body as Record<string, unknown>;
  const contact = record.contact && typeof record.contact === "object" ? record.contact as Record<string, unknown> : {};
  const contactId = asText(record.contactId) ?? asText(record.contact_id) ?? asText(contact.id);
  const conversationId = asText(record.conversationId) ?? asText(record.conversation_id);
  const valid = (value: string | undefined) => (value && /^[A-Za-z0-9_-]{6,64}$/.test(value) ? value : undefined);
  return {
    ...(valid(contactId) ? { contactId: valid(contactId) } : {}),
    ...(valid(conversationId) ? { conversationId: valid(conversationId) } : {}),
  };
}

function isAllowedMediaUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    return MEDIA_HOSTS.some((allowed) => (allowed.startsWith(".") ? host.endsWith(allowed) : host === allowed));
  } catch {
    return false;
  }
}

const KIND_LABEL: Record<WhatsAppMediaKind, string> = {
  image: "[Imagen]",
  video: "[Video]",
  audio: "[Audio]",
  sticker: "[Sticker]",
  document: "[Documento]",
};

function customerNameOf(conversation: WiwoTalkConversation | undefined): string {
  return conversation?.fullName ?? conversation?.contactName ?? conversation?.phone ?? "Contacto de WhatsApp";
}

export class WiwoTalkService {
  private readonly running = new Map<string, Promise<unknown>>();
  private readonly pendingWebhooks = new Map<string, NodeJS.Timeout>();
  private schedulerTimer?: NodeJS.Timeout;

  /** Intentos de reparar adjuntos por chat (en memoria: un reinicio vuelve a intentar). */
  private readonly mediaRepairAttempts = new Map<string, number>();

  constructor(private readonly options: WiwoTalkServiceOptions) {}

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private log(event: string, detail: Record<string, unknown>): void {
    this.options.log?.(event, detail);
  }

  private secretsOf(connection: WiwoTalkConnection): Secrets {
    const data = this.options.vault.decrypt(connection.encryptedSecrets);
    const token = asText(data.token);
    const webhookSecret = asText(data.webhookSecret);
    if (!token || !webhookSecret) throw new WiwoTalkServiceError(500, "WIWO_TALK_SECRETS_INVALID", "Las claves guardadas de la conexión no se pueden leer.");
    return { token, webhookSecret };
  }

  private clientFor(connection: WiwoTalkConnection): WiwoTalkClient {
    return new WiwoTalkClient(this.secretsOf(connection).token, this.options.fetchImpl);
  }

  view(connection: WiwoTalkConnection): WiwoTalkConnectionView {
    return {
      id: connection.id,
      brandId: connection.brandId,
      label: connection.label,
      locationId: connection.locationId,
      ...(connection.locationName ? { locationName: connection.locationName } : {}),
      tokenHint: connection.tokenHint,
      status: connection.status,
      ...(connection.lastError ? { lastError: connection.lastError } : {}),
      ...(connection.lastErrorAt ? { lastErrorAt: connection.lastErrorAt } : {}),
      ...(connection.lastSyncAt ? { lastSyncAt: connection.lastSyncAt } : {}),
      ...(connection.lastWebhookAt ? { lastWebhookAt: connection.lastWebhookAt } : {}),
      webhookPath: `${WIWO_TALK_WEBHOOK_PREFIX}${connection.id}`,
      webhookSecret: this.secretsOf(connection).webhookSecret,
    };
  }

  async list(): Promise<WiwoTalkConnection[]> {
    return this.options.repository.listWiwoTalkConnections();
  }

  async find(id: string): Promise<WiwoTalkConnection | undefined> {
    return (await this.list()).find((connection) => connection.id === id);
  }

  private async require(id: string): Promise<WiwoTalkConnection> {
    const connection = await this.find(id);
    if (!connection) throw new WiwoTalkServiceError(404, "WIWO_TALK_CONNECTION_NOT_FOUND", "La conexión de WiWO Talk no existe.");
    return connection;
  }

  /** Comprueba token y subcuenta contra HighLevel (en demo no hay red: se acepta). */
  private async verify(token: string, locationId: string): Promise<{ name?: string }> {
    if (this.options.demoMode) return { name: "Subcuenta de prueba" };
    try {
      return await new WiwoTalkClient(token, this.options.fetchImpl).getLocation(locationId);
    } catch (error) {
      if (error instanceof WiwoTalkError) throw new WiwoTalkServiceError(error.status === 0 ? 502 : 422, error.code, error.message);
      throw error;
    }
  }

  private async save(connection: WiwoTalkConnection): Promise<WiwoTalkConnection> {
    try {
      return await this.options.repository.saveWiwoTalkConnection(connection);
    } catch (error) {
      if (error instanceof Error && error.message === "WIWO_TALK_LOCATION_TAKEN") {
        throw new WiwoTalkServiceError(409, "WIWO_TALK_LOCATION_TAKEN", "Esa subcuenta ya está conectada.");
      }
      throw error;
    }
  }

  /**
   * Conecta una subcuenta. `createBrand` crea la cuenta de wiwo.sac que guardará sus chats, con el
   * nombre de la conexión; se llama solo después de comprobar el token y que la subcuenta no esté ya
   * conectada, así un error no deja cuentas sin conexión.
   */
  async create(input: { label: string; locationId: string; token: string; createdBy: string; createBrand: (name: string) => Promise<string> }): Promise<WiwoTalkConnection> {
    if ((await this.list()).some((connection) => connection.locationId === input.locationId)) {
      throw new WiwoTalkServiceError(409, "WIWO_TALK_LOCATION_TAKEN", "Esa subcuenta ya está conectada.");
    }
    const location = await this.verify(input.token, input.locationId);
    const brandId = await input.createBrand(input.label);
    const at = new Date(this.now()).toISOString();
    const connection = await this.save({
      id: randomUUID(),
      brandId,
      label: input.label,
      locationId: input.locationId,
      ...(location.name ? { locationName: location.name } : {}),
      encryptedSecrets: this.options.vault.encrypt({
        token: input.token,
        webhookSecret: randomBytes(24).toString("base64url"),
      }),
      tokenHint: input.token.slice(-4),
      status: "active",
      createdBy: input.createdBy,
      createdAt: at,
      updatedAt: at,
    });
    this.log("wiwo_talk_connection_created", { connectionId: connection.id });
    // La primera lectura corre de fondo: trae los chats recientes como historial.
    if (!this.options.demoMode) void this.syncNow(connection.id).catch(() => undefined);
    return connection;
  }

  /** Cambia el token (rotación). El secreto del webhook se mantiene. */
  async replaceToken(id: string, token: string): Promise<WiwoTalkConnection> {
    const connection = await this.require(id);
    const location = await this.verify(token, connection.locationId);
    const secrets = this.secretsOf(connection);
    return this.save({
      ...connection,
      ...(location.name ? { locationName: location.name } : {}),
      encryptedSecrets: this.options.vault.encrypt({ token, webhookSecret: secrets.webhookSecret }),
      tokenHint: token.slice(-4),
      status: connection.status === "paused" ? "paused" : "active",
      lastError: undefined,
      lastErrorAt: undefined,
      updatedAt: new Date(this.now()).toISOString(),
    });
  }

  /** Nuevo secreto para el webhook (si se filtró la URL): hay que actualizar el workflow. */
  async rotateWebhookSecret(id: string): Promise<WiwoTalkConnection> {
    const connection = await this.require(id);
    const secrets = this.secretsOf(connection);
    return this.save({
      ...connection,
      encryptedSecrets: this.options.vault.encrypt({ token: secrets.token, webhookSecret: randomBytes(24).toString("base64url") }),
      updatedAt: new Date(this.now()).toISOString(),
    });
  }

  async setPaused(id: string, paused: boolean): Promise<WiwoTalkConnection> {
    const connection = await this.require(id);
    return this.save({ ...connection, status: paused ? "paused" : "active", updatedAt: new Date(this.now()).toISOString() });
  }

  /** Quita la conexión y sus claves. Los mensajes ya traídos se conservan como historial. */
  async remove(id: string): Promise<void> {
    await this.require(id);
    await this.options.repository.deleteWiwoTalkConnection(id);
    this.log("wiwo_talk_connection_removed", { connectionId: id });
  }

  /** Aviso del workflow. Devuelve false si la clave no corresponde (sin decir por qué). */
  async acceptWebhook(id: string, key: string | undefined, body: unknown): Promise<boolean> {
    const connection = await this.find(id);
    if (!connection || !key || !secretsEqual(key, this.secretsOf(connection).webhookSecret)) return false;
    if (connection.status === "paused") return true;
    const target = webhookTarget(body);
    await this.save({ ...connection, lastWebhookAt: new Date(this.now()).toISOString() }).catch(() => undefined);
    const debounceKey = `${id}\u0000${target.contactId ?? target.conversationId ?? "*"}`;
    clearTimeout(this.pendingWebhooks.get(debounceKey));
    this.pendingWebhooks.set(debounceKey, setTimeout(() => {
      this.pendingWebhooks.delete(debounceKey);
      const run = target.contactId || target.conversationId
        ? this.syncConversation(id, target)
        : this.syncNow(id);
      void run.catch(() => undefined);
    }, WEBHOOK_DEBOUNCE_MS));
    return true;
  }

  /** Una sola lectura a la vez por conexión: la siguiente espera a que termine la anterior. */
  private exclusive<T>(id: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.running.get(id) ?? Promise.resolve();
    const next = previous.then(operation, operation);
    this.running.set(id, next.catch(() => undefined));
    return next;
  }

  private async recordError(id: string, error: unknown): Promise<void> {
    const code = error instanceof WiwoTalkError || error instanceof WiwoTalkServiceError ? error.code : "WIWO_TALK_SYNC_FAILED";
    this.log("wiwo_talk_sync_failed", { connectionId: id, code });
    const connection = await this.find(id);
    if (!connection) return;
    const at = new Date(this.now()).toISOString();
    await this.save({
      ...connection,
      // Un token vencido o sin permisos deja la conexión en error; un corte pasajero, no.
      status: connection.status === "paused" ? "paused"
        : ["WIWO_TALK_TOKEN_INVALID", "WIWO_TALK_SCOPE_MISSING", "WIWO_TALK_NOT_FOUND"].includes(code) ? "error" : connection.status,
      lastError: code,
      lastErrorAt: at,
      updatedAt: at,
    }).catch(() => undefined);
  }

  /** Lee las conversaciones con actividad reciente (conciliación o primera lectura). */
  async syncNow(id: string): Promise<{ conversations: number; created: number }> {
    return this.exclusive(id, async () => {
      const connection = await this.require(id);
      if (this.options.demoMode) return { conversations: 0, created: 0 };
      try {
        const brand = await this.brandOf(connection);
        const initial = !connection.syncCursor;
        const client = this.clientFor(connection);
        const conversations = await client.searchConversations(connection.locationId, {
          limit: initial ? INITIAL_CONVERSATIONS : RECONCILE_CONVERSATIONS,
        });
        const cursorMs = connection.syncCursor ? Date.parse(connection.syncCursor) : 0;
        let newest = cursorMs;
        let created = 0;
        let read = 0;
        const seen = new Set<string>();
        for (const conversation of conversations) {
          // Sin actividad desde la última conciliación: no hace falta leerla.
          if (conversation.lastMessageDate !== undefined && conversation.lastMessageDate <= cursorMs) continue;
          const result = await this.ingestConversation(client, connection, brand, conversation, initial);
          seen.add(conversation.id);
          created += result.created;
          read += 1;
          newest = Math.max(newest, conversation.lastMessageDate ?? result.newestMs);
        }
        if (!initial) read += await this.repairPendingMedia(client, connection, brand, seen);
        const fresh = await this.require(id);
        const at = new Date(this.now()).toISOString();
        await this.save({
          ...fresh,
          status: fresh.status === "paused" ? "paused" : "active",
          lastError: undefined,
          lastErrorAt: undefined,
          lastSyncAt: at,
          // La primera lectura deja el cursor aunque no hubiera mensajes: lo siguiente ya es en vivo.
          syncCursor: new Date(Math.max(newest, initial ? this.now() - 60_000 : cursorMs)).toISOString(),
          updatedAt: at,
        });
        this.log("wiwo_talk_synced", { connectionId: id, conversations: read, created });
        return { conversations: read, created };
      } catch (error) {
        await this.recordError(id, error);
        throw error;
      }
    });
  }

  /** Lee la conversación de un contacto (aviso del webhook). */
  async syncConversation(id: string, target: { contactId?: string; conversationId?: string }): Promise<number> {
    return this.exclusive(id, async () => {
      const connection = await this.require(id);
      if (this.options.demoMode || connection.status === "paused") return 0;
      try {
        const brand = await this.brandOf(connection);
        const client = this.clientFor(connection);
        const conversations = await client.searchConversations(connection.locationId, {
          ...(target.contactId ? { contactId: target.contactId } : {}),
          limit: target.contactId ? 5 : RECONCILE_CONVERSATIONS,
        });
        const matching = conversations.filter((conversation) =>
          (!target.conversationId || conversation.id === target.conversationId)
          && (!target.contactId || conversation.contactId === target.contactId));
        let created = 0;
        for (const conversation of matching.slice(0, 3)) {
          created += (await this.ingestConversation(client, connection, brand, conversation, !connection.syncCursor)).created;
        }
        return created;
      } catch (error) {
        await this.recordError(id, error);
        throw error;
      }
    });
  }

  private async brandOf(connection: WiwoTalkConnection): Promise<Brand> {
    const brand = (await this.options.repository.snapshotCatalog()).brands.find((item) => item.id === connection.brandId);
    if (!brand) throw new WiwoTalkServiceError(409, "WIWO_TALK_BRAND_MISSING", "La marca de la conexión ya no existe.");
    return brand;
  }

  private async ingestConversation(
    client: WiwoTalkClient,
    connection: WiwoTalkConnection,
    brand: Brand,
    conversation: WiwoTalkConversation,
    initial: boolean,
  ): Promise<{ created: number; newestMs: number }> {
    // Cliente oculto: no se sincroniza, igual que con Metricool.
    if (!brand.active || !brand.account.active) return { created: 0, newestMs: 0 };
    const page = await client.listMessages(conversation.id, { limit: MESSAGES_PER_CONVERSATION });
    const messages = page.messages.filter(isWhatsAppMessage);
    if (!messages.length) return { created: 0, newestMs: 0 };
    // Mensajes con adjunto ya guardados: si ya tienen su archivo no se vuelve a bajar; si quedaron
    // sin él («[Archivo adjunto]», p. ej. antes de aceptar los buckets privados), se repara aquí.
    const existing = messages.some((message) => message.attachments?.length)
      ? await this.storedByExternalId(brand.account.id, connection.id)
      : new Map<string, Interaction>();
    const normalized = await Promise.all(messages.map((message) => this.normalize(message, conversation, brand, existing.get(whatsappExternalId(connection.id, message.id)))));
    await this.repairMissingMedia(existing, connection.id, normalized);
    const historyIds = initial ? historyMessageIds(normalized, "link", this.now()) : new Set<string>();
    const name = customerNameOf(conversation);
    const handle = conversation.phone ?? name;
    const interactions = normalized.map((message, index) => {
      const source = messages[index]!;
      const interaction = buildWhatsAppInteraction(message, { id: connection.id, label: connection.label }, brand, {
        history: historyIds.has(message.messageId),
      });
      interaction.customerName = name;
      interaction.customerHandle = handle;
      const reference = interaction.metricoolRef!.whatsapp!;
      reference.provider = "wiwo_talk";
      reference.talkConversationId = conversation.id;
      if (source.direction === "outbound") {
        reference.sentBy = source.userId ? "Equipo en WiWO Talk" : "Bot o automatización de WiWO Talk";
        if (source.status === "delivered" || source.status === "read") reference.status = source.status;
      }
      interaction.audit = interaction.audit.map((entry) => ({
        ...entry,
        detail: reference.history
          ? `Mensaje anterior traído de WiWO Talk («${connection.label}»): historial, no cuenta como caso.`
          : source.direction === "outbound"
            ? `Mensaje enviado desde WiWO Talk («${connection.label}»).`
            : `Mensaje recibido por WhatsApp en WiWO Talk («${connection.label}»).`,
      }));
      return interaction;
    });
    const result = await this.options.ingest(brand, interactions);
    const newestMs = Math.max(...messages.map((message) => Date.parse(message.dateAdded)));
    return { created: result.created, newestMs };
  }

  /**
   * Vuelve a leer los chats con adjuntos guardados sin archivo (aunque no tengan actividad nueva),
   * unos pocos por conciliación y con tope de intentos por chat, para no insistir con enlaces que
   * HighLevel ya no entrega.
   */
  private async repairPendingMedia(client: WiwoTalkClient, connection: WiwoTalkConnection, brand: Brand, seen: Set<string>): Promise<number> {
    if (!brand.active || !brand.account.active) return 0;
    const pending = new Map<string, WiwoTalkConversation>();
    for (const interaction of await this.options.repository.listInteractions({ accountId: brand.account.id, channel: "whatsapp" })) {
      const reference = interaction.metricoolRef?.whatsapp;
      const conversationId = reference?.talkConversationId;
      if (!reference || reference.provider !== "wiwo_talk" || reference.lineId !== connection.id || reference.media || !conversationId) continue;
      if (interaction.metricoolRef?.contentContext?.kind !== "attachment" || seen.has(conversationId) || pending.has(conversationId)) continue;
      const key = `${connection.id}:${conversationId}`;
      if ((this.mediaRepairAttempts.get(key) ?? 0) >= MEDIA_REPAIR_ATTEMPTS) continue;
      pending.set(conversationId, {
        id: conversationId,
        contactId: reference.chatId,
        ...(interaction.direction === "inbound" ? { fullName: interaction.customerName } : {}),
      });
    }
    let read = 0;
    for (const conversation of [...pending.values()].slice(0, MEDIA_REPAIR_PER_SYNC)) {
      const key = `${connection.id}:${conversation.id}`;
      this.mediaRepairAttempts.set(key, (this.mediaRepairAttempts.get(key) ?? 0) + 1);
      await this.ingestConversation(client, connection, brand, conversation, false);
      read += 1;
    }
    return read;
  }

  /** Mensajes de WhatsApp ya guardados de la cuenta, por id externo. */
  private async storedByExternalId(accountId: string, connectionId: string): Promise<Map<string, Interaction>> {
    const prefix = whatsappExternalId(connectionId, "");
    const found = new Map<string, Interaction>();
    for (const interaction of await this.options.repository.listInteractions({ accountId, channel: "whatsapp" })) {
      if (interaction.externalId.startsWith(prefix)) found.set(interaction.externalId, interaction);
    }
    return found;
  }

  /** Pone el archivo a los mensajes ya guardados que habían quedado sin él (no cambia su versión). */
  private async repairMissingMedia(existing: Map<string, Interaction>, connectionId: string, normalized: NormalizedWhatsAppMessage[]): Promise<void> {
    for (const message of normalized) {
      const stored = existing.get(whatsappExternalId(connectionId, message.messageId));
      const media = message.media;
      if (!stored || !media || stored.metricoolRef?.whatsapp?.media) continue;
      await this.options.repository.updateMessageDetail(stored.id, (interaction) => {
        const reference = interaction.metricoolRef?.whatsapp;
        if (!interaction.metricoolRef || !reference || reference.media) return false;
        reference.media = media;
        interaction.metricoolRef.contentContext = {
          ...interaction.metricoolRef.contentContext,
          kind: "attachment",
          mediaUrls: [whatsappMediaUrl(media.key, media.kind)],
        };
        // Con el archivo a la vista sobra la etiqueta: queda solo la leyenda, si había.
        if (/^\[Archivo adjunto\]\s?/.test(interaction.text)) {
          interaction.text = interaction.text.replace(/^\[Archivo adjunto\]\s?/, "") || KIND_LABEL[media.kind];
        }
        return true;
      });
    }
  }

  private async normalize(message: WiwoTalkMessage, conversation: WiwoTalkConversation, brand: Brand, stored?: Interaction): Promise<NormalizedWhatsAppMessage> {
    const already = stored?.metricoolRef?.whatsapp?.media;
    const media = message.attachments?.length
      ? already ?? await this.copyMedia(message.attachments[0]!, brand.id)
      : undefined;
    const body = message.body?.trim() ?? "";
    const label = media ? KIND_LABEL[media.kind] : message.attachments?.length ? "[Archivo adjunto]" : "";
    const text = body ? (label ? `${label} ${body}` : body) : label || "[Mensaje sin texto]";
    const phone = conversation.phone && /^\+\d{6,15}$/.test(conversation.phone) ? conversation.phone : undefined;
    return {
      messageId: message.id,
      chatId: conversation.contactId,
      ...(phone ? { phoneNumber: phone } : {}),
      fromMe: message.direction === "outbound",
      timestamp: message.dateAdded,
      pushName: customerNameOf(conversation),
      text,
      kind: media || message.attachments?.length ? "attachment" : "text",
      ...(media ? { media } : {}),
    };
  }

  /**
   * Copia un adjunto de HighLevel a la API (hosts permitidos, 16 MB, tipos de WhatsApp). Sigue
   * redirecciones solo hacia hosts permitidos y, si el servidor no dice el tipo, lo mira en los
   * bytes. Cuando no se puede, deja un registro con el host y el motivo (nunca la URL completa).
   */
  private async copyMedia(url: string, brandId: string): Promise<WhatsAppMediaRef | undefined> {
    const hostOf = (value: string) => {
      try { return new URL(value).hostname; } catch { return "invalido"; }
    };
    const skip = (reason: string, at: string = url) => {
      this.log("wiwo_talk_media_skipped", { reason, host: hostOf(at) });
      return undefined;
    };
    if (!isAllowedMediaUrl(url)) return skip("host_no_permitido");
    try {
      let current = url;
      let response: Response | undefined;
      for (let hop = 0; hop <= MEDIA_MAX_REDIRECTS; hop += 1) {
        response = await (this.options.fetchImpl ?? fetch)(current, {
          redirect: "manual",
          signal: AbortSignal.timeout(MEDIA_TIMEOUT_MS),
        });
        if (response.status < 300 || response.status >= 400) break;
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => undefined);
        if (!location) return skip("redireccion_sin_destino", current);
        const next = new URL(location, current).toString();
        if (!isAllowedMediaUrl(next)) return skip("redireccion_a_host_no_permitido", next);
        current = next;
        response = undefined;
      }
      if (!response) return skip("demasiadas_redirecciones", current);
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return skip(`http_${response.status}`, current);
      }
      const declared = Number(response.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > WHATSAPP_MEDIA_MAX_BYTES) {
        await response.body?.cancel().catch(() => undefined);
        return skip("demasiado_grande", current);
      }
      const declaredMime = baseMime(response.headers.get("content-type") ?? undefined);
      if (!GENERIC_MIME.has(declaredMime) && !mediaKindFor(declaredMime)) {
        await response.body?.cancel().catch(() => undefined);
        return skip("tipo_no_aceptado", current);
      }
      const data = Buffer.from(await response.arrayBuffer());
      if (!data.length || data.length > WHATSAPP_MEDIA_MAX_BYTES) return skip("tamano_invalido", current);
      const mimeType = GENERIC_MIME.has(declaredMime) ? sniffMime(data) ?? declaredMime : declaredMime;
      const kind = mediaKindFor(mimeType);
      if (!kind) return skip("tipo_no_aceptado", current);
      const key = mediaKey(data);
      await this.options.repository.saveWhatsAppMedia({
        key,
        brandId,
        mimeType,
        kind,
        size: data.length,
        data,
        createdAt: new Date(this.now()).toISOString(),
      });
      return { key, mimeType, kind, size: data.length };
    } catch (error) {
      return skip(error instanceof Error && error.name === "TimeoutError" ? "tiempo_agotado" : "error_de_red");
    }
  }

  // ── Agencia: listar subcuentas para conectarlas una a una ─────────────────────────────────

  /** Estado del token de agencia, sin el token. */
  async agencyView(): Promise<{ companyId: string; tokenHint: string; updatedAt: string } | null> {
    const agency = await this.options.repository.getWiwoTalkAgency();
    return agency ? { companyId: agency.companyId, tokenHint: agency.tokenHint, updatedAt: agency.updatedAt } : null;
  }

  /** Guarda (cifrado) el token de agencia después de comprobar que lista subcuentas. */
  /**
   * El Company ID de la agencia, leído de una subcuenta ya conectada (HighLevel lo entrega con los
   * datos de la subcuenta). Boost no lo muestra en pantalla, así que no hay que buscarlo a mano.
   */
  private async detectCompanyId(): Promise<string | undefined> {
    if (this.options.demoMode) return "COMPdemoAgencia";
    for (const connection of await this.list()) {
      try {
        const location = await this.clientFor(connection).getLocation(connection.locationId);
        if (location.companyId) return location.companyId;
      } catch {
        // Esa conexión puede tener el token vencido: se prueba con la siguiente.
      }
    }
    return undefined;
  }

  async setAgency(input: { companyId?: string; token: string; updatedBy: string }): Promise<void> {
    const companyId = input.companyId || await this.detectCompanyId();
    if (!companyId) {
      throw new WiwoTalkServiceError(
        422,
        "WIWO_TALK_COMPANY_ID_UNKNOWN",
        "Conecta primero una subcuenta (por ejemplo MG Motor) para detectar el Company ID de la agencia, o escríbelo.",
      );
    }
    if (!this.options.demoMode) {
      try {
        await new WiwoTalkClient(input.token, this.options.fetchImpl).searchLocations(companyId, { limit: 1 });
      } catch (error) {
        if (error instanceof WiwoTalkError) throw new WiwoTalkServiceError(error.status === 0 ? 502 : 422, error.code, error.message);
        throw error;
      }
    }
    const agency: WiwoTalkAgency = {
      companyId,
      encryptedToken: this.options.vault.encrypt({ token: input.token }),
      tokenHint: input.token.slice(-4),
      updatedBy: input.updatedBy,
      updatedAt: new Date(this.now()).toISOString(),
    };
    await this.options.repository.saveWiwoTalkAgency(agency);
    this.log("wiwo_talk_agency_saved", {});
  }

  async removeAgency(): Promise<void> {
    await this.options.repository.saveWiwoTalkAgency(null);
  }

  /**
   * Todas las subcuentas de la agencia (hasta 1.000), con la conexión que ya tienen en wiwo.sac si
   * alguna. En demo, una lista ficticia.
   */
  async agencyLocations(): Promise<Array<{ id: string; name: string; connectionId?: string; connectionLabel?: string }>> {
    const agency = await this.options.repository.getWiwoTalkAgency();
    if (!agency) throw new WiwoTalkServiceError(409, "WIWO_TALK_AGENCY_MISSING", "Primero guarda el token de la agencia.");
    let locations: Array<{ id: string; name: string }> = [];
    if (this.options.demoMode) {
      locations = ["Cliente Demo Uno", "Cliente Demo Dos", "Cliente Demo Tres"].map((name, index) => ({ id: `LOCdemoAgencia0${index + 1}`, name }));
    } else {
      const token = asText(this.options.vault.decrypt(agency.encryptedToken).token);
      if (!token) throw new WiwoTalkServiceError(500, "WIWO_TALK_SECRETS_INVALID", "El token de la agencia guardado no se puede leer.");
      const client = new WiwoTalkClient(token, this.options.fetchImpl);
      try {
        for (let skip = 0; skip < 1_000; skip += 100) {
          const page = await client.searchLocations(agency.companyId, { skip, limit: 100 });
          locations.push(...page);
          if (page.length < 100) break;
        }
      } catch (error) {
        if (error instanceof WiwoTalkError) throw new WiwoTalkServiceError(error.status === 0 ? 502 : 422, error.code, error.message);
        throw error;
      }
    }
    const connected = new Map((await this.list()).map((connection) => [connection.locationId, connection]));
    return locations
      .map((location) => {
        const connection = connected.get(location.id);
        return {
          ...location,
          ...(connection ? { connectionId: connection.id, connectionLabel: connection.label } : {}),
        };
      })
      .sort((left, right) => left.name.localeCompare(right.name, "es"));
  }

  /** Envía la respuesta aprobada por una persona. Lanza WiwoTalkError si HighLevel la rechaza. */
  async sendReply(connectionId: string, contactId: string, text: string): Promise<{ messageId: string; conversationId?: string }> {
    const connection = await this.require(connectionId);
    if (connection.status === "paused") {
      throw new WiwoTalkServiceError(409, "WIWO_TALK_PAUSED", "La conexión de WiWO Talk está en pausa.");
    }
    return this.clientFor(connection).sendWhatsApp(contactId, text);
  }

  /** Deja la conversación leída también en WiWO Talk (cortesía: un fallo no se muestra). */
  async markRead(connectionId: string, conversationId: string): Promise<boolean> {
    const connection = await this.find(connectionId);
    if (!connection || connection.status !== "active" || this.options.demoMode) return false;
    try {
      await this.clientFor(connection).markConversationRead(conversationId, connection.locationId);
      return true;
    } catch {
      return false;
    }
  }

  /** Conciliación periódica de todas las conexiones activas, una tras otra. */
  startScheduler(intervalMinutes: number): void {
    if (this.options.demoMode || intervalMinutes <= 0 || this.schedulerTimer) return;
    const tick = async () => {
      for (const connection of await this.list().catch(() => [] as WiwoTalkConnection[])) {
        if (connection.status === "paused") continue;
        await this.syncNow(connection.id).catch(() => undefined);
      }
    };
    this.schedulerTimer = setInterval(() => void tick(), intervalMinutes * 60_000);
    this.schedulerTimer.unref?.();
  }

  /** Detiene la conciliación y espera las lecturas en curso (para cerrar sin escrituras a medias). */
  async stop(): Promise<void> {
    if (this.schedulerTimer) clearInterval(this.schedulerTimer);
    this.schedulerTimer = undefined;
    for (const timer of this.pendingWebhooks.values()) clearTimeout(timer);
    this.pendingWebhooks.clear();
    await Promise.allSettled([...this.running.values()]);
  }

  /** Solo demo: un mensaje ficticio por el mismo camino que uno real. */
  async simulateInbound(id: string, text?: string): Promise<{ created: number }> {
    const connection = await this.require(id);
    const brand = await this.brandOf(connection);
    const conversation: WiwoTalkConversation = { id: `demo-conv-${id.slice(0, 8)}`, contactId: `demo-contact-${id.slice(0, 8)}`, fullName: "Cliente de prueba WiWO Talk", phone: "+0055500000" };
    const message: WiwoTalkMessage = {
      id: `demo-${randomUUID()}`,
      direction: "inbound",
      messageType: "TYPE_WHATSAPP",
      body: text ?? "Hola, ¿tienen disponibilidad para una prueba de manejo?",
      dateAdded: new Date(this.now()).toISOString(),
    };
    const normalized = await this.normalize(message, conversation, brand);
    const interaction = buildWhatsAppInteraction(normalized, { id: connection.id, label: connection.label }, brand);
    interaction.customerName = customerNameOf(conversation);
    interaction.customerHandle = conversation.phone!;
    interaction.metricoolRef!.whatsapp!.provider = "wiwo_talk";
    interaction.metricoolRef!.whatsapp!.talkConversationId = conversation.id;
    const result = await this.options.ingest(brand, [interaction]);
    return { created: result.created };
  }
}
