import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { WebSocket } from "ws";
import type { ServerMsg } from "../src/shared/protocol";
import { RESUME_MS, RoomHub } from "../src/shared/room-core";

const state = (p: [number, number, number]) => ({ t: "state", p, v: [1, 0, 0], yaw: 1, pitch: 0, st: "swing", anchor: [1, 50, 1], hand: 1 });

test("hub: rooms, late join, validation, resume and expiry", () => {
  let now = 0;
  const hub = new RoomHub(() => now);
  const inbox: Record<string, ServerMsg[]> = { a: [], b: [] };
  const a = hub.connect({ t: "hello", name: "<b>Ann</b>", suit: "solar" }, (m) => inbox.a.push(m))!;
  hub.handle(a, { t: "create", public: false });
  const joined = inbox.a.find((m) => m.t === "joined")!;
  assert.ok(joined.t === "joined");
  assert.equal(joined.players[0].name, "bAnnb");
  now += 500;
  hub.handle(a, state([3, 62, 30]));
  const b = hub.connect({ t: "hello", name: "Bo", suit: "nope" }, (m) => inbox.b.push(m))!;
  hub.handle(b, { t: "list" });
  assert.deepEqual(inbox.b.at(-1), { t: "rooms", rooms: [] }, "private rooms stay hidden");
  hub.handle(b, { t: "join", code: joined.code.toLowerCase() });
  const late = inbox.b.find((m) => m.t === "joined")!;
  assert.ok(late.t === "joined" && late.players.find((p) => p.id === a)!.st === "swing", "late joiner gets current state");
  now += 100;
  hub.handle(a, state([900, 62, 30]));
  assert.equal(inbox.a.at(-1)!.t, "correct", "teleport hack rejected");
  const token = (inbox.b[0] as { token: string }).token;
  hub.disconnect(b);
  assert.equal(hub.connect({ t: "hello", name: "Bo", suit: "solar", token }, () => {}), b, "resumes same identity");
  hub.disconnect(b);
  now += RESUME_MS + 1;
  hub.handle(a, { t: "ping", ts: 1 });
  hub.tick();
  assert.ok(inbox.a.some((m) => m.t === "player_leave" && m.id === b));
});

test("websocket server: two real clients, snapshots and disconnect", async () => {
  const port = 8899;
  const server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(port) }, stdio: "pipe" });
  try {
    await new Promise<void>((res, rej) => {
      server.stdout.on("data", () => res());
      server.on("exit", () => rej(new Error("server exited")));
    });
    const client = async (name: string) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      const got: ServerMsg[] = [];
      ws.on("message", (d) => got.push(JSON.parse(d.toString())));
      await new Promise((r) => ws.on("open", r));
      ws.send(JSON.stringify({ t: "hello", name, suit: "verdant" }));
      const wait = async (pred: (m: ServerMsg) => boolean) => {
        for (let i = 0; i < 300; i++) {
          const m = got.find(pred);
          if (m) return m;
          await new Promise((r) => setTimeout(r, 10));
        }
        throw new Error("timeout");
      };
      return { ws, wait, send: (m: unknown) => ws.send(JSON.stringify(m)) };
    };
    const a = await client("A");
    a.send({ t: "create", public: true });
    const room = (await a.wait((m) => m.t === "joined")) as Extract<ServerMsg, { t: "joined" }>;
    const b = await client("B");
    b.send({ t: "join", code: room.code });
    await b.wait((m) => m.t === "joined" && m.players.length === 2);
    await a.wait((m) => m.t === "player_join");
    a.send(state([1, 62, 38]));
    await b.wait((m) => m.t === "snapshot" && m.players.some((p) => p.name === "A" && p.st === "swing" && p.p[2] === 38));
    b.ws.close();
    await a.wait((m) => m.t === "snapshot" && m.players.some((p) => p.name === "B" && p.away));
    const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json();
    assert.equal(health.ok, true);
    a.ws.close();
  } finally {
    server.kill("SIGKILL");
  }
});
