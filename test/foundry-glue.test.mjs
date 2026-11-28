// Smoke test for scripts/kazkar.mjs against stubbed Foundry globals: hooks register,
// the journal button appears for GMs only, and the store adapter creates/updates pages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "./jsdom-lite.mjs";

const hooks = {};
const settings = new Map();
let nextId = 0;

class FakePage {
  constructor(data) { Object.assign(this, data); this.id = `P${++nextId}`; }
  getFlag(scope, k) { return this.flags?.[scope]?.[k]; }
}
class FakeJournal {
  constructor(data) { Object.assign(this, data); this.id = `J${++nextId}`; this.pages = []; }
  getFlag(scope, k) { return this.flags?.[scope]?.[k]; }
  async update(d) { Object.assign(this, d); }
  async createEmbeddedDocuments(_t, list) { for (const d of list) this.pages.push(new FakePage(d)); }
  async updateEmbeddedDocuments(_t, list) {
    for (const u of list) Object.assign(this.pages.find((p) => p.id === u._id), u);
  }
}
const journals = [];
const folders = [];

globalThis.Hooks = {
  once: (n, fn) => ((hooks[n] ??= []).push(fn)),
  on: (n, fn) => ((hooks[n] ??= []).push(fn)),
};
globalThis.CONST = { DOCUMENT_OWNERSHIP_LEVELS: { NONE: 0, OBSERVER: 2 }, JOURNAL_ENTRY_PAGE_FORMATS: { HTML: 1 } };
globalThis.game = {
  user: { isGM: true },
  i18n: { localize: (k) => k, format: (k) => k },
  settings: {
    register: (s, k, cfg) => settings.set(`${s}.${k}`, cfg.default),
    get: (s, k) => settings.get(`${s}.${k}`),
    set: async (s, k, v) => settings.set(`${s}.${k}`, v),
  },
  journal: Object.assign(journals, { get: (id) => journals.find((j) => j.id === id) }),
  folders,
  modules: new Map([["kazkar", {}]]),
};
globalThis.Folder = { create: async (d) => { const f = { ...d, id: `F${++nextId}` }; f.folder = d.folder ? { id: d.folder } : null; folders.push(f); return f; } };
globalThis.JournalEntry = { create: async (d) => { const j = new FakeJournal(d); journals.push(j); return j; } };

const mod = await import("../scripts/kazkar.mjs");
for (const fn of hooks.init) fn();

test("settings registered with safe scopes", () => {
  assert.equal(settings.get("kazkar.apiKey"), "");
  assert.equal(settings.get("kazkar.endpoint"), "https://kazkar.ai/api/mcp");
});

test("journal directory button only for GM, added once", () => {
  const { document } = new JSDOM();
  const root = document.createElement("section");
  const actions = document.createElement("div");
  actions.className = "header-actions";
  root.append(actions);
  for (const fn of hooks.renderJournalDirectory) fn({}, root);
  for (const fn of hooks.renderJournalDirectory) fn({}, [root]); // v12 jQuery-ish
  assert.equal(root.querySelectorAll(".kazkar-import").length, 1);
  game.user.isGM = false;
  const root2 = document.createElement("section");
  for (const fn of hooks.renderJournalDirectory) fn({}, root2);
  assert.equal(root2.querySelectorAll(".kazkar-import").length, 0);
  game.user.isGM = true;
});

test("journalStore creates, finds, writes and updates pages by key", async () => {
  const store = mod.journalStore();
  const root = await store.ensureFolder("Camp", null);
  assert.equal(await store.ensureFolder("Camp", null), root);
  const sub = await store.ensureFolder("Lore", root);
  assert.notEqual(sub, root);

  const id = await store.createEntry({ name: "Pex", folder: sub, kazkarId: "k1", kind: "entity" });
  assert.equal(game.journal.get(id).ownership.default, 0);
  assert.equal((await store.existing()).get("k1"), id);

  await store.writeEntry(id, { name: "Pex", pages: [
    { key: "img", name: "Portrait", type: "image", src: "https://kazkar.ai/a.webp" },
    { key: "text", name: "Pex", type: "text", html: "<p>v1</p>" },
  ] });
  const doc = game.journal.get(id);
  doc.pages.push(new FakePage({ name: "My notes", type: "text" })); // user page
  await store.writeEntry(id, { name: "Pex the Brave", pages: [{ key: "text", name: "Pex", type: "text", html: "<p>v2</p>" }] });
  assert.equal(doc.name, "Pex the Brave");
  assert.equal(doc.pages.length, 3);
  assert.equal(doc.pages.find((p) => p.getFlag("kazkar", "key") === "text").text.content, "<p>v2</p>");
  assert.equal(store.linkTo(id, "A <b>{x}</b>"), `@UUID[JournalEntry.${id}]{A &lt;b&gt;x&lt;/b&gt;}`);
});
