import { createServer } from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { resolve, sep, extname } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { createStore } from "../src/server/store";
import { RoomHub } from "../src/shared/room-core";

const PORT = Number(process.env.PORT ?? 8787);
const DIST = resolve(process.cwd(), "dist");
const ALLOWED = (process.env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);

function originOk(origin: string | undefined, host?: string) {
  if (!origin) return true; // native clients and local health checks
  if (ALLOWED.includes("*") || ALLOWED.includes(origin)) return true;
  // The production website and WebSocket endpoint are served by this same Render origin.
  try { return !!host && new URL(origin).host === host; } catch { return false; }
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".bin": "application/octet-stream",
  ".wasm": "application/wasm",
  ".ktx2": "image/ktx2",
  ".hdr": "image/vnd.radiance",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};

const store = createStore();
const first = Number(process.env.FIRST_EVENT_SECONDS) || undefined;
const hub = new RoomHub(Date.now, store, first);

function sendJson(res: import("node:http").ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(JSON.stringify(body));
}

async function serveStatic(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    sendJson(res, 405, { error: "method_not_allowed" });
    return;
  }
  if (!existsSync(resolve(DIST, "index.html"))) {
    sendJson(res, 503, { error: "frontend_not_built", message: "Render build must run npm run build before starting the server." });
    return;
  }

  let pathname = "/";
  try { pathname = decodeURIComponent(new URL(req.url ?? "/", "http://render.local").pathname); }
  catch { sendJson(res, 400, { error: "bad_url" }); return; }

  // Serve existing files from dist. Unknown extensionless paths fall back to the SPA entry.
  const candidate = resolve(DIST, `.${pathname}`);
  const insideDist = candidate === DIST || candidate.startsWith(DIST + sep);
  let file = insideDist && existsSync(candidate) && statSync(candidate).isFile() ? candidate : "";
  if (!file) {
    if (extname(pathname)) { sendJson(res, 404, { error: "not_found" }); return; }
    file = resolve(DIST, "index.html");
  }

  const ext = extname(file).toLowerCase();
  res.writeHead(200, {
    "content-type": MIME[ext] ?? "application/octet-stream",
    "cache-control": file.endsWith("index.html") ? "no-cache" : "public, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
  });
  if (req.method === "HEAD") { res.end(); return; }
  createReadStream(file).pipe(res);
}

const http = createServer((req, res) => {
  if (req.url === "/health" || req.url === "/health/") {
    const frontendReady = existsSync(resolve(DIST, "index.html"));
    sendJson(res, frontendReady ? 200 : 503, { ok: frontendReady, app: "SKYTHREAD", frontend: frontendReady, progress: store.kind, ...hub.stats() });
    return;
  }
  void serveStatic(req, res).catch((err) => {
    console.error("static server error", err);
    if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
    else res.destroy();
  });
});

const wss = new WebSocketServer({
  server: http,
  path: "/ws",
  maxPayload: 16_384,
  verifyClient: ({ origin, req }: { origin: string; req: import("node:http").IncomingMessage }) => originOk(origin, req.headers.host),
});

const owners = new Map<string, WebSocket>();
const alive = new WeakSet<WebSocket>();

wss.on("connection", (ws) => {
  let id: string | null = null;
  alive.add(ws);
  ws.on("pong", () => alive.add(ws));
  ws.on("error", (err) => { console.error("websocket error", err.message); ws.terminate(); });
  ws.on("message", (data) => {
    let msg: unknown;
    try { msg = JSON.parse(data.toString()); }
    catch { return; }
    if (!id) {
      id = hub.connect(msg, (m) => {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
      });
      if (id) owners.set(id, ws);
      return;
    }
    hub.handle(id, msg);
  });
  ws.on("close", () => {
    // A resumed session may already belong to a newer socket.
    if (id && owners.get(id) === ws) {
      owners.delete(id);
      hub.disconnect(id);
    }
  });
});

const tick = setInterval(() => hub.tick(), 1000 / 15);
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!alive.has(ws)) { ws.terminate(); continue; }
    alive.delete(ws);
    ws.ping();
  }
}, 10_000);

http.listen(PORT, "0.0.0.0", () => console.log(`SKYTHREAD web + multiplayer server listening on :${PORT}`));

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    clearInterval(tick);
    clearInterval(heartbeat);
    for (const ws of wss.clients) ws.close(1012);
    void hub.flushProfiles().finally(() => http.close(() => process.exit(0)));
    setTimeout(() => process.exit(0), 2500).unref();
  });
}
