/** Real server process, real sockets: shared incidents, late join, reconnect, single completion. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { WebSocket } from "ws";
import type { CityFx, CityState } from "../src/shared/incidents";
import type { ServerMsg } from "../src/shared/protocol";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean, ms: number, what: string) => {
  const end = Date.now() + ms;
  while (!ok()) {
    assert.ok(Date.now() < end, `timeout: ${what}`);
    await sleep(50);
  }
};

async function client(url: string, name: string, token?: string) {
  const ws = new WebSocket(url);
  const c = {
    ws, id: "", token: "", code: "", xp: 0,
    cities: new Map<number, CityState>(),
    last: null as CityState | null,
    fx: [] as CityFx[],
    pos: [0, 62, 40] as [number, number, number],
    send: (m: unknown) => ws.send(JSON.stringify(m)),
  };
  ws.on("message", (d) => {
    const m = JSON.parse(String(d)) as ServerMsg;
    if (m.t === "welcome") { c.id = m.id; c.token = m.token; }
    if (m.t === "joined") { c.code = m.code; c.pos = m.spawn; }
    if (m.t === "city") { c.last = m.city; c.xp = m.xp; c.cities.set(m.city.t, m.city); }
    if (m.t === "fx") c.fx.push(...m.fx);
  });
  await new Promise((r, j) => { ws.on("open", r); ws.on("error", j); });
  c.send({ t: "hello", name, suit: "solar", token });
  await until(() => !!c.id, 3000, "welcome");
  return c;
}

test("two clients share one authoritative incident from report to reward", { timeout: 120_000 }, async () => {
  const port = 8900 + Math.floor(Math.random() * 500);
  const server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(port), ALLOWED_ORIGINS: "*" } });
  try {
    await new Promise<void>((r) => server.stdout.on("data", () => r()));
    const health = (await (await fetch(`http://127.0.0.1:${port}/health`)).json()) as { ok: boolean };
    assert.ok(health.ok);
    const url = `ws://127.0.0.1:${port}/ws`;
    const a = await client(url, "Ann");
    a.send({ t: "create", public: false });
    await until(() => !!a.code, 3000, "room");
    let b = await client(url, "Bo");
    b.send({ t: "join", code: a.code });
    await until(() => !!b.code && !!b.last, 3000, "join");

    // keep both sessions reporting state; A walks to whatever suspect is loose
    let attacking = true;
    const state = (c: typeof a) => c.send({ t: "state", p: c.pos, v: [0, 0, 0], yaw: 0, pitch: 0, st: "walk", anchor: null, hand: 1 });
    const loop = setInterval(() => {
      const loose = a.last?.ents.filter((e) => e.k === "criminal" && !["down", "webbed", "surrender", "captured"].includes(e.s));
      const t = loose?.[0];
      if (t && attacking) {
        const goal = [t.x + 1.4, 0, t.z];
        const d = goal.map((v, i) => v - a.pos[i]);
        const len = Math.hypot(...d);
        const step = Math.min(len, 7);
        if (len > 0.01) a.pos = a.pos.map((v, i) => v + (d[i] / len) * step) as typeof a.pos;
        if (len < 3) {
          a.send({ t: "act", kind: "heavy", target: t.i });
          a.send({ t: "act", kind: "web", target: t.i });
        }
      }
      state(a);
      if (b.ws.readyState === 1) state(b);
    }, 100);

    try {
      await until(() => a.fx.some((f) => f.kind === "report") && b.fx.some((f) => f.kind === "report"), 20_000, "report on both");
      const reportA = a.fx.find((f) => f.kind === "report")!, reportB = b.fx.find((f) => f.kind === "report")!;
      assert.deepEqual(reportA, reportB, "one incident, same id and location");
      await until(() => a.fx.some((f) => f.kind === "hit"), 25_000, "first hit");
      await until(() => b.fx.some((f) => f.kind === "hit"), 2000, "B sees the hit");

      // identical snapshots at identical server times
      const common = [...a.cities.keys()].filter((k) => b.cities.has(k));
      assert.ok(common.length > 10);
      for (const k of common) assert.deepEqual(a.cities.get(k), b.cities.get(k));

      // drop and resume with the same token, then a third player joins late
      const token = b.token, id = b.id;
      b.ws.terminate();
      await sleep(400);
      b = await client(url, "Bo", token);
      assert.equal(b.id, id, "reconnect keeps identity");
      await until(() => !!b.last, 3000, "city after reconnect");
      const late = await client(url, "Cy");
      late.send({ t: "join", code: a.code });
      await until(() => !!late.last, 3000, "late join gets the city");
      assert.equal(late.last!.events[0].id, b.last!.events[0].id);

      await until(() => a.fx.some((f) => f.kind === "secured" || f.kind === "failed"), 60_000, "resolution");
      attacking = false;
      await sleep(1500);
      const done = a.fx.filter((f) => f.kind === "secured" || f.kind === "failed");
      assert.equal(done.length, 1, "resolved exactly once");
      assert.equal(done[0].kind, "secured");
      await until(() => late.last!.events.some((e) => e.id === (done[0] as { event: number }).event && e.phase === "secured"), 3000, "late joiner sees completion");
      const rewards = a.fx.filter((f) => f.kind === "reward");
      assert.equal(rewards.length, 1, "one reward, only for the participant");
      assert.ok(rewards[0].kind === "reward" && rewards[0].to === a.id);
      // the profile total is the authoritative figure (it includes the civilian-help bonus)
      const awards = a.fx.filter((f) => f.kind === "xp" && f.to === a.id);
      assert.equal(awards.length, 1, "one progression award");
      assert.ok(awards[0].kind === "xp" && a.xp === awards[0].amount && a.xp >= (rewards[0].kind === "reward" ? rewards[0].xp : 0));
      assert.equal(a.fx.some((f) => f.kind === "xp" && f.to === b.id), false);
      assert.equal(b.xp, 0);

      // hostile input is ignored without breaking the room
      a.send({ t: "act", kind: "nuke" });
      a.send({ t: "act", kind: "heavy", target: 999999 });
      const before = a.last!.t;
      await until(() => a.last!.t > before, 2000, "still ticking");
      late.ws.close();
    } finally {
      clearInterval(loop);
      a.ws.close();
      b.ws.close();
    }
  } finally {
    server.kill("SIGINT");
  }
});
