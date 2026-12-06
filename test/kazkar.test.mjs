import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { KazkarClient, parseRpcBody, extractToolData, KazkarError, parseKazkarCommand } from "../scripts/api.mjs";
import { richText, sessionPages, entityHtml, imageUrl, sessionName, folderForType, refsToLinks, linksToRefs, hashText, entityDescriptionMarkdown } from "../scripts/render.mjs";
import { runImport } from "../scripts/import.mjs";

const D = JSON.parse(readFileSync(new URL("./fixtures/data.json", import.meta.url)));

// ---- api -------------------------------------------------------------------

const rpc = (result) => ({ jsonrpc: "2.0", id: 1, result });
const okResponse = (body, { sse = false } = {}) => ({
  ok: true,
  status: 200,
  text: async () => (sse ? `event: message\ndata: ${JSON.stringify(body)}\n\n` : JSON.stringify(body)),
});

test("parseRpcBody handles JSON and SSE", () => {
  assert.equal(parseRpcBody('{"a":1}').a, 1);
  assert.equal(parseRpcBody('event: message\ndata: {"a":2}\n\n').a, 2);
});

test("extractToolData prefers structuredContent, falls back to text JSON, throws on isError", () => {
  assert.deepEqual(extractToolData({ structuredContent: { x: 1 }, content: [] }), { x: 1 });
  assert.deepEqual(extractToolData({ content: [{ type: "text", text: 'Summary.\n\n{"y":2}' }] }), { y: 2 });
  assert.throws(() => extractToolData({ isError: true, content: [{ type: "text", text: "Forbidden" }] }), /Forbidden/);
});

test("client sends bearer key, tools/call, and paginates", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, auth: init.headers.Authorization, body });
    const cursor = body.params.arguments.cursor;
    return okResponse(rpc({ structuredContent: cursor ? { campaigns: [{ id: "b" }] } : { campaigns: [{ id: "a" }], nextCursor: "Mw" } }), { sse: !!cursor });
  };
  const c = new KazkarClient(" kzk_mcp_test ", { fetchImpl });
  const all = await c.listCampaigns();
  assert.deepEqual(all.map((x) => x.id), ["a", "b"]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].auth, "Bearer kzk_mcp_test");
  assert.equal(calls[0].body.method, "tools/call");
  assert.equal(calls[0].body.params.name, "list_campaigns");
  assert.equal(calls[1].body.params.arguments.cursor, "Mw");
});

test("client maps 401 and missing key to readable errors", async () => {
  assert.throws(() => new KazkarClient(""), KazkarError);
  const c = new KazkarClient("k", { fetchImpl: async () => ({ ok: false, status: 401, text: async () => "" }) });
  await assert.rejects(c.listCampaigns(), /rejected the key/);
});

test("parseKazkarCommand parses question and ultra mode, ignores non-commands", () => {
  assert.deepEqual(parseKazkarCommand("/kazkar who is Pex?"), { question: "who is Pex?", mode: "regular" });
  assert.deepEqual(parseKazkarCommand("/ask ultra what happened last session"), { question: "what happened last session", mode: "ultra" });
  assert.deepEqual(parseKazkarCommand("  /KAZKAR  Ultra  recap "), { question: "recap", mode: "ultra" });
  assert.equal(parseKazkarCommand("/kazkar"), null, "no question");
  assert.equal(parseKazkarCommand("/kazkar   "), null, "blank question");
  assert.equal(parseKazkarCommand("just a normal message"), null);
  assert.equal(parseKazkarCommand("/kazkarize things"), null, "word boundary: not a command");
});

test("ask and updateEntity send the right tool calls", async () => {
  const calls = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body.params);
    return okResponse(rpc({ structuredContent: { answer: "ok", sources: [] } }));
  };
  const c = new KazkarClient("kzk_mcp_x", { fetchImpl });
  await c.ask("camp-1", "who is Pex?", "ultra");
  await c.updateEntity("ent-1", { name: "Pex the Bold", properties: { foundry_notes: "hi" } });
  assert.equal(calls[0].name, "ask_campaign");
  assert.deepEqual(calls[0].arguments, { campaign_id: "camp-1", question: "who is Pex?", mode: "ultra" });
  assert.equal(calls[1].name, "update_lore_entity");
  assert.deepEqual(calls[1].arguments, { entity_id: "ent-1", name: "Pex the Bold", properties: { foundry_notes: "hi" } });
});

// ---- render ----------------------------------------------------------------

const fakeLink = (known) => (id, label) => (known.has(id) ? `@UUID[JournalEntry.${known.get(id)}]${label ? `{${label}}` : ""}` : null);

