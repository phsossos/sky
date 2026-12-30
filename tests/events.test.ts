/** Invasions, bosses, server authority, shared rooms and persistence. */
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { test } from "node:test";
import { FileStore, PostgresStore } from "../src/server/store";
import { SPAWN, RoomHub } from "../src/shared/room-core";
import type { ClientMsg, ServerMsg } from "../src/shared/protocol";
import { BOSSES } from "../src/shared/rpg/bosses";
import type { Profile } from "../src/shared/rpg/defs";
import { MAX_ALIVE, SITES } from "../src/shared/rpg/events";
import { applyAward, newProfile } from "../src/shared/rpg/profile";
import { MemoryStore, playerIdFor } from "../src/shared/rpg/store";
import { BOSS_ID, LIMB_BASE, RELAY_BASE, type EventKind } from "../src/shared/rpg/types";
import { GameWorld, type WorldPlayer } from "../src/shared/rpg/world";

function setup(ids = ["a", "b"]) {
  const profiles = new Map(ids.map((id) => [id, newProfile()]));
  let now = 0;
  const world = new GameWorld(5, { profile: (id) => profiles.get(id) ?? null, changed: () => {}, now: () => now }, "n", 1e9);
  const players: WorldPlayer[] = ids.map((id) => ({ id, pos: [0, 0, 0], yaw: 0 }));
  const fx: ReturnType<GameWorld["drain"]> = [];
  const run = (s: number, each?: () => void) => {
    for (let i = 0; i < s * 10; i++) {
      each?.();
      now += 100;
      world.step(0.1, players);
      fx.push(...world.drain());
    }
  };
  const goTo = (x: number, z: number) => players.forEach((p, i) => (p.pos = [x + i * 2, 0, z]));
  const e = world.events;
  const start = (kind: EventKind) => {
    goTo(SITES[kind].x, SITES[kind].z + 8);
    assert.ok(world.requestEvent(kind));
    run(19);
  };
  /** keep everyone standing while a test drives the fight */
  const heal = () => ids.forEach((id) => world.city.revive(id));
  const finishBoss = (who = players) => {
    for (let i = 0; i < 3000 && e.phase === "boss"; i++) {
      heal();
      for (const p of who) e.damage(p, BOSS_ID, 30, 0, "heavy");
      run(0.2);
    }
  };
  return { world, e, players, profiles, fx, run, goTo, start, heal, finishBoss };
}

test("invasion lifecycle: warning, approach, three capped waves, Overlord, victory and rewards", () => {
  const t = setup();
  t.goTo(SITES.invasion.x, SITES.invasion.z + 8);
  assert.ok(t.world.requestEvent("invasion"));
  assert.equal(t.world.requestEvent("architect"), false, "no overlapping major events");
  assert.equal(t.e.phase, "warning");
  t.run(8);
  assert.equal(t.e.phase, "approaching");
  t.run(12);
  assert.equal(t.e.phase, "active");
  const seen = new Set<string>();
  for (let i = 0; i < 1500 && !t.e.boss; i++) {
    t.heal();
    const v = t.world.view();
    assert.ok(v.enemies.filter((x) => x.s !== "down").length <= MAX_ALIVE + 1);
    v.enemies.forEach((x) => seen.add(x.k));
    if (i % 5 === 0) for (const x of v.enemies) t.e.damage(t.players[i % 2], x.i, 80, 0, "heavy");
    t.run(0.2);
  }
  assert.deepEqual([...seen].sort(), ["commander", "drone", "heavy", "infantry", "scout"]);
  assert.equal(t.e.boss?.id, "overlord");
  assert.equal(t.e.boss!.max, Math.round(BOSSES.overlord.hp * 1.6), "health scales with two heroes");
  t.run(6);
  const stages = new Set<number>();
  for (let i = 0; i < 3000 && t.e.phase === "boss"; i++) {
    t.heal();
    stages.add(t.e.boss!.stage);
    for (const x of t.world.view().enemies) t.e.damage(t.players[0], x.i, 80, 0, "heavy");
    for (const p of t.players) t.e.damage(p, BOSS_ID, 30, 0, "heavy");
    t.run(0.2);
  }
  assert.deepEqual([...stages], [1, 2, 3]);
  assert.equal(t.e.phase, "victory");
  for (const [, p] of t.profiles) {
    assert.equal(p.counters.boss_overlord, 1);
    assert.equal(p.counters.invasions, 1);
  }
  const totals = [...t.profiles.values()].map((p) => p.total);
  t.run(20);
  assert.equal(t.e.phase, "idle");
  assert.deepEqual([...t.profiles.values()].map((p) => p.total), totals, "no duplicate rewards");
  assert.equal(t.fx.filter((f) => f.kind === "xp" && f.reason === "boss_overlord").length, 2);
});

