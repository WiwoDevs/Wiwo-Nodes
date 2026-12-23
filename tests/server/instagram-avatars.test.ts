/**
 * Foto de perfil de quien escribe por Instagram, tomada de WiWO Talk, y enlace a su perfil.
 * Datos ficticios; HighLevel simulado.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { groupInboxContacts, publicInboxInteraction } from "../../server/inbox-contacts.js";
import { InstagramAvatarSync, matchPhotoContact, peopleWithoutPicture } from "../../server/instagram-avatars.js";
import { clearPostThumbnailRegistry } from "../../server/post-thumbnails.js";
import type { CommentDmConnection, Interaction } from "../../server/types.js";
import { WiwoTalkClient, WiwoTalkError } from "../../server/wiwo-talk/client.js";
import { customerProfileUrl } from "../../src/lib/profile-link.js";

const NOW = Date.parse("2026-12-23T15:00:00.000Z");
const PHOTO = "https://scontent-x.cdninstagram.com/v/ficticia.jpg?oe=6A000000";
const connection = { brandId: "a", locationId: "LOC", status: "active" } as CommentDmConnection;

let counter = 0;
function dm(username: string, extra: Partial<Interaction> = {}): Interaction {
  counter += 1;
  return {
    id: `ig${counter}`, externalId: `ig${counter}`, brandId: "a", accountId: "acc-a", channel: "instagram", type: "dm",
    direction: "inbound", customerName: username, customerHandle: "1789000000000001", text: "¿Tienen talla 40?",
    category: "", sentiment: "neutral", confidence: 0.9, status: "new", source: "metricool",
    createdAt: "2026-12-23T12:00:00.000Z", updatedAt: "2026-12-23T12:00:00.000Z", version: 1, internalNotes: [], audit: [],
    metricoolRef: { actorId: `actor-${username}`, conversationId: `conv-${username}` },
    ...extra,
  } as Interaction;
}

function sync(items: Interaction[], client: { recent?: unknown; find?: unknown }, stored = true) {
  const urls: string[] = [];
  const logs: unknown[] = [];
  const queries: string[] = [];
  const runner = new InstagramAvatarSync({
    repository: {
      listInteractions: async () => items,
      updateMessageDetail: async (id, update) => update(items.find((item) => item.id === id)!),
    },
    connections: async () => [connection],
    client: () => ({
      recentPhotoContacts: async () => {
        if (client.recent instanceof Error) throw client.recent;
        return (client.recent ?? []) as never;
      },
      findPhotoContacts: async (_location, name) => { queries.push(name); return (client.find ?? []) as never; },
    }),
    store: async (_person, url) => { urls.push(url); return stored; },
    log: (event, detail) => logs.push({ event, ...detail }),
    now: () => NOW,
  });
  return { runner, urls, logs, queries };
}

beforeEach(() => clearPostThumbnailRegistry());

describe("foto de Instagram desde WiWO Talk", () => {
  it("guarda la foto de quien calza por usuario y la entrega en sus DMs y comentarios", async () => {
    const message = dm("ana.ficticia");
    const comment = dm("ana.ficticia", { type: "comment", metricoolRef: { actorId: "actor-ana.ficticia", postId: "p1" } });
    const { runner, urls, logs } = sync([message], { recent: [{ contactId: "c1", names: ["Ana.Ficticia"], photoUrl: PHOTO }] });
    expect(await runner.runOnce()).toBe(1);
    expect(urls).toEqual([PHOTO]);
    expect(message.version).toBe(1);
    const [contact] = groupInboxContacts([message, comment]);
    expect(contact?.customerAvatarUrl).toMatch(/^\/api\/media\/image\//);
    expect(publicInboxInteraction(comment).customerAvatarUrl).toBe(contact?.customerAvatarUrl);
    expect(JSON.stringify(contact)).not.toContain("cdninstagram");
    expect(JSON.stringify(logs)).not.toMatch(/ficticia/i);
    // Ya tiene foto: no se vuelve a pedir.
    expect(await runner.runOnce()).toBe(0);
  });

  it("sin permiso de conversaciones busca por nombre, y no insiste con quien no tiene foto", async () => {
    const { runner, queries } = sync([dm("beto_ficticio")], {
      recent: new WiwoTalkError(403, "WIWO_TALK_SCOPE_MISSING", "x"),
      find: [{ contactId: "c2", names: ["beto_ficticio"] }],
    });
    expect(await runner.runOnce()).toBe(0);
    expect(await runner.runOnce()).toBe(0);
    expect(queries).toEqual(["beto_ficticio"]);
  });

  it("nunca pide enlaces fuera de las redes permitidas ni anota una foto que no se pudo guardar", async () => {
    const other = sync([dm("caro.ficticia")], { recent: [{ contactId: "c", names: ["caro.ficticia"], photoUrl: "https://evil.example/a.jpg" }] });
    expect(await other.runner.runOnce()).toBe(0);
    expect(other.urls).toEqual([]);
    const message = dm("dani.ficticio");
    const failed = sync([message], { recent: [{ contactId: "c", names: ["dani.ficticio"], photoUrl: PHOTO }] }, false);
    expect(await failed.runner.runOnce()).toBe(0);
    expect(message.metricoolRef?.customerPictureUrl).toBeUndefined();
  });

  it("ante la duda no pone foto: nombres repetidos o mensajes que no calzan", () => {
    const [person] = peopleWithoutPicture([dm("eli.ficticia")], NOW);
    const at = Date.parse("2026-12-23T12:00:30.000Z");
    const base = { photoUrl: PHOTO, lastMessageBody: "¿Tienen talla 40?", lastMessageDate: at };
    expect(matchPhotoContact(person!, [{ contactId: "1", names: ["Eli Nombre"], ...base }])?.contactId).toBe("1");
    expect(matchPhotoContact(person!, [{ contactId: "1", names: ["Eli Nombre"], ...base, lastMessageDate: at + 3_600_000 }])).toBeUndefined();
    expect(matchPhotoContact(person!, [{ contactId: "1", names: ["X"], ...base }, { contactId: "2", names: ["Y"], ...base }])).toBeUndefined();
    expect(matchPhotoContact(person!, [{ contactId: "1", names: ["eli.ficticia"] }, { contactId: "2", names: ["eli.ficticia"] }])).toBeUndefined();
  });

  it("solo busca a quien escribió por DM en los últimos 7 días", () => {
    expect(peopleWithoutPicture([
      dm("viejo", { createdAt: "2026-12-01T12:00:00.000Z" }),
      dm("comenta", { type: "comment" }),
      dm("en_facebook", { channel: "facebook" }),
    ], NOW)).toEqual([]);
  });

  it("el cliente solo lee: lista por nombre exacto y, si falta la foto, el contacto", async () => {
    const calls: string[] = [];
    const client = new WiwoTalkClient("token-ficticio", (async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${new URL(url).pathname}`);
      const body = new URL(url).pathname === "/contacts/"
        ? { contacts: [{ id: "c1", contactName: "ana.ficticia" }, { id: "c2", contactName: "ana.ficticia2" }] }
        : { contact: { id: "c1", profilePhoto: PHOTO } };
      return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    }) as never);
    expect(await client.findPhotoContacts("LOC", "ana.ficticia")).toEqual([{ contactId: "c1", names: ["ana.ficticia"], photoUrl: PHOTO }]);
    expect(calls).toEqual(["GET /contacts/", "GET /contacts/c1"]);
  });
});

describe("enlace al perfil", () => {
  const link = (platform: string, customerHandle: string, customerName = "") => customerProfileUrl({ platform, customerHandle, customerName } as never);
  it("solo Instagram con un usuario válido", () => {
    expect(link("instagram", "@ana.ficticia")).toBe("https://www.instagram.com/ana.ficticia/");
    expect(link("instagram", "1789000000000001", "ana.ficticia")).toBe("https://www.instagram.com/ana.ficticia/");
    expect(link("instagram", "1789000000000001", "Ana Pérez")).toBeUndefined();
    expect(link("instagram", "@usuario", "Usuario social")).toBeUndefined();
    expect(link("instagram", "../x", "a/b")).toBeUndefined();
    expect(link("facebook", "ana.ficticia")).toBeUndefined();
    expect(link("whatsapp", "+00000000")).toBeUndefined();
  });
});
