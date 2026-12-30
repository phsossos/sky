import { createServer } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { createStore } from "../src/server/store";
import { RoomHub } from "../src/shared/room-core";

const PORT = Number(process.env.PORT ?? 8787);
const ALLOWED = (process.env.ALLOWED_ORIGINS ?? "*").split(",").map((s) => s.trim());
const originOk = (o?: string) => ALLOWED.includes("*") || (!!o && ALLOWED.includes(o));

const store = createStore();
const first = Number(process.env.FIRST_EVENT_SECONDS) || undefined;
const hub = new RoomHub(Date.now, store, first);

const http = createServer((req, res) => {
  const origin = req.headers.origin;
  if (origin && originOk(origin)) res.setHeader("Access-Control-Allow-Origin", origin);
  if (req.url === "/health" || req.url === "/") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, progress: store.kind, ...hub.stats() }));
    return;
  }
  res.writeHead(404).end();
});

const wss = new WebSocketServer({
  server: http,
  path: "/ws",
  maxPayload: 4096,
  verifyClient: ({ origin }: { origin: string }) => originOk(origin),
});

const owners = new Map<string, WebSocket>();
const alive = new WeakSet<WebSocket>();

wss.on("connection", (ws) => {
  let id: string | null = null;
  alive.add(ws);
  ws.on("pong", () => alive.add(ws));
  ws.on("error", () => ws.terminate());
  ws.on("message", (data) => {
    let msg: unknown;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }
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
    if (!alive.has(ws)) {
      ws.terminate();
      continue;
    }
    alive.delete(ws);
    ws.ping();
  }
}, 10_000);

http.listen(PORT, "0.0.0.0", () => console.log(`skythread server listening on :${PORT}`));

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    clearInterval(tick);
    clearInterval(heartbeat);
    for (const ws of wss.clients) ws.close(1012);
    // write progress before exiting so a redeploy loses nothing
    void hub.flushProfiles().finally(() => http.close(() => process.exit(0)));
    setTimeout(() => process.exit(0), 2500).unref();
  });
}
