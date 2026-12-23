/**
 * Cliente de la API v2 de HighLevel (WiWO Talk es HighLevel con marca blanca), con el token de
 * integración privada de una subcuenta. Solo corre en la API: el token nunca llega al navegador
 * ni a los registros. Toda llamada va a services.leadconnectorhq.com (no al dominio de la marca).
 */
import { setTimeout as delay } from "node:timers/promises";

export const WIWO_TALK_API_BASE = "https://services.leadconnectorhq.com";
/** Cabecera `Version` por grupo de endpoints, como indica la guía de integración. */
const VERSION_CONVERSATIONS = "2021-04-15";
const VERSION_DEFAULT = "2021-07-28";
/** Páginas de 500 mensajes al buscar a quién corresponde cada foto de Instagram. */
const MAX_EXPORT_PAGES = 4;
const REQUEST_TIMEOUT_MS = 15_000;
/** Reintentos ante 429 (límite de 100 solicitudes cada 10 s por token y subcuenta). */
const MAX_RATE_LIMIT_RETRIES = 3;
const MAX_RATE_LIMIT_WAIT_MS = 10_000;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class WiwoTalkError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = "WiwoTalkError";
  }
}

export interface WiwoTalkConversation {
  id: string;
  contactId: string;
  fullName?: string;
  contactName?: string;
  phone?: string;
  lastMessageType?: string;
  /** Milisegundos desde 1970 (HighLevel lo entrega como número o texto). */
  lastMessageDate?: number;
  unreadCount?: number;
}

/** Contacto con lo justo para reconocer a la persona y su foto de perfil. */
export interface WiwoTalkPhotoContact {
  contactId: string;
  names: string[];
  photoUrl?: string;
}

export interface WiwoTalkInstagramMessage {
  contactId: string;
  /** Vacío en menciones en historias, publicaciones compartidas y adjuntos. */
  body: string;
  outbound?: boolean;
  /** Epoch en milisegundos. */
  at: number;
}

