// Import orchestration. Foundry access goes through a `store` adapter so this runs
// under Node with a fake store in tests (see test/import.test.mjs).
//
// store interface:
//   ensureFolder(name, parentId|null) -> Promise<folderId>
//   existing() -> Promise<Map<kazkarId, docId>>       (entries this module created)
//   createEntry({ name, folder, kazkarId, kind }) -> Promise<docId>
//   writeEntry(docId, { name, folder, pages: [{ key, name, type: "text"|"image", html?, src? }] }) -> Promise
//   linkTo(docId, label|null) -> string               (content link markup)

import { folderForType, sessionName, sessionPages, entityHtml, entityDescriptionMarkdown, imageUrl, sessionDate } from "./render.mjs";

const pool = async (items, n, fn) => {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx], idx);
      }
    })
  );
  return out;
};

export async function runImport({ client, campaign, store, sessions: doSessions = true, lore: doLore = true, progress = () => {} }) {
  const stats = { sessions: 0, entities: 0, created: 0, updated: 0 };
  progress("Fetching campaign index…", 0);

  const [sessionList, entityList] = await Promise.all([
    doSessions ? client.listSessions(campaign.id) : [],
    doLore ? client.listLore(campaign.id) : [],
  ]);
  const sessionsDone = sessionList.filter((s) => s.status === "completed" && s.recap_title);

  // Folders: "<Campaign>" / "Sessions", "<Campaign>" / "Lore" / "<Type>".
  const root = await store.ensureFolder(campaign.name, null);
  const sessionFolder = sessionsDone.length ? await store.ensureFolder("Sessions", root) : null;
  const loreFolder = entityList.length ? await store.ensureFolder("Lore", root) : null;
  const typeFolders = new Map();
  for (const e of entityList) {
    const name = folderForType(e.entity_type);
    if (!typeFolders.has(name)) typeFolders.set(name, await store.ensureFolder(name, loreFolder));
  }

  // Pass 1: make sure every document exists, so links can point at real ids.
  const existing = await store.existing();
  const ids = new Map(); // kazkarId -> docId
  const ensure = async (kazkarId, name, folder, kind) => {
    let id = existing.get(kazkarId);
    if (id) stats.updated++;
    else {
      id = await store.createEntry({ name, folder, kazkarId, kind });
      stats.created++;
    }
    ids.set(kazkarId, id);
  };
  for (const s of sessionsDone) await ensure(s.id, sessionName(s), sessionFolder, "session");
  for (const e of entityList) await ensure(e.id, e.name, typeFolders.get(folderForType(e.entity_type)), "entity");

  const link = (kazkarId, label) => {
    const id = ids.get(kazkarId) ?? existing.get(kazkarId);
    return id ? store.linkTo(id, label) : null;
  };
  const sessionById = new Map(sessionList.map((s) => [s.id, s]));
  const sessionLink = (sessionId) => {
    const s = sessionById.get(sessionId);
    if (!s) return null;
    return link(sessionId, null) ?? (sessionDate(s.started_at) || null);
  };

  // Pass 2: fetch details and write content.
  const total = sessionsDone.length + entityList.length;
  let done = 0;
  const tick = (label) => progress(label, total ? Math.round((++done / total) * 100) : 100);

  await pool(sessionsDone, 4, async (s) => {
    const recap = await client.getRecap(s.id);
    if (!recap) return tick(s.recap_title);
    const pages = sessionPages(recap, link).map((p, i) => ({ key: `s${i}`, type: "text", ...p }));
    await store.writeEntry(ids.get(s.id), { name: sessionName(recap), folder: sessionFolder, pages });
    stats.sessions++;
    tick(recap.title);
  });

  await pool(entityList, 4, async (e) => {
    const full = (await client.getEntity(e.id)) ?? e;
    const pages = [];
    const img = imageUrl(full);
    if (img) pages.push({ key: "img", name: "Portrait", type: "image", src: img });
    // Editable Markdown description (round-trips back on push); `guard` tells the
    // store not to overwrite it once the GM has edited it.
    const descMd = entityDescriptionMarkdown(full, link);
    if (descMd) pages.push({ key: "desc", name: "Description", type: "text", format: "markdown", markdown: descMd, guard: true });
    // Read-only details (meta, relations, timeline), regenerated each import.
    pages.push({ key: "details", name: "Details", type: "text", html: entityHtml(full, link, sessionLink) });
    await store.writeEntry(ids.get(e.id), { name: full.name, folder: typeFolders.get(folderForType(e.entity_type)), pages });
    stats.entities++;
    tick(full.name);
  });

  progress("Done", 100);
  return stats;
}