test("an abandoned event is lost and pays nothing; bystanders are not rewarded", () => {
  const t = setup();
  t.start("siege");
  t.run(8);
  t.players[1].pos = [800, 0, 800];
  t.e.boss!.hp = 20;
  t.heal();
  t.players[0].pos = [t.e.boss!.x, 0, t.e.boss!.z - 4];
  for (let i = 0; i < 20 && t.e.phase === "boss"; i++) { t.e.damage(t.players[0], BOSS_ID, 200, 0, "heavy"); t.run(0.5); }
  // the stage change clamps health, so finish it
  t.finishBoss([t.players[0]]);
  assert.equal(t.e.phase, "victory");
  assert.equal(t.profiles.get("a")!.counters.bosses, 1);
  assert.equal(t.profiles.get("b")!.counters.bosses, undefined);

  const u = setup(["a"]);
  u.start("architect");
  u.goTo(900, 900);
  u.run(115);
  assert.equal(u.e.phase, "idle");
  assert.equal(u.profiles.get("a")!.total, 0);
});

test("Tentacle Architect: armoured until enough limbs are webbed", () => {
  const t = setup(["a"]);
  t.start("architect");
  t.run(6);
  const p = t.players[0], b = () => t.e.boss!;
  const hit = () => { const before = b().hp; t.e.damage(p, BOSS_ID, 100, 0, "heavy"); return before - b().hp; };
  assert.equal(Math.round(hit()), 30);
  t.e.damage(p, LIMB_BASE, 0, 0, "web", 1);
  t.e.damage(p, LIMB_BASE + 1, 0, 0, "web", 1);
  assert.equal(b().state, "vulnerable");
  assert.equal(hit(), 200);
  t.heal();
  t.run(12);
  assert.ok(b().limbs.every((l) => l === 0), "limbs recover");
});

test("Sky Reaver flies until webbed, then stalls; fights on foot in the last stage", () => {
  const t = setup(["a"]);
  t.start("reaver");
  t.run(6);
  const p = t.players[0], b = () => t.e.boss!;
  assert.equal(b().grounded, false);
  assert.ok(b().y > 10);
  for (let i = 0; i < 8 && b().state !== "vulnerable"; i++) t.e.damage(p, BOSS_ID, 0, 0, "web", 1);
  assert.equal(b().state, "vulnerable");
  assert.equal(b().y, 0);
  t.e.damage(p, BOSS_ID, 1e4, 0, "heavy");
  assert.equal(b().stage, 2);
  t.run(3.5);
  t.e.damage(p, BOSS_ID, 1e4, 0, "heavy");
  assert.equal(b().stage, 3);
  assert.equal(b().grounded, true);
});

test("Siege Engine takes little frontal damage; relays stun a boss once until recharged", () => {
  const t = setup(["a"]);
  t.start("siege");
  t.run(6);
  const b = t.e.boss!, p = t.players[0];
  b.h = 0;
  const hit = (z: number) => { p.pos = [b.x, 0, b.z + z]; const before = b.hp; t.e.damage(p, BOSS_ID, 40, 0, "heavy"); return before - b.hp; };
  assert.ok(hit(-4) > hit(4) * 3);
  assert.ok(t.e.damage(p, RELAY_BASE, 0, 0, "web", 1));
  assert.equal(b.state, "vulnerable");
  assert.equal(t.e.damage(p, RELAY_BASE, 0, 0, "web", 1), false);
});

test("telegraphed attacks can be dodged by leaving the area or jumping the ring", () => {
  const damageTaken = (react: (p: WorldPlayer, hazards: ReturnType<GameWorld["view"]>["hazards"]) => void) => {
    const t = setup(["a"]);
    t.start("siege");
    let lost = 0;
    for (let i = 0; i < 400; i++) {
      react(t.players[0], t.world.view().hazards);
      t.run(0.1);
      const c = t.world.city.composure("a");
      if (c < 99) { lost += 100 - c; (t.world.city as unknown as { fighters: Map<string, { composure: number; down: number }> }).fighters.get("a")!.composure = 100; t.world.city.revive("a"); }
    }
    return lost;
  };
  const standing = damageTaken(() => {});
  // read the telegraphs: step out of circles and beams, be airborne for shockwaves
  const evading = damageTaken((p, hazards) => {
    const inside = (x: number) => hazards.some((h) => {
      if (h.shape === "ring") return false;
      if (h.shape !== "line") return Math.hypot(x - h.x, p.pos[2] - h.z) < h.r + 1;
      const dx = h.tx - h.x, dz = h.tz - h.z;
      const k = Math.max(0, Math.min(1, ((x - h.x) * dx + (p.pos[2] - h.z) * dz) / (dx * dx + dz * dz)));
      return Math.hypot(x - h.x - dx * k, p.pos[2] - h.z - dz * k) < h.r + 1;
    });
    const x = [0, 8, -8, 16, -16, 24, -24, 32].map((o) => p.pos[0] + o).find((v) => !inside(v)) ?? p.pos[0] + 40;
    p.pos = [x, hazards.some((h) => h.shape === "ring") ? 6 : 0, p.pos[2]];
  });
  assert.ok(standing > 40, `standing still hurts (${standing})`);
  assert.ok(evading < standing / 4, `${evading} vs ${standing}`);
});

