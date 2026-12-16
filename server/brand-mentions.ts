/**
 * Menciones e influencers por marca (pedido del usuario, diciembre 2026: «quién menciona a la marca
 * en historias y publicaciones, cuántas veces y cuándo», para el equipo de marketing).
 *
 * Qué entrega Metricool (solo lectura): las menciones en historias de Instagram y Facebook llegan
 * a la bandeja como un DM cuyo contenido es `story_mention` (`server/metricool-content.ts`), con
 * quién, cuándo, la red y el enlace a la historia (Meta lo borra a las 24 h). Metricool no entrega
 * los seguidores de quien menciona ni las publicaciones donde etiquetan a la marca
 * (`docs/GUIA_COMENTARIOS_Y_MENCIONES.md`), así que el equipo marca a mano quién es influencer y,
 * si quiere, anota sus seguidores (`MentionProfile`).
 *
 * Reglas:
 * - Una mención es un mensaje recibido (`isReceivedMessage`: nunca saliente, planilla ni historial
 *   importado) con contenido `story_mention`.
 * - Se cuenta por día de Chile, como Reportes.
 * - Una persona es la misma red y el mismo usuario en todas las marcas (o, sin usuario, la misma
 *   persona de la bandeja en esa cuenta). Su clave es un hash: el usuario nunca viaja en la URL
 *   ni se guarda en la marca manual.
 */
import { createHash } from "node:crypto";
import { isReceivedMessage, santiagoDate } from "./figures.js";
import { contactKeyFor, inboxPersonKey } from "./inbox-contacts.js";
import { contactAvatarKey, isCacheableThumbnailUrl, registerPostThumbnail } from "./post-thumbnails.js";
import type { Brand, Channel, Interaction } from "./types.js";

/** Marca manual de una persona que menciona (sin usuario ni nombre: solo la clave). */
export interface MentionProfile {
  personKey: string;
  influencer: boolean;
  /** Seguidores anotados a mano (Metricool no los entrega). */
  followers?: number;
  /** Nota corta del equipo (p. ej. «colaboró en la campaña de invierno»). */
  note?: string;
  updatedAt: string;
  updatedBy: string;
}

/** Una marca sin influencer, seguidores ni nota no guarda nada (se borra). */
export function isEmptyMentionProfile(profile: MentionProfile): boolean {
  return !profile.influencer && profile.followers === undefined && !profile.note?.trim();
}

export interface BrandMentionItem {
  id: string;
  at: string;
  brandId: string;
  channel: Channel;
  /** Enlace a la historia que entregó Metricool; Meta lo borra a las 24 h. */
  storyUrl?: string;
}

export interface BrandMentionPerson {
  personKey: string;
  name: string;
  handle: string;
  channel: Channel;
  avatarUrl?: string;
  /** Menciones en el periodo. */
  count: number;
  firstAt: string;
  lastAt: string;
  /** Menciones de toda la historia guardada (no solo del periodo). */
  historicCount: number;
  historicFirstAt: string;
  brands: Array<{ brandId: string; brandName: string; count: number }>;
  influencer: boolean;
  followers?: number;
  note?: string;
  /** Las últimas menciones del periodo, de la más reciente a la más antigua (10 en la vista; todas en el Excel). */
  mentions: BrandMentionItem[];
}

export interface BrandMentionsReport {
  from: string;
  to: string;
  totals: { mentions: number; people: number; influencers: number; recurring: number };
  byBrand: Array<{ brandId: string; brandName: string; mentions: number; people: number }>;
  people: BrandMentionPerson[];
}

const MAX_ITEMS_PER_PERSON = 10;

export function isStoryMention(interaction: Interaction): boolean {
  return isReceivedMessage(interaction) && interaction.metricoolRef?.contentContext?.kind === "story_mention";
}

function normalizedHandle(value: string): string {
  return value.trim().normalize("NFKC").replace(/^@/, "").toLocaleLowerCase("es-CL");
}

/** Clave estable de quien menciona: hash de red + usuario (o de la persona de la bandeja). */
export function mentionPersonKey(interaction: Interaction): string {
  const handle = normalizedHandle(interaction.customerHandle ?? "");
  const identity = handle && !/^\d+$/.test(handle)
    ? `${interaction.channel}\u0000handle\u0000${handle}`
    : `${interaction.channel}\u0000contact\u0000${inboxPersonKey(interaction)}`;
  return createHash("sha256").update(identity).digest("base64url").slice(0, 22);
}

function storyUrlOf(interaction: Interaction): string | undefined {
  const context = interaction.metricoolRef?.contentContext;
  const url = context?.permalink ?? context?.mediaUrls?.[0];
  return url && /^https:\/\//.test(url) ? url : undefined;
}

