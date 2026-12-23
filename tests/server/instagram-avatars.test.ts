/**
 * Foto de perfil de quien escribe por Instagram, tomada de WiWO Talk, y enlace a su perfil.
 * Datos ficticios; HighLevel simulado.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { groupInboxContacts, publicInboxInteraction } from "../../server/inbox-contacts.js";
import { InstagramAvatarSync, matchByMessages, matchByName, recentInstagramPeople } from "../../server/instagram-avatars.js";
import { clearPostThumbnailRegistry } from "../../server/post-thumbnails.js";
import type { CommentDmConnection, Interaction } from "../../server/types.js";
import { WiwoTalkClient, WiwoTalkError } from "../../server/wiwo-talk/client.js";
import { customerProfileUrl } from "../../src/lib/profile-link.js";

const NOW = Date.parse("2026-12-23T15:00:00.000Z");
const PHOTO = "https://scontent-x.cdninstagram.com/v/ficticia.jpg?oe=6A000000";
/** Hora del mensaje en WiWO Talk: 30 segundos después que en Metricool. */
const AT = Date.parse("2026-12-23T12:00:30.000Z");
const NO_SCOPE = new WiwoTalkError(403, "WIWO_TALK_SCOPE_MISSING", "x");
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

function sync(items: Interaction[], client: { messages?: unknown; photos?: Record<string, string>; find?: unknown }, stored = true) {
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
      recentInstagramMessages: async () => {
        if (client.messages instanceof Error) throw client.messages;
        return (client.messages ?? []) as never;
      },
      contactPhoto: async (id: string) => client.photos?.[id],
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
  it("reconoce por el texto y la hora de sus mensajes, guarda la foto y la entrega en sus DMs y comentarios", async () => {
    const message = dm("ana.ficticia");
    const comment = dm("ana.ficticia", { type: "comment", metricoolRef: { actorId: "actor-ana.ficticia", postId: "p1" } });
    const { runner, urls, logs } = sync([message], { messages: [{ contactId: "c1", body: "¿Tienen  talla 40?", at: AT }], photos: { c1: PHOTO } });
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

  it("sin permiso de mensajes busca por nombre, lo informa y no insiste con quien no tiene foto", async () => {
    const { runner, queries } = sync([dm("beto_ficticio")], {
      messages: NO_SCOPE,
      find: [{ contactId: "c2", names: ["beto_ficticio"] }],
    });
    expect(await runner.runOnce()).toBe(0);
    expect(await runner.runOnce()).toBe(0);
    expect(queries).toEqual(["beto_ficticio"]);
    expect(runner.access("a")).toBe("missing_permission");
  });

  it("nunca pide enlaces fuera de las redes permitidas ni anota una foto que no se pudo guardar", async () => {
    const other = sync([dm("caro.ficticia")], { messages: NO_SCOPE, find: [{ contactId: "c", names: ["caro.ficticia"], photoUrl: "https://evil.example/a.jpg" }] });
    expect(await other.runner.runOnce()).toBe(0);
    expect(other.urls).toEqual([]);
    const message = dm("dani.ficticio");
    const failed = sync([message], { messages: NO_SCOPE, find: [{ contactId: "c", names: ["dani.ficticio"], photoUrl: PHOTO }] }, false);
    expect(await failed.runner.runOnce()).toBe(0);
    expect(message.metricoolRef?.customerPictureUrl).toBeUndefined();
  });

  it("al dar el permiso reconoce enseguida a quien antes no calzaba por nombre", async () => {
    const client: { messages: unknown; photos: Record<string, string> } = { messages: NO_SCOPE, photos: { c9: PHOTO } };
    const { runner } = sync([dm("fer.ficticia")], client);
    expect(await runner.runOnce()).toBe(0);
    client.messages = [{ contactId: "c9", body: "¿Tienen talla 40?", at: AT }];
    expect(await runner.runOnce()).toBe(1);
    expect(runner.access("a")).toBe("ok");
  });

  it("ante la duda no pone foto: mismo texto de dos contactos, otra hora o contacto de otra persona", () => {
    const people = recentInstagramPeople([dm("eli.ficticia")], NOW);
    const key = people[0]!.contactKey;
    const message = (contactId: string, at = AT, body = "¿Tienen talla 40?") => ({ contactId, body, at });
    expect(matchByMessages(people, [message("1")]).get(key)).toBe("1");
    expect(matchByMessages(people, [message("1", AT + 3_600_000)]).size).toBe(0);
    expect(matchByMessages(people, [message("1"), message("2")]).size).toBe(0);
    // Dos personas escribieron lo mismo a la vez y WiWO Talk solo tiene a una: no se adivina.
    expect(matchByMessages(recentInstagramPeople([dm("uno.ficticio"), dm("dos.ficticio")], NOW), [message("1")]).size).toBe(0);
    // Un segundo mensaje desempata.
    const two = recentInstagramPeople([dm("eli.ficticia"), dm("eli.ficticia", { text: "En negro" })], NOW);
    expect([...matchByMessages(two, [message("1"), message("2"), message("2", AT, "En negro")]).values()]).toEqual(["2"]);
    expect(matchByName(people[0]!, [{ contactId: "1", names: ["eli.ficticia"] }, { contactId: "2", names: ["eli.ficticia"] }])).toBeUndefined();
  });

  it("sin texto (mención en historia, adjunto) vale la hora casi exacta y una sola persona posible", () => {
    const mention = (name: string) => dm(name, { text: "Mención en una historia", metricoolRef: { actorId: name, conversationId: name, contentContext: { kind: "story_mention" } } as never });
    const one = recentInstagramPeople([mention("gabi.ficticia")], NOW);
    const at = Date.parse("2026-12-23T12:00:03.000Z");
    const empty = (contactId: string, extra = {}) => ({ contactId, body: "", at, ...extra });
    expect([...matchByMessages(one, [empty("1")]).values()]).toEqual(["1"]);
    expect(matchByMessages(one, [empty("1", { at: at + 30_000 })]).size).toBe(0);
    expect(matchByMessages(one, [empty("1", { outbound: true })]).size).toBe(0);
    expect(matchByMessages(one, [empty("1"), empty("2")]).size).toBe(0);
    expect(matchByMessages(recentInstagramPeople([mention("uno.f"), mention("dos.f")], NOW), [empty("1")]).size).toBe(0);
    // El mensaje de esa hora es de otra persona, con su texto: no se toma.
    expect([...matchByMessages(recentInstagramPeople([mention("uno.f"), dm("dos.f")], NOW), [empty("2", { body: "¿Tienen talla 40?" })]).keys()])
      .toHaveLength(1);
    // Un texto normal nunca se reconoce solo por la hora.
    expect(matchByMessages(recentInstagramPeople([dm("hugo.f")], NOW), [empty("1")]).size).toBe(0);
  });

  it("solo busca a quien escribió por DM en los últimos 7 días", () => {
    expect(recentInstagramPeople([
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

  it("lee los mensajes de Instagram por páginas", async () => {
    const urls: URL[] = [];
    const client = new WiwoTalkClient("token-ficticio", (async (url: string) => {
      urls.push(new URL(url));
      return new Response(JSON.stringify(urls.length === 1
        ? { messages: [{ contactId: "c1", body: "Hola", dateAdded: "2026-12-23T12:00:30.000Z" }, { contactId: "c1", dateAdded: "2026-12-23T12:00:30.000Z", direction: "outbound" }, { body: "x" }], nextCursor: "n2" }
        : { messages: [{ contactId: "c2", body: "Precio", dateAdded: "2026-12-23T12:00:30.000Z" }], nextCursor: null }));
    }) as never);
    expect(await client.recentInstagramMessages("LOC", "2026-12-16T00:00:00.000Z")).toEqual([
      { contactId: "c1", body: "Hola", at: AT }, { contactId: "c1", body: "", at: AT, outbound: true }, { contactId: "c2", body: "Precio", at: AT },
    ]);
    expect(urls.map((url) => [url.pathname, url.searchParams.get("channel"), url.searchParams.get("cursor")])).toEqual([
      ["/conversations/messages/export", "Instagram", null], ["/conversations/messages/export", "Instagram", "n2"],
    ]);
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
