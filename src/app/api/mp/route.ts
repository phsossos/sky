import { createStore } from "@/server/store";
import { RoomHub } from "@/shared/room-core";
import type { ServerMsg } from "@/shared/protocol";

export const dynamic = "force-dynamic";

/**
 * HTTP relay fallback (used when NEXT_PUBLIC_WS_URL is not set, e.g. in a single-instance preview).
 * Same authoritative RoomHub as the WebSocket server; state lives in this process's memory.
 */
const g = globalThis as typeof globalThis & {
  __hub?: { hub: RoomHub; queues: Map<string, ServerMsg[]> };
};

function store() {
  if (!g.__hub) {
    const hub = new RoomHub(Date.now, createStore());
    g.__hub = { hub, queues: new Map() };
    setInterval(() => hub.tick(6000), 100).unref?.();
  }
  return g.__hub;
}

const sink = (q: ServerMsg[]) => (m: ServerMsg) => {
  // only the newest snapshot matters for a polling client
  if (m.t === "snapshot" || m.t === "world" || m.t === "city" || m.t === "profile") {
    const i = q.findIndex((x) => x.t === m.t);
    if (i >= 0) q.splice(i, 1);
  }
  q.push(m);
  if (q.length > 64) q.shift();
};

export async function POST(req: Request) {
  const text = await req.text();
  if (text.length > 8000) return Response.json({ error: "too_large" }, { status: 413 });
  let body: { id?: string; token?: string; messages?: unknown[] };
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: "bad_json" }, { status: 400 });
  }
  const { hub, queues } = store();
  const messages = Array.isArray(body.messages) ? body.messages.slice(0, 16) : [];
  let id = body.id && body.token && hub.has(body.id, body.token) ? body.id : null;

  if (!id) {
    const q: ServerMsg[] = [];
    id = hub.connect(messages.shift(), sink(q));
    if (!id) return Response.json({ error: "hello_required" }, { status: 409 });
    queues.set(id, q);
  } else {
    // resume if the hub had marked this poller as away
    const hello = messages[0] as { t?: string; token?: string } | undefined;
    if (hello?.t === "hello") {
      const q: ServerMsg[] = [];
      hub.connect(messages.shift(), sink(q));
      queues.set(id, q);
    }
  }
  for (const m of messages) hub.handle(id, m);
  if (!messages.length) hub.handle(id, { t: "ping", ts: 0 });
  const q = queues.get(id);
  const out = q ? q.splice(0, q.length) : [];
  return Response.json({ id, messages: out });
}
