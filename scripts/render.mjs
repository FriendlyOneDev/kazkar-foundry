// Pure renderers: Kazkar data → Foundry journal page HTML. No Foundry globals.
// `link(kazkarId, label)` returns a content link for an imported document, or null.

export const SITE = "https://kazkar.ai";
const UTM = "utm_source=foundry&utm_medium=module&utm_campaign=foundry_module";

export const TYPE_FOLDERS = {
  character: "Characters",
  npc: "Characters",
  location: "Locations",
  item: "Items",
  faction: "Factions",
  organization: "Factions",
  event: "Events",
  creature: "Creatures",
};

export function folderForType(type) {
  return TYPE_FOLDERS[type] ?? "Other";
}

export function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function humanize(s) {
  const t = String(s ?? "").replace(/_/g, " ").trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const REF = /@\[([^\]]+)\]\(([0-9a-f-]{36})\)/g;

// Escape text and turn Kazkar "@[Name](uuid)" refs into Foundry links (or plain names).
export function richText(text, link) {
  let out = "";
  let last = 0;
  for (const m of String(text ?? "").matchAll(REF)) {
    out += esc(text.slice(last, m.index));
    out += link?.(m[2], m[1]) ?? esc(m[1]);
    last = m.index + m[0].length;
  }
  return out + esc(String(text ?? "").slice(last));
}

export function paragraphs(text, link) {
  return String(text ?? "")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${richText(p, link)}</p>`)
    .join("\n");
}

// Like richText but for Markdown source (no HTML escaping): @[Name](uuid) refs
// become Foundry content links via `link`, or plain names when not imported.
export function refsToLinks(text, link) {
  let out = "";
  let last = 0;
  const s = String(text ?? "");
  for (const m of s.matchAll(REF)) {
    out += s.slice(last, m.index);
    out += link?.(m[2], m[1]) ?? m[1];
    last = m.index + m[0].length;
  }
  return out + s.slice(last);
}

const UUID_LINK = /@UUID\[JournalEntry\.([A-Za-z0-9]+)\](?:\{([^}]*)\})?/g;

// Reverse of refsToLinks for push: Foundry journal links back to Kazkar @[Name](uuid)
// refs, using docToKazkar (Foundry docId -> Kazkar entity id). Links to docs that
// aren't Kazkar entities (scenes, the GM's own journals) fall back to their label.
export function linksToRefs(markdown, docToKazkar) {
  return String(markdown ?? "").replace(UUID_LINK, (full, docId, label) => {
    const kid = docToKazkar.get(docId);
    const name = label ?? "";
    return kid ? `@[${name}](${kid})` : name || full;
  });
}

// Small stable hash (djb2) to tell whether the GM edited an imported page since
// import, without storing the whole text in a flag.
export function hashText(text) {
  let h = 5381;
  const s = String(text ?? "");
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// The editable description page's Markdown source (refs as Foundry links), or "".
export function entityDescriptionMarkdown(entity, link) {
  return entity.description ? refsToLinks(entity.description, link) : "";
}

function list(items, link) {
  if (!Array.isArray(items) || items.length === 0) return "";
  return `<ul>${items.map((i) => `<li>${richText(typeof i === "string" ? i : JSON.stringify(i), link)}</li>`).join("")}</ul>`;
}

export function footer() {
  return `<p class="kazkar-footer">Chronicled by <a href="${SITE}/?${UTM}">Kazkar.ai</a>, the AI session chronicler for Game Masters.</p>`;
}

export function sessionDate(iso) {
  return iso ? String(iso).slice(0, 10) : "";
}

export function sessionName(session) {
  const title = session.title ?? session.recap_title ?? "Untitled session";
  const date = sessionDate(session.started_at);
  return date ? `${date} · ${title}` : title;
}

const SUMMARY_SECTIONS = [
  ["key_events", "Key events"],
  ["decisions_made", "Decisions"],
  ["action_items", "Open threads"],
  ["combat_highlights", "Combat"],
  ["funny_moments", "Funny moments"],
];

// Returns [{ name, html }] text pages for one session recap.
export function sessionPages(recap, link) {
  const pages = [];
  let chronicle = paragraphs(recap.narrative, link);
  if (recap.highlights?.length) chronicle += `\n<h2>Highlights</h2>\n${list(recap.highlights, link)}`;
  if (recap.epilogue) chronicle += `\n<h2>Epilogue</h2>\n${paragraphs(recap.epilogue, link)}`;
  pages.push({ name: "Chronicle", html: `${chronicle}\n${footer()}` });

  const bs = recap.bullet_summary;
  if (bs && typeof bs === "object") {
    const html = SUMMARY_SECTIONS.filter(([k]) => bs[k]?.length)
      .map(([k, label]) => `<h2>${label}</h2>\n${list(bs[k], link)}`)
      .join("\n");
    if (html) pages.push({ name: "Summary", html });
  }
  return pages;
}

export function imageUrl(entity) {
  const url = entity.properties?.image_url;
  if (!url || typeof url !== "string") return null;
  if (/^https?:\/\//.test(url)) return url;
  return url.startsWith("/") ? `${SITE}${url}` : null;
}

// Read-only "Details" page: meta, relations and timeline. The description lives on
// its own editable Markdown page (entityDescriptionMarkdown) so it can round-trip.
// `sessionLink(sessionId)` links a timeline entry to its imported session, or null.
export function entityHtml(entity, link, sessionLink) {
  const parts = [];
  const meta = [];
  if (entity.aliases?.length) meta.push(`<strong>Also known as:</strong> ${esc(entity.aliases.join(", "))}`);
  if (entity.status) meta.push(`<strong>Status:</strong> ${esc(humanize(entity.status))}`);
  const props = Object.entries(entity.properties ?? {}).filter(
    ([k, v]) => k !== "image_url" && k !== "foundry_notes" && v != null && v !== "" && v !== "unknown" && typeof v !== "object"
  );
  for (const [k, v] of props) meta.push(`<strong>${esc(humanize(k))}:</strong> ${esc(v)}`);
  if (meta.length) parts.push(`<p class="kazkar-meta">${meta.join("<br>")}</p>`);

  const rels = (entity.relations ?? []).filter((r) => r.source_entity_id === entity.id || r.target_entity_id === entity.id);
  if (rels.length) {
    const items = rels.map((r) => {
      const outgoing = r.source_entity_id === entity.id;
      const otherId = outgoing ? r.target_entity_id : r.source_entity_id;
      const other = link?.(otherId, null) ?? null;
      const type = humanize(r.relation_type);
      // Outgoing: "Friend of Sersei". Incoming: "Scribs: friend of Pex".
      const head = !other ? type : outgoing ? `${type} ${other}` : `${other}: ${type.toLowerCase()} ${esc(entity.name)}`;
      const desc = r.description ? ` — ${richText(r.description, link)}` : "";
      return `<li>${head}${desc}</li>`;
    });
    parts.push(`<h2>Relations</h2>\n<ul>${items.join("")}</ul>`);
  }

  if (entity.timeline?.length) {
    const items = entity.timeline.map((t) => {
      const where = sessionLink?.(t.session_id);
      return `<li>${where ? `${where}: ` : ""}${richText(t.update_text, link)}</li>`;
    });
    parts.push(`<h2>Timeline</h2>\n<ul>${items.join("")}</ul>`);
  }

  parts.push(footer());
  return parts.join("\n");
}
