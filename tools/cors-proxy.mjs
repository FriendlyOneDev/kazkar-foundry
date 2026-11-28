// Local test helper: forwards requests to the Kazkar MCP endpoint and adds CORS
// headers, so the module can be tested from a local Foundry before CORS is live on
// kazkar.ai. Not shipped in the release zip.
//
//   node tools/cors-proxy.mjs                         # → https://kazkar.ai/api/mcp on :8787
//   TARGET=https://staging.kazkar.ai/api/mcp PORT=8787 node tools/cors-proxy.mjs
import { createServer } from "node:http";

const TARGET = process.env.TARGET || "https://kazkar.ai/api/mcp";
const PORT = Number(process.env.PORT || 8787);
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, WWW-Authenticate",
};

createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, CORS).end();
    return;
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try {
    const upstream = await fetch(TARGET, {
      method: req.method,
      headers: {
        "Content-Type": req.headers["content-type"] ?? "application/json",
        Accept: req.headers.accept ?? "application/json, text/event-stream",
        ...(req.headers.authorization ? { Authorization: req.headers.authorization } : {}),
      },
      body: req.method === "GET" ? undefined : Buffer.concat(chunks),
    });
    const body = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(upstream.status, { ...CORS, "Content-Type": upstream.headers.get("content-type") ?? "application/json" });
    res.end(body);
    console.log(`${req.method} → ${upstream.status} (${body.length} bytes)`);
  } catch (e) {
    res.writeHead(502, CORS).end(JSON.stringify({ error: String(e) }));
    console.error("upstream error:", e);
  }
}).listen(PORT, () => console.log(`Kazkar CORS proxy on http://localhost:${PORT} → ${TARGET}`));
