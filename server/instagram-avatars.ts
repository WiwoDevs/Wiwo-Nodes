/**
 * Foto de perfil de quien escribe por Instagram (pedido del usuario, diciembre 2026).
 *
 * Metricool no la entrega en Instagram (solo trae la de la propia marca). WiWO Talk (HighLevel) sí:
 * al estar conectado a Meta recibe la foto de quien le escribió a la marca y la deja en
 * `profilePhoto` del contacto. Quien solo comentó no la tiene: Meta no la da hasta que escribe.
 *
 * Usa la conexión por marca de «Instagram · Respuesta privada» (`comment_dm_connections`), solo
 * lectura. El enlace vence a los pocos días, así que se descarga enseguida y queda la copia de
 * wiwo.sac (la misma de las miniaturas, `/api/media/image/:key`). Nunca trae chats ni escribe.
 *
 * Para no poner la foto de otra persona, el contacto debe calzar exacto: su nombre es el usuario de
 * Instagram que trae Metricool, o su último mensaje es el mismo texto a la misma hora.
 */
import { contactKeyFor } from "./inbox-contacts.js";
import { isCacheableThumbnailUrl } from "./post-thumbnails.js";
import type { SacFlowRepository } from "./repository-contract.js";
import type { CommentDmConnection, Interaction } from "./types.js";
import { WiwoTalkError, type WiwoTalkClient, type WiwoTalkPhotoContact } from "./wiwo-talk/client.js";

const DAY_MS = 24 * 60 * 60 * 1_000;
/** Solo personas con actividad reciente: las fotos más antiguas ya vencieron en WiWO Talk. */
const RECENT_MS = 7 * DAY_MS;
/** Búsquedas por nombre por marca y pasada (la API permite 100 solicitudes cada 10 s). */
const MAX_LOOKUPS = 15;
/** Quien no calzó o no tiene foto se vuelve a buscar pasado este tiempo. */
const RETRY_MS = 6 * 60 * 60 * 1_000;
const MESSAGE_WINDOW_MS = 2 * 60_000;
const MAX_REMEMBERED = 20_000;

/** Usuario de Instagram de la persona, o undefined si solo hay un nombre o un id numérico. */
export function instagramUsername(item: Pick<Interaction, "customerName" | "customerHandle">): string | undefined {
  for (const value of [item.customerHandle, item.customerName]) {
    const clean = (value ?? "").trim().replace(/^@/, "").toLowerCase();
    if (/^[a-z0-9._]{1,30}$/.test(clean) && !/^\d+$/.test(clean) && clean !== "usuario") return clean;
  }
  return undefined;
}

export interface AvatarPerson {
  contactKey: string;
  username?: string;
  /** Interacción donde se anota la foto (el mensaje más reciente de la persona). */
  latest: Interaction;
  messages: Interaction[];
}

/** Personas de Instagram con un DM reciente que aún no tienen foto. */
export function peopleWithoutPicture(interactions: Interaction[], now: number): AvatarPerson[] {
  const people = new Map<string, AvatarPerson & { hasPicture: boolean }>();
  for (const item of interactions) {
    if (item.channel !== "instagram" || item.type !== "dm") continue;
    const key = contactKeyFor(item);
    const person = people.get(key) ?? { contactKey: key, latest: item, messages: [], hasPicture: false };
    person.messages.push(item);
    if (item.metricoolRef?.customerPictureUrl) person.hasPicture = true;
    if (item.direction === "inbound") {
      person.username ??= instagramUsername(item);
      if (person.latest.direction !== "inbound" || item.createdAt > person.latest.createdAt) person.latest = item;
    }
    people.set(key, person);
  }
  return [...people.values()]
    .filter((person) => !person.hasPicture && person.latest.direction === "inbound" && now - Date.parse(person.latest.createdAt) <= RECENT_MS)
    .sort((left, right) => right.latest.createdAt.localeCompare(left.latest.createdAt));
}

const sameName = (contact: WiwoTalkPhotoContact, username: string) =>
  contact.names.some((name) => name.trim().replace(/^@/, "").toLowerCase() === username);

const plain = (text: string) => text.replace(/\s+/g, " ").trim();

/** Contacto de WiWO Talk que es, sin dudas, esta persona. */
export function matchPhotoContact(person: AvatarPerson, contacts: WiwoTalkPhotoContact[]): WiwoTalkPhotoContact | undefined {
  const named = person.username ? contacts.filter((contact) => sameName(contact, person.username!)) : [];
  if (named.length === 1) return named[0];
  if (named.length > 1) return undefined;
  const byMessage = contacts.filter((contact) => {
    const body = plain(contact.lastMessageBody ?? "");
    if (body.length < 4 || contact.lastMessageDate === undefined) return false;
    return person.messages.some((item) => plain(item.text) === body
      && Math.abs(Date.parse(item.createdAt) - contact.lastMessageDate!) <= MESSAGE_WINDOW_MS);
  });
  return byMessage.length === 1 ? byMessage[0] : undefined;
}

