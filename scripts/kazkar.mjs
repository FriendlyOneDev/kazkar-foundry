// Foundry entry point: settings, the "Import from Kazkar" button and dialog, and the
// journal store adapter used by runImport.

import { KazkarClient, DEFAULT_ENDPOINT, parseKazkarCommand } from "./api.mjs";
import { runImport } from "./import.mjs";
import { esc, paragraphs, linksToRefs, hashText } from "./render.mjs";

const ID = "kazkar";
const t = (k, data) => (data ? game.i18n.format(`KAZKAR.${k}`, data) : game.i18n.localize(`KAZKAR.${k}`));

Hooks.once("init", () => {
  // Client scope: the key stays in the GM's browser. World settings are readable by players.
  game.settings.register(ID, "apiKey", {
    name: "KAZKAR.Settings.ApiKey",
    hint: "KAZKAR.Settings.ApiKeyHint",
    scope: "client",
    config: true,
    type: String,
    default: "",
  });
  game.settings.register(ID, "playersCanSee", {
    name: "KAZKAR.Settings.PlayersCanSee",
    hint: "KAZKAR.Settings.PlayersCanSeeHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
  });
  game.settings.register(ID, "autoPush", {
    name: "KAZKAR.Settings.AutoPush",
    hint: "KAZKAR.Settings.AutoPushHint",
    scope: "client",
    config: true,
    type: Boolean,
    default: false,
  });
  game.settings.register(ID, "endpoint", { scope: "client", config: false, type: String, default: DEFAULT_ENDPOINT });
  game.settings.register(ID, "lastCampaign", { scope: "client", config: false, type: String, default: "" });
});

// Mask the key field in the settings form.
Hooks.on("renderSettingsConfig", (_app, html) => {
  const root = html instanceof HTMLElement ? html : html[0];
  const input = root?.querySelector(`input[name="${ID}.apiKey"]`);
  if (input) {
    input.type = "password";
    input.autocomplete = "off";
  }
});

Hooks.on("renderJournalDirectory", (_app, html) => {
  if (!game.user.isGM) return;
  const root = html instanceof HTMLElement ? html : html[0];
  if (!root || root.querySelector(".kazkar-import")) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "kazkar-import";
  button.innerHTML = `<i class="fas fa-feather-pointed"></i> ${esc(t("Button"))}`;
  button.addEventListener("click", (ev) => {
    ev.preventDefault();
    openImportDialog();
  });
  const push = document.createElement("button");
  push.type = "button";
  push.className = "kazkar-push";
  push.innerHTML = `<i class="fas fa-cloud-arrow-up"></i> ${esc(t("PushButton"))}`;
  push.addEventListener("click", (ev) => {
    ev.preventDefault();
    pushEdited();
  });
  const actions = root.querySelector(".header-actions") ?? root.querySelector(".directory-header");
  (actions ?? root).append(button, push);
});

function client() {
  return new KazkarClient(game.settings.get(ID, "apiKey"), { endpoint: game.settings.get(ID, "endpoint") });
}

// Writes the import/push make carry this option so the auto-push hooks ignore them
// (otherwise an import would immediately push everything straight back).
const IMPORT_OPT = { kazkarImport: true };

// A guarded page (the editable Description) counts as GM-edited when its current
// Markdown no longer matches the hash stored at import.
function pageEdited(page) {
  const stored = page.getFlag(ID, "importHash");
  if (stored == null) return false;
  return hashText(page.text?.markdown ?? "") !== stored;
}

// Map Foundry journal docId -> Kazkar entity id, to turn content links back into refs.
function docToKazkarMap() {
  const m = new Map();
  for (const j of game.journal) {
    const kid = j.getFlag(ID, "id");
    if (kid) m.set(j.id, kid);
  }
  return m;
}

// True when the GM renamed a Kazkar entity entry or edited its description.
function entryEdited(doc) {
  if (doc.getFlag(ID, "kind") !== "entity") return false;
  const importName = doc.getFlag(ID, "importName");
  if (importName != null && doc.name !== importName) return true;
  const page = doc.pages.find((p) => p.getFlag(ID, "key") === "desc");
  return !!page && pageEdited(page);
}

// Push one entity entry's name + description back to Kazkar (needs a write-enabled key).
async function pushEntry(doc) {
  const entityId = doc.getFlag(ID, "id");
  if (!entityId || doc.getFlag(ID, "kind") !== "entity") return;
  const page = doc.pages.find((p) => p.getFlag(ID, "key") === "desc");
  const fields = { name: doc.name };
  if (page) fields.description = linksToRefs(page.text?.markdown ?? "", docToKazkarMap());
  await client().updateEntity(entityId, fields);
  // Now in sync: re-record the baseline so re-import and the next edit-check start here.
  await doc.update({ flags: { [ID]: { importName: doc.name } } }, IMPORT_OPT);
  if (page) await page.update({ flags: { [ID]: { key: "desc", importHash: hashText(page.text?.markdown ?? "") } } }, IMPORT_OPT);
}