test("richText escapes HTML and converts refs to links or plain names", () => {
  const link = fakeLink(new Map([["16bfa782-b797-4ca4-8965-7b932232628d", "J1"]]));
  const out = richText(D.recaps["32add91c-f311-42d5-8d0d-7a6372c0c968"].highlights[0], link);
  assert.match(out, /@UUID\[JournalEntry\.J1\]\{Scribs\}/);
  assert.match(out, /the Cracked Monocle into/); // unknown entity → plain name
  assert.equal(richText("<b>x</b>", null), "&lt;b&gt;x&lt;/b&gt;");
});

test("sessionPages builds chronicle + summary, skips empty sections", () => {
  const pages = sessionPages(D.recaps["32add91c-f311-42d5-8d0d-7a6372c0c968"], () => null);
  assert.deepEqual(pages.map((p) => p.name), ["Chronicle", "Summary"]);
  assert.match(pages[0].html, /<p>Smoke from/);
  assert.match(pages[0].html, /&lt;toward&gt;/);
  assert.match(pages[0].html, /<h2>Highlights<\/h2>/);
  assert.match(pages[0].html, /<h2>Epilogue<\/h2>/);
  assert.match(pages[0].html, /kazkar\.ai\/\?utm_source=foundry/);
  assert.match(pages[1].html, /Key events/);
  assert.match(pages[1].html, /Open threads/);
  assert.doesNotMatch(pages[1].html, /Combat/);
});

test("entityHtml renders meta, relations both directions, timeline", () => {
  const pex = { ...D.entities[0], relations: D.relations[D.entities[0].id], timeline: D.timeline[D.entities[0].id] };
  const link = fakeLink(new Map([
    ["16bfa782-b797-4ca4-8965-7b932232628d", "SCR"],
    ["3dc7c376-51bb-4800-8b1b-82e411843dc4", "MAP"],
    ["32add91c-f311-42d5-8d0d-7a6372c0c968", "SES"],
  ]));
  const html = entityHtml(pex, link, (sid) => link(sid, null));
  assert.match(html, /Also known as:<\/strong> Пекс, camp cook/);
  assert.match(html, /Race:<\/strong> goblin/);
  assert.doesNotMatch(html, /Class/); // "unknown" dropped
  assert.doesNotMatch(html, /image_url|Image url/);
  assert.match(html, /Owns @UUID\[JournalEntry\.MAP\]/);
  assert.match(html, /@UUID\[JournalEntry\.SCR\]: friend of Pex — Close partners\./);
  assert.match(html, /<li>Killed — Killed the dog\.<\/li>/); // unknown target → type only
  assert.match(html, /@UUID\[JournalEntry\.SES\]: Gained a magical/);
});

test("refsToLinks / linksToRefs round-trip entity references", () => {
  const link = fakeLink(new Map([["16bfa782-b797-4ca4-8965-7b932232628d", "SCR"]]));
  const md = refsToLinks("Pex trusts @[Scribs](16bfa782-b797-4ca4-8965-7b932232628d) deeply.", link);
  assert.equal(md, "Pex trusts @UUID[JournalEntry.SCR]{Scribs} deeply.");
  // No HTML escaping in Markdown source.
  assert.equal(refsToLinks("a < b & c", null), "a < b & c");
  // Unknown ref flattens to the plain name.
  assert.equal(refsToLinks("@[Ghost](00000000-0000-0000-0000-000000000000)", link), "Ghost");

  // Reverse uses the Foundry doc id -> Kazkar id map.
  const back = linksToRefs(md, new Map([["SCR", "16bfa782-b797-4ca4-8965-7b932232628d"]]));
  assert.equal(back, "Pex trusts @[Scribs](16bfa782-b797-4ca4-8965-7b932232628d) deeply.");
  // A link to a non-Kazkar doc (scene, the GM's own journal) degrades to its label.
  assert.equal(linksToRefs("see @UUID[JournalEntry.XYZ]{Map}", new Map()), "see Map");
});

test("hashText is stable and change-sensitive", () => {
  assert.equal(hashText("abc"), hashText("abc"));
  assert.notEqual(hashText("abc"), hashText("abd"));
});

test("entityDescriptionMarkdown renders refs as links, empty when no description", () => {
  const link = fakeLink(new Map([["16bfa782-b797-4ca4-8965-7b932232628d", "SCR"]]));
  assert.equal(
    entityDescriptionMarkdown({ description: "Allies with @[Scribs](16bfa782-b797-4ca4-8965-7b932232628d)." }, link),
    "Allies with @UUID[JournalEntry.SCR]{Scribs}."
  );
  assert.equal(entityDescriptionMarkdown({ description: null }, link), "");
});