export function buildBrandMentions(
  brands: Brand[],
  interactions: Interaction[],
  options: { from: string; to: string; profiles?: MentionProfile[]; itemsPerPerson?: number },
): BrandMentionsReport {
  const brandById = new Map(brands.map((brand) => [brand.id, brand]));
  const profiles = new Map((options.profiles ?? []).map((profile) => [profile.personKey, profile]));
  const all = interactions.filter((item) => brandById.has(item.brandId) && isStoryMention(item));

  type Group = { key: string; all: Interaction[]; period: Interaction[] };
  const groups = new Map<string, Group>();
  for (const item of all) {
    const key = mentionPersonKey(item);
    const group = groups.get(key) ?? { key, all: [], period: [] };
    group.all.push(item);
    const day = santiagoDate(item.createdAt);
    if (day >= options.from && day <= options.to) group.period.push(item);
    groups.set(key, group);
  }

  const byTime = (left: Interaction, right: Interaction) => Date.parse(left.createdAt) - Date.parse(right.createdAt);
  const people: BrandMentionPerson[] = [];
  for (const group of groups.values()) {
    if (!group.period.length) continue;
    const period = [...group.period].sort(byTime);
    const history = [...group.all].sort(byTime);
    const latest = period[period.length - 1]!;
    // Nombre y usuario del mensaje más reciente con dato (la persona pudo cambiar su nombre).
    const named = [...history].reverse().find((item) => item.customerName?.trim()) ?? latest;
    const handled = [...history].reverse().find((item) => item.customerHandle?.trim()) ?? latest;
    const counts = new Map<string, number>();
    for (const item of period) counts.set(item.brandId, (counts.get(item.brandId) ?? 0) + 1);
    // Foto: la misma copia que usa la bandeja para esa persona en esa cuenta.
    let avatarUrl: string | undefined;
    const pictured = [...history].reverse().find((item) => isCacheableThumbnailUrl(item.metricoolRef?.customerPictureUrl));
    if (pictured?.metricoolRef?.customerPictureUrl) {
      const avatarKey = contactAvatarKey(pictured.accountId, contactKeyFor(pictured));
      registerPostThumbnail(avatarKey, pictured.brandId, pictured.metricoolRef.customerPictureUrl);
      avatarUrl = `/api/media/image/${avatarKey}`;
    }
    const profile = profiles.get(group.key);
    people.push({
      personKey: group.key,
      name: named.customerName?.trim() || handled.customerHandle?.trim() || "Sin nombre",
      handle: handled.customerHandle?.trim().replace(/^@/, "") ?? "",
      channel: latest.channel,
      ...(avatarUrl ? { avatarUrl } : {}),
      count: period.length,
      firstAt: period[0]!.createdAt,
      lastAt: latest.createdAt,
      historicCount: history.length,
      historicFirstAt: history[0]!.createdAt,
      brands: [...counts.entries()]
        .map(([brandId, count]) => ({ brandId, brandName: brandById.get(brandId)?.name ?? brandId, count }))
        .sort((left, right) => right.count - left.count || left.brandName.localeCompare(right.brandName, "es")),
      influencer: profile?.influencer === true,
      ...(profile?.followers !== undefined ? { followers: profile.followers } : {}),
      ...(profile?.note ? { note: profile.note } : {}),
      mentions: [...period].reverse().slice(0, options.itemsPerPerson ?? MAX_ITEMS_PER_PERSON).map((item) => {
        const storyUrl = storyUrlOf(item);
        return { id: item.id, at: item.createdAt, brandId: item.brandId, channel: item.channel, ...(storyUrl ? { storyUrl } : {}) };
      }),
    });
  }
  // Influencers primero; luego quien más menciona y quien lo hizo más recientemente.
  people.sort((left, right) => Number(right.influencer) - Number(left.influencer)
    || right.count - left.count
    || Date.parse(right.lastAt) - Date.parse(left.lastAt));

  const brandTotals = new Map<string, { mentions: number; people: Set<string> }>();
  for (const person of people) {
    for (const brand of person.brands) {
      const entry = brandTotals.get(brand.brandId) ?? { mentions: 0, people: new Set<string>() };
      entry.mentions += brand.count;
      entry.people.add(person.personKey);
      brandTotals.set(brand.brandId, entry);
    }
  }
  const byBrand = [...brandTotals.entries()]
    .map(([brandId, entry]) => ({ brandId, brandName: brandById.get(brandId)?.name ?? brandId, mentions: entry.mentions, people: entry.people.size }))
    .sort((left, right) => right.mentions - left.mentions || left.brandName.localeCompare(right.brandName, "es"));

  return {
    from: options.from,
    to: options.to,
    totals: {
      mentions: people.reduce((sum, person) => sum + person.count, 0),
      people: people.length,
      influencers: people.filter((person) => person.influencer).length,
      recurring: people.filter((person) => person.count > 1).length,
    },
    byBrand,
    people,
  };
}