async function pushEdited() {
  if (!game.settings.get(ID, "apiKey")) return ui.notifications.warn(t("NoKey"));
  const edited = [...game.journal].filter((j) => entryEdited(j));
  if (!edited.length) return ui.notifications.info(t("PushNone"));
  let ok = 0;
  for (const doc of edited) {
    try {
      await pushEntry(doc);
      ok++;
    } catch (e) {
      console.error("Kazkar | push failed", e);
      ui.notifications.error(`Kazkar: ${e.message}`);
    }
  }
  if (ok) ui.notifications.info(t("PushDone", { count: ok }));
}

// Auto-push (when enabled): debounce per entry so a flurry of edits sends once.
const pushTimers = new Map();
function schedulePush(doc) {
  if (!game.settings.get(ID, "autoPush") || !game.user.isGM) return;
  if (!doc || doc.getFlag(ID, "kind") !== "entity") return;
  clearTimeout(pushTimers.get(doc.id));
  pushTimers.set(
    doc.id,
    setTimeout(() => {
      pushTimers.delete(doc.id);
      pushEntry(doc).catch((e) => {
        console.error("Kazkar | auto-push failed", e);
        ui.notifications.error(`Kazkar: ${e.message}`);
      });
    }, 1500)
  );
}

Hooks.on("updateJournalEntry", (doc, _chg, opts, userId) => {
  if (opts?.kazkarImport || userId !== game.user.id) return;
  schedulePush(doc);
});
Hooks.on("updateJournalEntryPage", (page, _chg, opts, userId) => {
  if (opts?.kazkarImport || userId !== game.user.id) return;
  if (page.getFlag(ID, "key") !== "desc") return;
  schedulePush(page.parent);
});

function progressBar() {
  const v13 = foundry.utils.isNewerVersion(game.version, "13") || game.release?.generation >= 13;
  if (v13) {
    const note = ui.notifications.info(t("Importing"), { progress: true });
    return (label, pct) => note.update({ pct: pct / 100, message: `${t("Importing")} ${label}` });
  }
  return (label, pct) => SceneNavigation.displayProgressBar({ label: `${t("Importing")} ${label}`, pct });
}

export async function openImportDialog() {
  const { DialogV2 } = foundry.applications.api;
  if (!game.settings.get(ID, "apiKey")) {
    return DialogV2.prompt({
      window: { title: t("Title") },
      content: `<p>${t("NoKey")}</p><p><a href="https://kazkar.ai/dashboard/connections">kazkar.ai/dashboard/connections</a></p>`,
      ok: { label: t("OpenSettings"), callback: () => game.settings.sheet.render(true) },
    });
  }

  let campaigns;
  try {
    campaigns = await client().listCampaigns();
  } catch (e) {
    return ui.notifications.error(`Kazkar: ${e.message}`);
  }
  if (!campaigns.length) return ui.notifications.warn(t("NoCampaigns"));

  const last = game.settings.get(ID, "lastCampaign");
  const options = campaigns
    .map((c) => `<option value="${esc(c.id)}" ${c.id === last ? "selected" : ""}>${esc(c.name)}${c.system ? ` (${esc(c.system)})` : ""}</option>`)
    .join("");
  const content = `
    <div class="kazkar-dialog">
      <div class="form-group"><label>${t("Campaign")}</label><select name="campaign">${options}</select></div>
      <div class="form-group"><label><input type="checkbox" name="sessions" checked> ${t("ImportSessions")}</label></div>
      <div class="form-group"><label><input type="checkbox" name="lore" checked> ${t("ImportLore")}</label></div>
      <p class="hint">${t("Hint")}</p>
    </div>`;

  const choice = await DialogV2.prompt({
    window: { title: t("Title") },
    content,
    ok: {
      label: t("Import"),
      callback: (_ev, button) => {
        const f = button.form.elements;
        return { campaign: f.campaign.value, sessions: f.sessions.checked, lore: f.lore.checked };
      },
    },
    rejectClose: false,
  });
  if (!choice || (!choice.sessions && !choice.lore)) return;

  const campaign = campaigns.find((c) => c.id === choice.campaign);
  await game.settings.set(ID, "lastCampaign", campaign.id);
  try {
    const stats = await runImport({
      client: client(),
      campaign,
      store: journalStore(),
      sessions: choice.sessions,
      lore: choice.lore,
      progress: progressBar(),
    });
    ui.notifications.info(t("Done", { sessions: stats.sessions, entities: stats.entities, campaign: campaign.name }));
  } catch (e) {
    console.error("Kazkar | import failed", e);
    ui.notifications.error(`Kazkar: ${e.message}`);
  }
}

