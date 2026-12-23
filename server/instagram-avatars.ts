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
 * WiWO Talk guarda el nombre visible de la persona («Ana Pérez») y Metricool su usuario, así que se la
 * reconoce por sus mensajes: el mismo texto a la misma hora (permiso `conversations/message.readonly`).
 * Una mención en historia, publicación compartida o adjunto no trae texto: ahí vale la hora (±10 s) si
 * hay una sola persona posible. Sin ese permiso solo queda el nombre, cuando es igual al usuario. Ante la duda no se pone foto.
 */
import { contactKeyFor } from "./inbox-contacts.js";
import { metricoolContentContextForDisplay } from "./metricool-content.js";
import { isCacheableThumbnailUrl } from "./post-thumbnails.js";
import type { SacFlowRepository } from "./repository-contract.js";
import type { CommentDmConnection, Interaction } from "./types.js";
import { WiwoTalkError, type WiwoTalkClient, type WiwoTalkInstagramMessage, type WiwoTalkPhotoContact } from "./wiwo-talk/client.js";

const DAY_MS = 24 * 60 * 60 * 1_000;
/** Solo personas con actividad reciente: las fotos más antiguas ya vencieron en WiWO Talk. */
const RECENT_MS = 7 * DAY_MS;
/** Contactos que se leen por marca y pasada (la API permite 100 solicitudes cada 10 s). */
const MAX_LOOKUPS = 30;
/** Quien no calzó o no tiene foto se vuelve a buscar pasado este tiempo. */
const RETRY_MS = 6 * 60 * 60 * 1_000;
const MESSAGE_WINDOW_MS = 2 * 60_000;
/** Menciones, publicaciones compartidas y adjuntos no traen texto: solo vale la hora casi exacta. */
const TEXTLESS_WINDOW_MS = 10_000;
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
  hasPicture: boolean;
}

/** Personas de Instagram con un DM reciente, con foto o sin ella, de la más reciente a la más antigua. */
export function recentInstagramPeople(interactions: Interaction[], now: number): AvatarPerson[] {
  const people = new Map<string, AvatarPerson>();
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
    .filter((person) => person.latest.direction === "inbound" && now - Date.parse(person.latest.createdAt) <= RECENT_MS)
    .sort((left, right) => right.latest.createdAt.localeCompare(left.latest.createdAt));
}

const sameName = (contact: WiwoTalkPhotoContact, username: string) =>
  contact.names.some((name) => name.trim().replace(/^@/, "").toLowerCase() === username);

const plain = (text: string) => text.replace(/\s+/g, " ").trim();

/** Contacto cuyo nombre es el usuario de Instagram de la persona; con dos o más, ninguno. */
export function matchByName(person: AvatarPerson, contacts: WiwoTalkPhotoContact[]): WiwoTalkPhotoContact | undefined {
  const named = person.username ? contacts.filter((contact) => sameName(contact, person.username!)) : [];
  return named.length === 1 ? named[0] : undefined;
}

/** Mensaje de la persona sin texto propio (Metricool pone una frase genérica en su lugar). */
const isTextless = (item: Interaction) => item.direction === "inbound"
  && (!plain(item.text) || metricoolContentContextForDisplay(item.text, item.metricoolRef?.contentContext).kind !== "text");

/**
 * Contacto de cada persona según sus mensajes (clave: `contactKey`). Cuenta cuántos mensajes calzan
 * en texto y hora, o solo en la hora si ninguno trae texto; debe haber un solo contacto con más coincidencias y no puede ser el de otra persona.
 */
export function matchByMessages(people: AvatarPerson[], messages: WiwoTalkInstagramMessage[]): Map<string, string> {
  const byText = new Map<string, WiwoTalkInstagramMessage[]>();
  for (const message of messages) {
    const text = plain(message.body);
    if (text.length < 2) continue;
    byText.set(text, [...(byText.get(text) ?? []), message]);
  }
  // Lo que queda por explicar en WiWO Talk: recibido y cuyo texto no es el de ningún mensaje conocido.
  const texts = new Set(people.flatMap((person) => person.messages.filter((item) => !isTextless(item)).map((item) => plain(item.text))));
  const unexplained = messages.filter((message) => !message.outbound && !texts.has(plain(message.body)));
  const textless = people.flatMap((person) => person.messages.filter(isTextless)
    .map((item) => ({ key: person.contactKey, at: Date.parse(item.createdAt) })));
  const near = (left: number, right: number) => Math.abs(left - right) <= TEXTLESS_WINDOW_MS;
  const chosen = new Map<string, string>();
  const owners = new Map<string, number>();
  for (const person of people) {
    const scores = new Map<string, number>();
    for (const item of person.messages) {
      const at = Date.parse(item.createdAt);
      const contacts = new Set((byText.get(plain(item.text)) ?? [])
        .filter((message) => Math.abs(message.at - at) <= MESSAGE_WINDOW_MS)
        .map((message) => message.contactId));
      for (const contactId of contacts) scores.set(contactId, (scores.get(contactId) ?? 0) + 1);
    }
    if (!scores.size) {
      for (const own of textless.filter((item) => item.key === person.contactKey)) {
        if (textless.some((other) => other.key !== own.key && near(other.at, own.at))) continue;
        const contacts = new Set(unexplained.filter((message) => near(message.at, own.at)).map((message) => message.contactId));
        if (contacts.size !== 1) continue;
        const [contactId] = contacts;
        scores.set(contactId!, (scores.get(contactId!) ?? 0) + 1);
      }
    }
    const ranked = [...scores].sort((left, right) => right[1] - left[1]);
    if (!ranked.length || ranked[1]?.[1] === ranked[0]![1]) continue;
    const contactId = ranked[0]![0];
    chosen.set(person.contactKey, contactId);
    owners.set(contactId, (owners.get(contactId) ?? 0) + 1);
  }
  for (const [key, contactId] of chosen) if (owners.get(contactId)! > 1) chosen.delete(key);
  return chosen;
}