test("abilities are validated: unlock, cooldown, range, down state and teammate revival", () => {
  const t = setup();
  t.start("invasion");
  t.run(5);
  const p = t.profiles.get("a")!;
  assert.equal(t.world.act("a", "tempest"), false, "locked");
  p.skills.push("tempest", "trap", "burst");
  assert.equal(t.world.act("a", "tempest"), true);
  assert.equal(t.world.act("a", "tempest"), false, "cooling down");
  assert.equal(t.world.act("a", "impact"), false, "never fell");
  assert.equal(t.world.act("a", "nuke" as never), false);
  t.players[0].pos = [500, 0, 500];
  t.run(1);
  const foe = t.world.view().enemies.find((x) => x.s !== "down")!;
  assert.equal(t.world.act("a", "light", foe.i), false, "out of range");
  t.goTo(SITES.invasion.x, SITES.invasion.z);
  t.run(0.2);
  t.world.city.hurt("b", 500, 0);
  assert.ok(t.world.view().downed.b > 0);
  assert.equal(t.world.act("b", "burst"), false, "downed players cannot act");
  assert.equal(t.world.act("a", "revive"), true);
  assert.equal(t.world.view().downed.b, undefined);
});

test("counter attacks and combo finishers apply to aliens and bosses; alien farming tapers off", () => {
  const t = setup(["a"]);
  t.start("siege");
  t.run(6);
  const b = t.e.boss!, p = t.players[0];
  t.profiles.get("a")!.skills.push("punch", "dodge", "counter");
  b.h = 0;
  p.pos = [b.x, 0, b.z - 4];
  t.run(0.1);
  p.pos = [b.x, 0, b.z - 4];
  const hit = () => { b.h = 0; const before = b.hp; assert.ok(t.world.act("a", "light", BOSS_ID)); return before - b.hp; };
  const plain = hit();
  t.run(1.5);
  p.pos = [b.x, 0, b.z - 4];
  t.heal();
  t.world.act("a", "dodge");
  t.world.city.hurt("a", 10, 0);
  assert.ok(Math.abs(hit() - plain * 2.5) < 0.01, "counter");

  const profile = newProfile();
  const pay = () => applyAward(profile, { xp: 20, reason: "alienDown", limit: { name: "aliens", full: 60 } }, 0)!.amount;
  for (let i = 0; i < 60; i++) assert.equal(pay(), 20);
  assert.equal(pay(), 5);
});

test("ring courses and hidden finds are judged from observed positions", () => {
  const t = setup(["a"]);
  const p = t.players[0];
  for (const [x, y, z] of [[0, 45, -10], [0, 38, -90], [0, 50, -170], [0, 40, -250]]) { p.pos = [x, y - 1, z]; t.run(1); }
  assert.equal(t.profiles.get("a")!.counters.courses, 1);
});

// ------------------------------------------------------------------ rooms and persistence
const flush = () => new Promise((r) => setTimeout(r, 20));
function join(hub: RoomHub, key: string, name: string, token?: string) {
  const inbox: ServerMsg[] = [];
  const id = hub.connect({ t: "hello", name, suit: "tidewater", key, token }, (m) => inbox.push(m))!;
  const last = <K extends ServerMsg["t"]>(t: K) => inbox.filter((m) => m.t === t).pop() as Extract<ServerMsg, { t: K }> | undefined;
  return { id, inbox, last, send: (m: ClientMsg | Record<string, unknown>) => hub.handle(id, m) };
}
const KEY_A = "a".repeat(48), KEY_B = "b".repeat(48), KEY_C = "c".repeat(48);