export function journalStore() {
  const OBSERVER = CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;
  const NONE = CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE;
  return {
    async ensureFolder(name, parent) {
      const found = game.folders.find((f) => f.type === "JournalEntry" && f.name === name && (f.folder?.id ?? null) === parent);
      if (found) return found.id;
      const created = await Folder.create({ name, type: "JournalEntry", folder: parent, color: parent ? null : "#8b0000" });
      return created.id;
    },
    async existing() {
      const map = new Map();
      for (const j of game.journal) {
        const id = j.getFlag(ID, "id");
        if (id) map.set(id, j.id);
      }
      return map;
    },
    async createEntry({ name, folder, kazkarId, kind }) {
      const doc = await JournalEntry.create({
        name,
        folder,
        ownership: { default: game.settings.get(ID, "playersCanSee") ? OBSERVER : NONE },
        flags: { [ID]: { id: kazkarId, kind } },
      });
      return doc.id;
    },
    async writeEntry(docId, { name, pages }) {
      const doc = game.journal.get(docId);
      if (!doc) return;
      // Track the imported name so a GM rename can be detected for push.
      if (doc.name !== name || doc.getFlag(ID, "importName") !== name) {
        await doc.update({ name, flags: { [ID]: { importName: name } } }, IMPORT_OPT);
      }
      const FORMATS = CONST.JOURNAL_ENTRY_PAGE_FORMATS;
      const updates = [];
      const creates = [];
      pages.forEach((p, i) => {
        const markdown = p.format === "markdown";
        const flags = { [ID]: { key: p.key } };
        if (p.guard) flags[ID].importHash = hashText(p.markdown ?? "");
        const data =
          p.type === "image"
            ? { src: p.src }
            : markdown
            ? { text: { markdown: p.markdown ?? "", format: FORMATS.MARKDOWN } }
            : { text: { content: p.html, format: FORMATS.HTML } };
        const page = doc.pages.find((pg) => pg.getFlag(ID, "key") === p.key);
        if (page) {
          // Edit-protection: never clobber a guarded page the GM has changed since import.
          if (p.guard && pageEdited(page)) return;
          updates.push({ _id: page.id, name: p.name, flags, ...data });
        } else {
          creates.push({ name: p.name, type: p.type, sort: (i + 1) * 100, flags, ...data });
        }
      });
      if (updates.length) await doc.updateEmbeddedDocuments("JournalEntryPage", updates, IMPORT_OPT);
      if (creates.length) await doc.createEmbeddedDocuments("JournalEntryPage", creates, IMPORT_OPT);
    },
    linkTo(docId, label) {
      const safe = label ? esc(String(label).replace(/[{}[\]]/g, "")) : "";
      return `@UUID[JournalEntry.${docId}]${safe ? `{${safe}}` : ""}`;
    },
  };
}

// /kazkar <question>  (or /kazkar ultra <question>) — ask the last-imported campaign.
// Returning false stops Foundry from posting the raw command as a message.
Hooks.on("chatMessage", (_log, text) => {
  const cmd = parseKazkarCommand(text);
  if (!cmd) return;
  runAsk(cmd.question, cmd.mode);
  return false;
});

async function runAsk(question, mode) {
  const whisper = [game.user.id];
  const speaker = { alias: "Kazkar" };
  const say = (html) => ChatMessage.create({ content: html, whisper, speaker });

  if (!game.settings.get(ID, "apiKey")) return say(`<p>${esc(t("NoKey"))}</p>`);
  const campaignId = game.settings.get(ID, "lastCampaign");
  if (!campaignId) return say(`<p>${esc(t("AskNoCampaign"))}</p>`);

  await say(`<p><em>${esc(t("AskThinking", { question }))}</em></p>`);
  let res;
  try {
    res = await client().ask(campaignId, question, mode);
  } catch (e) {
    return say(`<p>Kazkar: ${esc(e.message)}</p>`);
  }
  if (!res || res.error) return say(`<p>${esc(res?.message || "Kazkar could not answer that.")}</p>`);

  const sources = Array.isArray(res.sources) && res.sources.length
    ? `<p class="kazkar-ask-sources"><strong>${esc(t("AskSources"))}:</strong> ${res.sources.map((s) => esc(s.label)).filter(Boolean).join(", ")}</p>`
    : "";
  return say(
    `<div class="kazkar-ask"><p class="kazkar-ask-q"><strong>${esc(question)}</strong></p>${paragraphs(res.answer)}${sources}</div>`
  );
}

Hooks.once("ready", () => {
  game.modules.get(ID).api = { openImportDialog, ask: runAsk, push: pushEdited, pushEntry };
});
