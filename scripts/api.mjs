// Minimal client for the Kazkar MCP endpoint (stateless JSON-RPC over HTTP).
// Uses the user's personal key from Dashboard → Connections. No Foundry globals here,
// so it runs under plain Node for tests.

export const DEFAULT_ENDPOINT = "https://kazkar.ai/api/mcp";

export class KazkarError extends Error {}

let rpcId = 0;

// Parse a JSON-RPC response that may come back as plain JSON or as an SSE stream.
export function parseRpcBody(text) {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) return JSON.parse(trimmed);
  const data = trimmed
    .split("\n")
    .filter((l) => l.startsWith("data:"))
    .map((l) => l.slice(5).trim())
    .filter(Boolean)
    .pop();
  if (!data) throw new KazkarError("Empty response from Kazkar.");
  return JSON.parse(data);
}

// Pull the tool payload out of a tools/call result. Objects arrive as structuredContent;
// the text block is "<summary>\n\n<json>" for every client.
export function extractToolData(result) {
  if (!result) throw new KazkarError("Empty result from Kazkar.");
  const text = result.content?.find((c) => c.type === "text")?.text ?? "";
  if (result.isError) throw new KazkarError(text || "Kazkar returned an error.");
  if (result.structuredContent) return result.structuredContent;
  const idx = text.indexOf("\n\n");
  if (idx === -1) return null;
  return JSON.parse(text.slice(idx + 2));
}

export class KazkarClient {
  // Browsers throw "Illegal invocation" if window.fetch is called as a method of another
  // object, so the default is wrapped rather than stored bare.
  constructor(key, { endpoint = DEFAULT_ENDPOINT, fetchImpl = (...a) => globalThis.fetch(...a) } = {}) {
    if (!key) throw new KazkarError("No Kazkar key set. Add one in the module settings.");
    this.key = key.trim();
    this.endpoint = endpoint;
    this.fetch = fetchImpl;
  }

  async call(name, args = {}) {
    let res;
    try {
      res = await this.fetch(this.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${this.key}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: ++rpcId,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });
    } catch (e) {
      throw new KazkarError(`Could not reach Kazkar (${e.message}).`);
    }
    if (res.status === 401) throw new KazkarError("Kazkar rejected the key. Create a new one in Dashboard → Connections.");
    if (!res.ok) throw new KazkarError(`Kazkar returned HTTP ${res.status}.`);
    const body = parseRpcBody(await res.text());
    if (body.error) throw new KazkarError(body.error.message || "Kazkar returned an error.");
    return extractToolData(body.result);
  }

  // Follow nextCursor until exhausted. `key` is the array field in each page.
  async all(name, args, key) {
    const out = [];
    let cursor;
    for (let page = 0; page < 100; page++) {
      const data = await this.call(name, { ...args, limit: 50, ...(cursor ? { cursor } : {}) });
      out.push(...(data?.[key] ?? []));
      cursor = data?.nextCursor;
      if (!cursor) break;
    }
    return out;
  }

  listCampaigns() { return this.all("list_campaigns", {}, "campaigns"); }
  listSessions(campaignId) { return this.all("list_sessions", { campaign_id: campaignId }, "sessions"); }
  // keep_refs:true so @[Name](uuid) survive into the data — the import turns them
  // into Foundry content links (otherwise inline cross-links are silently lost),
  // and the editable description can round-trip them back on push.
  getRecap(sessionId) { return this.call("get_session_recap", { session_id: sessionId, keep_refs: true }); }
  listLore(campaignId) { return this.all("list_lore_entities", { campaign_id: campaignId }, "entities"); }
  getEntity(entityId) { return this.call("get_lore_entity", { entity_id: entityId, keep_refs: true }); }

  // Ask returns either { answer, sources, mode, charged_seconds, campaign } or { error, message }.
  ask(campaignId, question, mode = "regular") {
    return this.call("ask_campaign", { campaign_id: campaignId, question, mode });
  }

  // Push a GM's edits back. Only the fields given are changed; properties are shallow-merged.
  updateEntity(entityId, fields) {
    return this.call("update_lore_entity", { entity_id: entityId, ...fields });
  }
}

// Parse a Kazkar chat command. Returns { question, mode } or null if `text` isn't one.
// Forms: "/kazkar <question>", "/kazkar ultra <question>" (also accepts /ask).
export function parseKazkarCommand(text) {
  const m = String(text ?? "").match(/^\s*\/(?:kazkar|ask)\b\s*(.*)$/is);
  if (!m) return null;
  let rest = m[1].trim();
  let mode = "regular";
  const ultra = rest.match(/^ultra\b\s*(.*)$/is);
  if (ultra) {
    mode = "ultra";
    rest = ultra[1].trim();
  }
  return rest ? { question: rest, mode } : null;
}