export interface InstagramAvatarSyncOptions {
  repository: Pick<SacFlowRepository, "listInteractions" | "updateMessageDetail">;
  connections: () => Promise<CommentDmConnection[]>;
  client: (connection: CommentDmConnection) => Pick<WiwoTalkClient, "recentPhotoContacts" | "findPhotoContacts">;
  /** Descarga y guarda la copia de la foto; false si no se pudo. */
  store: (person: { accountId: string; contactKey: string; brandId: string }, url: string) => Promise<boolean>;
  log?: (event: string, detail: Record<string, unknown>) => void;
  now?: () => number;
}

export class InstagramAvatarSync {
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;
  private readonly tried = new Map<string, number>();

  constructor(private readonly options: InstagramAvatarSyncOptions) {}

  start(intervalMs = 5 * 60_000): void {
    if (this.timer || intervalMs <= 0) return;
    this.timer = setInterval(() => { void this.runOnce(); }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Una pasada por todas las marcas conectadas; devuelve cuántas fotos guardó. */
  async runOnce(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let saved = 0;
    try {
      for (const connection of await this.options.connections()) {
        if (connection.status !== "active") continue;
        try {
          saved += await this.syncBrand(connection);
        } catch (error) {
          this.options.log?.("instagram_avatars_failed", {
            brandId: connection.brandId,
            code: error instanceof WiwoTalkError ? error.code : "UNKNOWN",
          });
        }
      }
    } catch {
      this.options.log?.("instagram_avatars_failed", { code: "CONNECTIONS" });
    } finally {
      this.running = false;
    }
    return saved;
  }

  private async syncBrand(connection: CommentDmConnection): Promise<number> {
    const now = this.options.now?.() ?? Date.now();
    const interactions = await this.options.repository.listInteractions({
      brandId: connection.brandId,
      channel: "instagram",
      type: "dm",
      from: new Date(now - RECENT_MS).toISOString(),
    });
    const people = peopleWithoutPicture(interactions, now)
      .filter((person) => now - (this.tried.get(person.contactKey) ?? 0) > RETRY_MS);
    if (!people.length) return 0;
    const client = this.options.client(connection);
    // El permiso de conversaciones es opcional en esta conexión: sin él se busca por nombre.
    let recent: WiwoTalkPhotoContact[] = [];
    let recentError: string | undefined;
    try {
      recent = await client.recentPhotoContacts(connection.locationId);
    } catch (error) {
      if (!(error instanceof WiwoTalkError)) throw error;
      recentError = error.code;
    }
    let lookups = 0;
    let saved = 0;
    let withoutPhoto = 0;
    let unmatched = 0;
    for (const person of people) {
      let contact = matchPhotoContact(person, recent);
      if (!contact?.photoUrl && person.username) {
        if (lookups >= MAX_LOOKUPS) continue;
        lookups += 1;
        contact = matchPhotoContact(person, await client.findPhotoContacts(connection.locationId, person.username)) ?? contact;
      }
      this.remember(person.contactKey, now);
      if (!contact) { unmatched += 1; continue; }
      const url = contact.photoUrl;
      if (!isCacheableThumbnailUrl(url)) { withoutPhoto += 1; continue; }
      const stored = await this.options.store(
        { accountId: person.latest.accountId, contactKey: person.contactKey, brandId: connection.brandId }, url,
      );
      if (!stored) { withoutPhoto += 1; continue; }
      await this.options.repository.updateMessageDetail(person.latest.id, (item) => {
        if (item.metricoolRef?.customerPictureUrl) return false;
        item.metricoolRef = { ...item.metricoolRef, customerPictureUrl: url };
        return true;
      });
      saved += 1;
    }
    // Solo conteos: nunca nombres, usuarios ni enlaces.
    this.options.log?.("instagram_avatars_synced", {
      brandId: connection.brandId, saved, withoutPhoto, unmatched, ...(recentError ? { conversations: recentError } : {}),
    });
    return saved;
  }

  private remember(key: string, at: number): void {
    this.tried.delete(key);
    this.tried.set(key, at);
    if (this.tried.size > MAX_REMEMBERED) this.tried.delete(this.tried.keys().next().value!);
  }
}