test("rooms share one event and boss; late join, disconnect and reconnect keep progress", async () => {
  let now = 1000;
  const store = new MemoryStore();
  const hub = new RoomHub(() => now, store);
  const a = join(hub, KEY_A, "Ann"), b = join(hub, KEY_B, "Bo");
  await flush();
  a.send({ t: "create", public: false });
  const code = a.last("joined")!.code;
  b.send({ t: "join", code });
  const tick = (n: number) => { for (let i = 0; i < n; i++) { now += 100; a.send({ t: "ping", ts: 1 }); b.send({ t: "ping", ts: 1 }); hub.tick(); } };
  a.send({ t: "event", kind: "architect" });
  tick(260);
  const va = a.last("world")!.world, vb = b.last("world")!.world;
  assert.deepEqual(va.boss, vb.boss);
  assert.equal(va.phase, "boss");

  // forged claims are ignored
  b.send({ t: "defeated", boss: "architect" } as Record<string, unknown>);
  b.send({ t: "act", kind: "heavy", target: BOSS_ID, ...({ damage: 1e9 } as object) });
  tick(3);
  assert.equal(a.last("world")!.world.boss!.hp, va.boss!.hp);
  assert.equal(b.last("profile")!.profile.total, 0);

  const c = join(hub, KEY_C, "Cy");
  await flush();
  c.send({ t: "join", code });
  assert.equal(c.last("world")!.world.id, va.id, "late joiner sees the same event");
  assert.equal(c.last("world")!.world.boss!.id, "architect");

  const token = (b.inbox.find((m) => m.t === "welcome") as Extract<ServerMsg, { t: "welcome" }>).token;
  hub.disconnect(b.id);
  tick(2);
  const b2 = join(hub, KEY_B, "Bo", token);
  assert.equal(b2.id, b.id);
  assert.equal(b2.last("joined")!.code, code);
  assert.ok(b2.last("profile"));
});

test("solo rooms are private, pausable and rally is chosen by the server", async () => {
  let now = 1000;
  const hub = new RoomHub(() => now, new MemoryStore());
  const a = join(hub, KEY_A, "Ann"), b = join(hub, KEY_B, "Bo");
  await flush();
  a.send({ t: "solo" });
  const code = a.last("joined")!.code;
  assert.equal(a.last("joined")!.solo, true);
  b.send({ t: "join", code });
  assert.equal(b.last("error")!.code, "no_room");
  b.send({ t: "list" });
  assert.equal(b.last("rooms")!.rooms.length, 0);
  a.send({ t: "event", kind: "siege" });
  now += 100;
  hub.tick();
  a.send({ t: "pause", on: true });
  for (let i = 0; i < 100; i++) { now += 100; hub.tick(); }
  assert.equal(a.last("world")!.world.phase, "warning", "paused worlds do not advance");
  now += 9000;
  a.send({ t: "rally" });
  const to = a.last("correct")!.p;
  assert.ok(Math.abs(to[2] - SITES.siege.z) < 60 && to[1] !== SPAWN[1]);
});

test("unlocks are server-validated and survive a restart", async () => {
  const store = new MemoryStore();
  const seeded = newProfile();
  applyAward(seeded, { xp: 700, reason: "t" }, 0);
  await store.save(await playerIdFor(KEY_A), "Ann", seeded);
  const hub = new RoomHub(Date.now, store);
  const a = join(hub, KEY_A, "Ann");
  await flush();
  a.send({ t: "unlock", skill: "tempest" });
  assert.deepEqual(a.last("profile")!.profile.skills, []);
  a.send({ t: "unlock", skill: "swing" });
  a.send({ t: "stat", stat: "agility" });
  await hub.flushProfiles();
  const again = join(new RoomHub(Date.now, store), KEY_A, "Ann");
  await flush();
  const p: Profile = again.last("profile")!.profile;
  assert.deepEqual([p.skills, p.stats.agility, p.level], [["swing"], 1, seeded.level]);
  assert.ok(![...store.data.keys()].includes(KEY_A), "the raw key is never stored");
});

test("file store persists across instances", async () => {
  const path = `/tmp/skythread-test-${process.pid}.json`;
  await new FileStore(path).save("x", "n", { ...newProfile(), total: 42 });
  assert.equal(((await new FileStore(path).load("x")) as Profile).total, 42);
  await rm(path, { force: true });
});

test("PostgreSQL store migrates, upserts and reloads", { skip: !process.env.DATABASE_URL && "set DATABASE_URL to run" }, async () => {
  const id = `test-${Date.now()}`;
  const store = new PostgresStore(process.env.DATABASE_URL!);
  try {
    assert.equal(await store.load(id), null);
    await store.save(id, "Ann", { ...newProfile(), total: 5 });
    await store.save(id, "Ann", { ...newProfile(), total: 9 });
    assert.equal(((await store.load(id)) as Profile).total, 9);
  } finally {
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    await pool.query("DELETE FROM player_progress WHERE player_id = $1", [id]);
    await pool.end();
    await store.end();
  }
});