export interface WiwoTalkMessage {
  id: string;
  conversationId?: string;
  contactId?: string;
  direction: "inbound" | "outbound";
  messageType?: string;
  body?: string;
  contentType?: string;
  attachments?: string[];
  /** ISO 8601. */
  dateAdded: string;
  status?: string;
  /** Quién lo envió: usuario de HighLevel (persona) o ninguno (bot, workflow, campaña). */
  userId?: string;
  source?: string;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function asEpochMs(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric;
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function toConversation(raw: Record<string, unknown>): WiwoTalkConversation | undefined {
  const id = asString(raw.id);
  const contactId = asString(raw.contactId);
  if (!id || !contactId) return undefined;
  const lastMessageDate = asEpochMs(raw.lastMessageDate);
  return {
    id,
    contactId,
    ...(asString(raw.fullName) ? { fullName: asString(raw.fullName) } : {}),
    ...(asString(raw.contactName) ? { contactName: asString(raw.contactName) } : {}),
    ...(asString(raw.phone) ? { phone: asString(raw.phone) } : {}),
    ...(asString(raw.lastMessageType) ? { lastMessageType: asString(raw.lastMessageType) } : {}),
    ...(lastMessageDate !== undefined ? { lastMessageDate } : {}),
    ...(typeof raw.unreadCount === "number" ? { unreadCount: raw.unreadCount } : {}),
  };
}

function toPhotoContact(raw: Record<string, unknown>, id: unknown): WiwoTalkPhotoContact | undefined {
  const contactId = asString(id);
  if (!contactId) return undefined;
  const joined = [asString(raw.firstName), asString(raw.lastName)].filter(Boolean).join(" ");
  const names = [raw.contactName, raw.fullName, raw.name, joined].map(asString).filter((name): name is string => Boolean(name));
  return {
    contactId,
    names: [...new Set(names)],
    ...(asString(raw.profilePhoto) ? { photoUrl: asString(raw.profilePhoto) } : {}),
  };
}

function toMessage(raw: Record<string, unknown>): WiwoTalkMessage | undefined {
  const id = asString(raw.id);
  const direction = raw.direction === "inbound" || raw.direction === "outbound" ? raw.direction : undefined;
  const dateMs = asEpochMs(raw.dateAdded);
  if (!id || !direction || dateMs === undefined) return undefined;
  const attachments = Array.isArray(raw.attachments)
    ? raw.attachments.filter((item): item is string => typeof item === "string" && item.startsWith("https://"))
    : [];
  return {
    id,
    direction,
    dateAdded: new Date(dateMs).toISOString(),
    ...(asString(raw.conversationId) ? { conversationId: asString(raw.conversationId) } : {}),
    ...(asString(raw.contactId) ? { contactId: asString(raw.contactId) } : {}),
    ...(asString(raw.messageType) ? { messageType: asString(raw.messageType) } : {}),
    ...(typeof raw.body === "string" ? { body: raw.body } : {}),
    ...(asString(raw.contentType) ? { contentType: asString(raw.contentType) } : {}),
    ...(attachments.length ? { attachments } : {}),
    ...(asString(raw.status) ? { status: asString(raw.status) } : {}),
    ...(asString(raw.userId) ? { userId: asString(raw.userId) } : {}),
    ...(asString(raw.source) ? { source: asString(raw.source) } : {}),
  };
}

/** Solo WhatsApp: la subcuenta puede tener SMS, correo, llamadas o Instagram en la misma conversación. */
export function isWhatsAppMessage(message: Pick<WiwoTalkMessage, "messageType">): boolean {
  return (message.messageType ?? "").toUpperCase().replace(/^TYPE_/, "") === "WHATSAPP";
}

export class WiwoTalkClient {
  constructor(
    private readonly token: string,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly sleep: (ms: number) => Promise<unknown> = (ms) => delay(ms),
  ) {}

  private async request<T>(
    method: "GET" | "POST" | "PUT",
    path: string,
    options: { query?: Record<string, string | number | undefined>; body?: unknown; version?: string } = {},
  ): Promise<T> {
    const url = new URL(path, WIWO_TALK_API_BASE);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
    }
    for (let attempt = 0; ; attempt += 1) {
      let response: Response;
      try {
        response = await this.fetchImpl(url.toString(), {
          method,
          headers: {
            Authorization: `Bearer ${this.token}`,
            Version: options.version ?? VERSION_DEFAULT,
            Accept: "application/json",
            ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          redirect: "error",
        });
      } catch {
        throw new WiwoTalkError(0, "WIWO_TALK_UNREACHABLE", "No se pudo conectar con WiWO Talk.");
      }
      if (response.status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
        // Sin Retry-After: si se acabó el cupo diario no tiene sentido esperar; si no, la ventana es de 10 s.
        if (response.headers.get("x-ratelimit-daily-remaining") === "0") {
          throw new WiwoTalkError(429, "WIWO_TALK_DAILY_LIMIT", "Se acabó el cupo diario de la API de WiWO Talk.");
        }
        const interval = Number(response.headers.get("x-ratelimit-interval-milliseconds")) || MAX_RATE_LIMIT_WAIT_MS;
        await this.sleep(Math.min(MAX_RATE_LIMIT_WAIT_MS, interval) * (attempt + 1) / MAX_RATE_LIMIT_RETRIES);
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new WiwoTalkError(response.status, codeFor(response.status), messageFor(response.status));
      }
      return await response.json().catch(() => ({})) as T;
    }
  }

  /** Comprueba el token y la subcuenta; devuelve su nombre. */
  async getLocation(locationId: string): Promise<{ id: string; name?: string; companyId?: string }> {
    const payload = await this.request<{ location?: Record<string, unknown> }>("GET", `/locations/${encodeURIComponent(locationId)}`);
    const id = asString(payload.location?.id) ?? locationId;
    const name = asString(payload.location?.name);
    // La subcuenta trae el id de su agencia: sirve para listar las demás sin pedirlo a mano.
    const companyId = asString(payload.location?.companyId);
    return { id, ...(name ? { name } : {}), ...(companyId ? { companyId } : {}) };
  }

  /**
   * Subcuentas de una agencia (token de agencia con `locations.readonly`), de a una página.
   * Devuelve id y nombre; nada de conversaciones.
   */
  async searchLocations(companyId: string, options: { skip?: number; limit?: number } = {}): Promise<Array<{ id: string; name: string }>> {
    const payload = await this.request<{ locations?: unknown[] }>("GET", "/locations/search", {
      query: { companyId, skip: options.skip ?? 0, limit: options.limit ?? 100, order: "asc" },
    });
    return (payload.locations ?? [])
      .map((item) => {
        const record = item && typeof item === "object" ? item as Record<string, unknown> : {};
        const id = asString(record.id) ?? asString(record._id);
        const name = asString(record.name) ?? id;
        return id && name ? { id, name } : undefined;
      })
      .filter((item): item is { id: string; name: string } => Boolean(item));
  }

  /** Conversaciones con actividad más reciente primero. */
  async searchConversations(locationId: string, options: { contactId?: string; limit?: number } = {}): Promise<WiwoTalkConversation[]> {
    const payload = await this.request<{ conversations?: unknown[] }>("GET", "/conversations/search", {
      version: VERSION_CONVERSATIONS,
      query: {
        locationId,
        contactId: options.contactId,
        limit: options.limit ?? 20,
        sort: "desc",
        sortBy: "last_message_date",
      },
    });
    return (payload.conversations ?? [])
      .map((item) => (item && typeof item === "object" ? toConversation(item as Record<string, unknown>) : undefined))
      .filter((item): item is WiwoTalkConversation => Boolean(item));
  }

  /**
   * Mensajes de Instagram recientes de la subcuenta con su contacto, del más nuevo al más antiguo
   * (permiso `conversations/message.readonly`). Sirve para reconocer a la persona: WiWO Talk guarda
   * su nombre visible, no el usuario de Instagram.
   */
  async recentInstagramMessages(locationId: string, since: string): Promise<WiwoTalkInstagramMessage[]> {
    const found: WiwoTalkInstagramMessage[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_EXPORT_PAGES; page += 1) {
      const payload = await this.request<{ messages?: unknown[]; nextCursor?: string | null }>("GET", "/conversations/messages/export", {
        query: { locationId, channel: "Instagram", limit: 500, sortBy: "createdAt", sortOrder: "desc", startDate: since, cursor },
      });
      for (const item of payload.messages ?? []) {
        if (!item || typeof item !== "object") continue;
        const raw = item as Record<string, unknown>;
        const contactId = asString(raw.contactId);
        const at = asEpochMs(raw.dateAdded);
        if (!contactId || at === undefined) continue;
        found.push({ contactId, body: asString(raw.body) ?? "", at, ...(raw.direction === "outbound" ? { outbound: true } : {}) });
      }
      cursor = asString(payload.nextCursor);
      if (!cursor || !payload.messages?.length) break;
    }
    return found;
  }

  /** Foto de perfil de un contacto (permiso `contacts.readonly`). */
  async contactPhoto(contactId: string): Promise<string | undefined> {
    const payload = await this.request<{ contact?: Record<string, unknown> }>("GET", `/contacts/${encodeURIComponent(contactId)}`);
    return asString(payload.contact?.profilePhoto);
  }

  /**
   * Contactos que calzan exacto con un nombre, con su foto (permiso `contacts.readonly`). La lista
   * puede venir sin foto: en ese caso se lee el contacto.
   */
  async findPhotoContacts(locationId: string, name: string): Promise<WiwoTalkPhotoContact[]> {
    const payload = await this.request<{ contacts?: unknown[] }>("GET", "/contacts/", { query: { locationId, query: name, limit: 10 } });
    const wanted = name.toLowerCase();
    const found = (payload.contacts ?? [])
      .map((item) => (item && typeof item === "object" ? toPhotoContact(item as Record<string, unknown>, (item as Record<string, unknown>).id) : undefined))
      .filter((item): item is WiwoTalkPhotoContact => Boolean(item))
      .filter((item) => item.names.some((value) => value.replace(/^@/, "").toLowerCase() === wanted));
    if (found.length !== 1 || found[0]!.photoUrl) return found;
    const photoUrl = await this.contactPhoto(found[0]!.contactId);
    return [photoUrl ? { ...found[0]!, photoUrl } : found[0]!];
  }

  /** Mensajes de WhatsApp de una conversación, del más nuevo al más antiguo. */
  async listMessages(conversationId: string, options: { limit?: number; lastMessageId?: string } = {}): Promise<{
    messages: WiwoTalkMessage[];
    nextPage: boolean;
    lastMessageId?: string;
  }> {
    const payload = await this.request<{ messages?: { messages?: unknown[]; nextPage?: boolean; lastMessageId?: string } }>(
      "GET",
      `/conversations/${encodeURIComponent(conversationId)}/messages`,
      {
        version: VERSION_CONVERSATIONS,
        query: { limit: options.limit ?? 50, lastMessageId: options.lastMessageId, type: "TYPE_WHATSAPP" },
      },
    );
    const page = payload.messages ?? {};
    const messages = (page.messages ?? [])
      .map((item) => (item && typeof item === "object" ? toMessage(item as Record<string, unknown>) : undefined))
      .filter((item): item is WiwoTalkMessage => Boolean(item));
    return {
      messages,
      nextPage: page.nextPage === true,
      ...(asString(page.lastMessageId) ? { lastMessageId: asString(page.lastMessageId) } : {}),
    };
  }

  /** Envía un WhatsApp de texto a un contacto. Meta exige que esté dentro de las 24 h. */
  async sendWhatsApp(contactId: string, message: string): Promise<{ messageId: string; conversationId?: string }> {
    const payload = await this.request<Record<string, unknown>>("POST", "/conversations/messages", {
      version: VERSION_CONVERSATIONS,
      body: { type: "WhatsApp", contactId, message },
    });
    const messageId = asString(payload.messageId);
    if (!messageId) throw new WiwoTalkError(502, "WIWO_TALK_SEND_UNCONFIRMED", "WiWO Talk no confirmó el envío.");
    const conversationId = asString(payload.conversationId);
    return { messageId, ...(conversationId ? { conversationId } : {}) };
  }

  /** Campos personalizados de contacto de la subcuenta (id, nombre y clave). */
  async listContactFields(locationId: string): Promise<Array<{ id: string; name: string; fieldKey?: string }>> {
    const payload = await this.request<{ customFields?: unknown[] }>("GET", `/locations/${encodeURIComponent(locationId)}/customFields`, {
      query: { model: "contact" },
    });
    return (payload.customFields ?? [])
      .map((item) => {
        const record = item && typeof item === "object" ? item as Record<string, unknown> : {};
        const id = asString(record.id);
        const name = asString(record.name);
        const fieldKey = asString(record.fieldKey);
        return id && name ? { id, name, ...(fieldKey ? { fieldKey } : {}) } : undefined;
      })
      .filter((item): item is { id: string; name: string; fieldKey?: string } => Boolean(item));
  }

  /** Crea un campo de texto largo en los contactos de la subcuenta. */
  async createContactField(locationId: string, name: string): Promise<{ id: string; fieldKey?: string }> {
    const payload = await this.request<{ customField?: Record<string, unknown> }>("POST", `/locations/${encodeURIComponent(locationId)}/customFields`, {
      body: { name, dataType: "LARGE_TEXT", model: "contact" },
    });
    const id = asString(payload.customField?.id);
    if (!id) throw new WiwoTalkError(502, "WIWO_TALK_FIELD_UNCONFIRMED", "WiWO Talk no confirmó el campo del contacto.");
    const fieldKey = asString(payload.customField?.fieldKey);
    return { id, ...(fieldKey ? { fieldKey } : {}) };
  }

  /** Escribe un campo personalizado del contacto (texto). */
  async setContactField(contactId: string, fieldId: string, value: string): Promise<void> {
    await this.request("PUT", `/contacts/${encodeURIComponent(contactId)}`, {
      body: { customFields: [{ id: fieldId, field_value: value }] },
    });
  }

  /** Deja la conversación sin mensajes por leer en WiWO Talk. */
  async markConversationRead(conversationId: string, locationId: string): Promise<void> {
    await this.request("PUT", `/conversations/${encodeURIComponent(conversationId)}`, {
      version: VERSION_CONVERSATIONS,
      body: { locationId, unreadCount: 0 },
    });
  }
}

function codeFor(status: number): string {
  if (status === 401) return "WIWO_TALK_TOKEN_INVALID";
  if (status === 403) return "WIWO_TALK_SCOPE_MISSING";
  if (status === 404) return "WIWO_TALK_NOT_FOUND";
  if (status === 422 || status === 400) return "WIWO_TALK_REJECTED";
  if (status === 429) return "WIWO_TALK_RATE_LIMITED";
  return "WIWO_TALK_UNAVAILABLE";
}

function messageFor(status: number): string {
  if (status === 401) return "WiWO Talk rechazó el token: revisa que esté vigente.";
  if (status === 403) return "Al token le falta un permiso (scope) en WiWO Talk.";
  if (status === 404) return "WiWO Talk no encontró la subcuenta o la conversación.";
  if (status === 422 || status === 400) return "WiWO Talk rechazó el mensaje (por ejemplo, fuera de la ventana de 24 h de WhatsApp).";
  if (status === 429) return "WiWO Talk pidió esperar: demasiadas solicitudes.";
  return "WiWO Talk no respondió correctamente.";
}