test("import splits entity into editable Description (markdown) + read-only Details", async () => {
  const store = fakeStore();
  await runImport({ client: fakeClient(), campaign: D.campaign, store });
  const pex = [...store.docs.values()].find((d) => d.name === "Pex");
  const desc = pex.pages.get("desc");
  assert.equal(desc.type, "text");
  assert.equal(desc.format, "markdown");
  assert.equal(desc.guard, true);
  assert.equal(typeof desc.markdown, "string");
  assert.ok(pex.pages.get("details").html.includes("Timeline"), "details page keeps the timeline");
});

test("helpers", () => {
  assert.equal(imageUrl(D.entities[0]), "https://kazkar.ai/avatars/portraits/047.webp");
  assert.equal(imageUrl(D.entities[1]), null);
  assert.equal(sessionName(D.sessions[1]), "2026-02-17 · Under a Cracked Lens, a River Turns Pirate");
  assert.equal(folderForType("character"), "Characters");
  assert.equal(folderForType("weird"), "Other");
});

// ---- import ----------------------------------------------------------------

function fakeClient() {
  return {
    listSessions: async () => D.sessions,
    listLore: async () => D.entities,
    getRecap: async (id) => D.recaps[id] ?? null,
    getEntity: async (id) => ({ ...D.entities.find((e) => e.id === id), relations: D.relations[id] ?? [], timeline: D.timeline[id] ?? [] }),
  };
}

function fakeStore() {
  const folders = [];
  const docs = new Map();
  let n = 0;
  return {
    folders,
    docs,
    async ensureFolder(name, parent) {
      let f = folders.find((x) => x.name === name && x.parent === parent);
      if (!f) folders.push((f = { id: `F${folders.length}`, name, parent }));
      return f.id;
    },
    async existing() {
      return new Map([...docs.values()].map((d) => [d.kazkarId, d.id]));
    },
    async createEntry({ name, folder, kazkarId, kind }) {
      const id = `J${++n}`;
      docs.set(id, { id, name, folder, kazkarId, kind, pages: new Map() });
      return id;
    },
    async writeEntry(id, { name, pages }) {
      const d = docs.get(id);
      d.name = name;
      for (const p of pages) d.pages.set(p.key, p);
    },
    linkTo: (id, label) => `@UUID[JournalEntry.${id}]${label ? `{${label}}` : ""}`,
  };
}

test("runImport creates folders and cross-linked entries, skips failed sessions", async () => {
  const store = fakeStore();
  const stats = await runImport({ client: fakeClient(), campaign: D.campaign, store });
  assert.deepEqual(stats, { sessions: 1, entities: 3, created: 4, updated: 0 });
  assert.deepEqual(store.folders.map((f) => f.name), ["goblins' secret", "Sessions", "Lore", "Characters", "Items"]);

  const byName = (name) => [...store.docs.values()].find((d) => d.name === name);
  const pex = byName("Pex");
  const scribs = byName("Scribs");
  const session = byName("2026-02-17 · Under a Cracked Lens, a River Turns Pirate");
  assert.ok(session, "session entry");
  assert.equal(pex.pages.get("img").src, "https://kazkar.ai/avatars/portraits/047.webp");
  const pexHtml = pex.pages.get("details").html;
  assert.match(pexHtml, new RegExp(`@UUID\\[JournalEntry\\.${scribs.id}\\]: friend of Pex`));
  assert.match(pexHtml, new RegExp(`@UUID\\[JournalEntry\\.${session.id}\\]: Gained`));
  assert.match(session.pages.get("s0").html, new RegExp(`@UUID\\[JournalEntry\\.${scribs.id}\\]\\{Scribs\\}`));
  assert.match(session.pages.get("s1").html, new RegExp(`@UUID\\[JournalEntry\\.${pex.id}\\]\\{Pex\\}`));
});

test("runImport is idempotent: second run updates, creates nothing", async () => {
  const store = fakeStore();
  await runImport({ client: fakeClient(), campaign: D.campaign, store });
  const stats = await runImport({ client: fakeClient(), campaign: D.campaign, store });
  assert.equal(stats.created, 0);
  assert.equal(stats.updated, 4);
  assert.equal(store.docs.size, 4);
  assert.equal(store.folders.length, 5);
});

test("runImport respects toggles and reports progress to 100", async () => {
  const store = fakeStore();
  const seen = [];
  const stats = await runImport({ client: fakeClient(), campaign: D.campaign, store, sessions: false, progress: (_l, p) => seen.push(p) });
  assert.equal(stats.sessions, 0);
  assert.equal(stats.entities, 3);
  assert.ok(!store.folders.some((f) => f.name === "Sessions"));
  assert.equal(seen.at(-1), 100);
});