/** `missing_permission`: el token no puede leer mensajes y casi nadie se reconoce. */
export type InstagramPhotoAccess = "ok" | "missing_permission";

export interface InstagramAvatarSyncOptions {
  repository: Pick<SacFlowRepository, "listInteractions" | "updateMessageDetail">;
  connections: () => Promise<CommentDmConnection[]>;
  client: (connection: CommentDmConnection) => Pick<WiwoTalkClient, "recentInstagramMessages" | "contactPhoto" | "findPhotoContacts">;
  /** Descarga y guarda la copia de la foto; false si no se pudo. */
  store: (person: { accountId: string; contactKey: string; brandId: string }, url: string) => Promise<boolean>;
  log?: (event: string, detail: Record<string, unknown>) => void;
  now?: () => number;
}

export class InstagramAvatarSync {
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;
  private readonly tried = new Map<string, number>();
  private readonly accessByBrand = new Map<string, InstagramPhotoAccess>();

  constructor(private readonly options: InstagramAvatarSyncOptions) {}

  start(intervalMs = 5 * 60_000): void {
    if (this.timer || intervalMs <= 0) return;
    this.timer = setInterval(() => { void this.runOnce(); }, intervalMs);
    this.timer.unref?.();
  }

  /** Si el token de la marca alcanza para reconocer a las personas; undefined si aún no se probó. */
  access(brandId: string): InstagramPhotoAccess | undefined {
    return this.accessByBrand.get(brandId);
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
    const people = recentInstagramPeople(interactions, now);
    const waiting = people.filter((person) => !person.hasPicture);
    if (!waiting.length) return 0;
    const client = this.options.client(connection);
    let contactOf = new Map<string, string>();
    let canReadMessages = true;
    try {
      contactOf = matchByMessages(people, await client.recentInstagramMessages(connection.locationId, new Date(now - RECENT_MS).toISOString()));
      this.accessByBrand.set(connection.brandId, "ok");
    } catch (error) {
      if (!(error instanceof WiwoTalkError) || error.code !== "WIWO_TALK_SCOPE_MISSING" && error.code !== "WIWO_TALK_TOKEN_INVALID") throw error;
      canReadMessages = false;
      this.accessByBrand.set(connection.brandId, "missing_permission");
    }
    let lookups = 0;
    let saved = 0;
    let withoutPhoto = 0;
    let unmatched = 0;
    for (const person of waiting) {
      const known = contactOf.get(person.contactKey);
      // Al reconocerla por sus mensajes se intenta enseguida, aunque antes no calzara por nombre.
      const attempt = `${known ? "mensajes" : "nombre"}:${person.contactKey}`;
      if (now - (this.tried.get(attempt) ?? 0) <= RETRY_MS) continue;
      if (!known && !person.username) { unmatched += 1; continue; }
      if (lookups >= MAX_LOOKUPS) break;
      lookups += 1;
      this.remember(attempt, now);
      const url = known
        ? await client.contactPhoto(known)
        : await (async () => {
            const contact = matchByName(person, await client.findPhotoContacts(connection.locationId, person.username!));
            if (!contact) unmatched += 1;
            return contact ? contact.photoUrl ?? "" : undefined;
          })();
      if (!known && url === undefined) continue;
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
    if (!lookups) return 0;
    // Solo conteos: nunca nombres, usuarios ni enlaces.
    this.options.log?.("instagram_avatars_synced", {
      brandId: connection.brandId, saved, withoutPhoto, unmatched, canReadMessages,
    });
    return saved;
  }

  private remember(key: string, at: number): void {
    this.tried.delete(key);
    this.tried.set(key, at);
    if (this.tried.size > MAX_REMEMBERED) this.tried.delete(this.tried.keys().next().value!);
  }
}
