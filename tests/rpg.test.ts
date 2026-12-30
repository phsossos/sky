/** Progression, skill tree, movement abilities and animation clips. */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { CLIPS, type ClipName } from "../src/game/character/actions";
import { HumanAnimator } from "../src/game/character/animator";
import { Arms, MAX_WRIST_BEND } from "../src/game/character/armRig";
import { BONE, createRig } from "../src/game/character/human";
import { allKeys, entry } from "../src/game/i18n";
import { classifyLanding, createBody, step, type Input } from "../src/game/physics/controller";
import { getCity, PARK_ARENAS } from "../src/game/world/cityData";
import { MOVE_STATES } from "../src/shared/protocol";
import { ABILITIES, ABILITY_IDS } from "../src/shared/rpg/abilities";
import { ACHIEVEMENTS, derive, emptyStats, MAX_LEVEL, SKILL, SKILLS, STAT_CAP, STAT_IDS, xpToNext, type SkillId } from "../src/shared/rpg/defs";
import { applyAward, canUnlock, FARM_WINDOW, newProfile, respec, sanitize, skillPointsEarned, unlock, upgradeStat } from "../src/shared/rpg/profile";

test("XP curve rises steadily and early levels are quick", () => {
  assert.equal(xpToNext(1), 100);
  for (let l = 2; l < MAX_LEVEL; l++) assert.ok(xpToNext(l) > xpToNext(l - 1));
  assert.equal(xpToNext(MAX_LEVEL), 0);
});

test("XP crosses thresholds, carries over, grants points and stops at the cap", () => {
  const p = newProfile();
  const gain = applyAward(p, { xp: 99, reason: "t" }, 0)!;
  assert.deepEqual([p.level, p.xp, gain.levels], [1, 99, []]);
  applyAward(p, { xp: 11, reason: "t" }, 0);
  assert.deepEqual([p.level, p.xp, p.total], [2, 10, 110]);
  assert.equal(p.skillPoints, skillPointsEarned(2));
  assert.equal(p.statPoints, 2);
  const big = applyAward(p, { xp: 1e7, reason: "t" }, 0)!;
  assert.equal(p.level, MAX_LEVEL);
  assert.equal(p.xp, 0);
  assert.equal(big.levels.length, MAX_LEVEL - 2);
  assert.ok(big.achievements.includes("lvl30"));
  assert.equal(p.skillPoints, skillPointsEarned(MAX_LEVEL));
  assert.ok(p.skillPoints >= SKILLS.reduce((n, s) => n + s.cost, 0) * 0.75, "most of the tree is reachable");
});

test("reward keys and hidden finds pay once; repeats of easy work pay less", () => {
  const p = newProfile();
  assert.ok(applyAward(p, { xp: 50, reason: "t", key: "a" }, 0));
  assert.equal(applyAward(p, { xp: 50, reason: "t", key: "a" }, 0), null);
  assert.ok(applyAward(p, { xp: 60, reason: "discovery", find: 3 }, 0));
  assert.equal(applyAward(p, { xp: 60, reason: "discovery", find: 3 }, 0), null);
  const amounts = [0, 1, 2, 3, 4, 5].map((i) => applyAward(p, { xp: 100, reason: "crime", farm: "x" }, i * 1000)!.amount);
  assert.deepEqual(amounts, [100, 75, 50, 35, 20, 20]);
  assert.equal(applyAward(p, { xp: 100, reason: "crime", farm: "x" }, FARM_WINDOW * 2)!.amount, 100);
});

test("skill tree: prerequisites, levels, points, valid unlocks and reset", () => {
  const p = newProfile();
  assert.equal(canUnlock(p, "nonsense"), "unknown");
  assert.equal(canUnlock(p, "airdash"), "prereq");
  assert.equal(unlock(p, "swing"), null);
  assert.equal(unlock(p, "swing"), "owned");
  assert.equal(canUnlock(p, "airdash"), "level");
  p.level = 2;
  assert.equal(canUnlock(p, "airdash"), "points");
  p.skillPoints = 3;
  assert.equal(unlock(p, "airdash"), null);
  assert.equal(p.skillPoints, 2);
  respec(p, "skills");
  assert.deepEqual([p.skills, p.skillPoints], [[], 4]);
  for (const s of SKILLS) for (const need of s.needs) {
    assert.ok(SKILLS.findIndex((x) => x.id === need) < SKILLS.findIndex((x) => x.id === s.id), "definition order is topological");
    assert.ok(SKILL[need as SkillId].level <= s.level);
  }
});

test("every skill changes gameplay or unlocks an ability", () => {
  const base = { level: 1, stats: emptyStats() };
  const flat = (skills: SkillId[]) => JSON.stringify({ ...derive({ ...base, skills }), has: undefined });
  const activated = new Set(Object.values(ABILITIES).map((a) => a.skill));
  for (const s of SKILLS) assert.ok(activated.has(s.id) || flat([s.id]) !== flat([]), `${s.id} has no effect`);
});

test("stats are capped, cost points and each changes a gameplay value", () => {
  const p = newProfile();
  p.statPoints = 100;
  for (let i = 0; i < STAT_CAP; i++) assert.ok(upgradeStat(p, "strength"));
  assert.equal(upgradeStat(p, "strength"), false);
  assert.equal(upgradeStat(p, "luck"), false);
  for (const id of STAT_IDS) {
    const stats = { ...emptyStats(), [id]: 5 };
    assert.notEqual(JSON.stringify(derive({ level: 1, skills: [], stats })), JSON.stringify(derive({ level: 1, skills: [], stats: emptyStats() })), id);
  }
});

test("stored profiles are re-validated: forged points and unlocks are discarded", () => {
  const forged = { level: 2, xp: 5, skillPoints: 999, statPoints: 999, skills: ["swing", "tempest", "aegis"], stats: { strength: 999 } };
  const p = sanitize(forged);
  assert.deepEqual(p.skills, ["swing"]);
  assert.equal(p.skillPoints, skillPointsEarned(2) - 1);
  assert.equal(p.stats.strength, 2);
  assert.equal(p.statPoints, 0);
  const good = newProfile();
  applyAward(good, { xp: 900, reason: "t", key: "k" }, 1);
  unlock(good, "swing");
  assert.deepEqual(sanitize(JSON.parse(JSON.stringify(good))), good);
});

// ------------------------------------------------------------------ movement
const city = getCity();
const idle: Input = { moveX: 0, moveY: 0, yaw: 0, pitch: 0, sprint: false, jump: false, swingL: false, swingR: false, zip: false, wall: false };
const mods = (...skills: SkillId[]) => derive({ level: 20, stats: emptyStats(), skills });

test("air dash needs the skill; the second charge needs Double Air Dash", () => {
  const dashes = (m: ReturnType<typeof mods>) => {
    const b = createBody([0, 200, 40]);
    let n = 0;
    for (let i = 0; i < 4; i++) {
      step(city, b, { ...idle, dash: true, mods: m }, 1 / 120);
      n += b.events.splice(0).filter((e) => e.type === "dash").length;
      for (let k = 0; k < 60; k++) step(city, b, { ...idle, mods: m }, 1 / 120);
    }
    return n;
  };
  assert.equal(dashes(mods()), 0);
  assert.equal(dashes(mods("airdash")), 1);
  assert.equal(dashes(mods("airdash", "doubledash")), 2);
});

test("wall launch, aerial recovery and Skyrush behave only when unlocked, and cost stamina", () => {
  const wall = createBody([0, 80, 40]);
  wall.mode = "wall";
  wall.normal = [1, 0, 0];
  step(city, wall, { ...idle, dash: true, mods: mods("walllaunch") }, 1 / 120);
  assert.ok(wall.events.some((e) => e.type === "walllaunch"));
  assert.ok(wall.vel[0] > 10 && wall.stamina < 100);

  const falling = createBody([0, 300, 40]);
  falling.vel = [0, -30, 0];
  step(city, falling, { ...idle, jump: true, mods: mods("recovery") }, 1 / 120);
  assert.ok(falling.vel[1] > -8);

  const rush = createBody([0, 300, 40]);
  step(city, rush, { ...idle, skyrush: true, mods: mods("skyrush") }, 1 / 120);
  for (let i = 0; i < 240; i++) step(city, rush, { ...idle, mods: mods("skyrush") }, 1 / 120);
  assert.ok(rush.vel[2] < -30, "accelerates along the view");
  assert.ok(rush.pos[1] > 270, "gravity mostly cancelled");

  const none = createBody([0, 300, 40]);
  none.vel = [0, -30, 0];
  step(city, none, { ...idle, jump: true, skyrush: true, mods: mods() }, 1 / 120);
  assert.equal(none.events.length, 0);
});

test("landing events carry fall height and pick the right animation", () => {
  const b = createBody([0, 30, 200]);
  for (let i = 0; i < 600; i++) step(city, b, idle, 1 / 120);
  const land = b.events.find((e) => e.type === "land");
  assert.ok(land && land.type === "land" && Math.abs(land.fall - 30) < 1);
  const base = { speed: 8, fall: 2, horizontal: 0, from: "air" as const, moving: false, brace: false, hero: false, precision: false };
  assert.equal(classifyLanding(base), "normal");
  assert.equal(classifyLanding({ ...base, horizontal: 14, moving: true }), "run");
  assert.equal(classifyLanding({ ...base, fall: 25, speed: 35 }), "heavy");
  assert.equal(classifyLanding({ ...base, fall: 25, speed: 35, hero: true }), "hero");
  assert.equal(classifyLanding({ ...base, fall: 6, hero: true, brace: true }), "hero");
  assert.equal(classifyLanding({ ...base, horizontal: 16, from: "swing" }), "swing");
  assert.equal(classifyLanding({ ...base, from: "wall" }), "wall");
  assert.equal(classifyLanding({ ...base, fall: 6, precision: true }), "precision");
});

// ------------------------------------------------------------------ animation
test("every ability and landing has a clip shared with multiplayer", () => {
  for (const name of Object.keys(CLIPS)) assert.ok((MOVE_STATES as readonly string[]).includes(name), `${name} is not replicated`);
  for (const id of ABILITY_IDS) assert.ok(id in CLIPS, `${id} has no animation`);
  for (const name of ["land", "land_run", "land_heavy", "land_hero", "land_swing", "land_wall", "land_precision", "jab", "cross", "hook", "uppercut", "finisher", "counter", "heavy"]) assert.ok(name in CLIPS);
  for (const [name, c] of Object.entries(CLIPS)) for (const track of [c.arms, c.body, c.cam]) {
    assert.equal(track[0].at, 0, name);
    assert.equal(track[track.length - 1].at, 1, name);
    for (let i = 1; i < track.length; i++) assert.ok(track[i].at > track[i - 1].at, `${name} keys out of order`);
  }
});

test("first-person clips keep wrists attached and within anatomical bend", () => {
  const arms = new Arms("tidewater");
  const look = new THREE.Vector2();
  for (const name of Object.keys(CLIPS) as ClipName[]) for (let f = 0; f <= 20; f++) {
    arms.update(0.05, { state: "idle", time: 0, speed: 0, bob: 0, swingHand: 1, anchorDir: null, castL: 0, castR: 0, punch: 0, punchHand: 1, trick: 0, interact: 0, landing: 0, released: 0, wall: null, lookVel: look, clip: { name, u: f / 20 } }, 16 / 9);
    arms.group.updateMatrixWorld(true);
    for (const arm of [arms.left, arms.right]) {
      const hand = arm.bones[BONE[arm.side === -1 ? "hand_l" : "hand_r"]].getWorldPosition(new THREE.Vector3());
      assert.ok(hand.distanceTo(arm.solved.wrist) < 1e-3, `${name}@${f}: hand detached`);
      assert.ok(arm.solved.bend <= MAX_WRIST_BEND + 1e-6, `${name}@${f}: wrist over-bent`);
    }
  }
});

test("third-person clips yield finite, unit bone rotations", () => {
  const bones = createRig(0);
  const anim = new HumanAnimator(bones, 0);
  for (const name of Object.keys(CLIPS) as ClipName[]) for (let f = 0; f <= 12; f++) {
    anim.update(0.05, name, f, { progress: f / 12 });
    for (const b of bones) assert.ok(b.quaternion.toArray().every(Number.isFinite) && Math.abs(b.quaternion.length() - 1) < 1e-3, `${name} ${b.name}`);
  }
});

test("English and Vietnamese strings are complete", () => {
  for (const k of allKeys) assert.ok(entry(k)[0].trim() && entry(k)[1].trim(), k);
  const need = [
    ...SKILLS.flatMap((s) => [`sk_${s.id}`, `sd_${s.id}`]), ...STAT_IDS.flatMap((s) => [`st_${s}`, `stx_${s}`]),
    ...ACHIEVEMENTS.map((a) => `ac_${a.id}`), ...ABILITY_IDS.map((a) => `ab_${a}`),
  ];
  for (const k of need) assert.ok((allKeys as string[]).includes(k), `missing ${k}`);
});

test("park arenas are clear of trees and the pond", () => {
  for (const [name, a] of Object.entries(PARK_ARENAS)) {
    assert.ok(city.trees.every(([x, , z]) => Math.hypot(x - a.x, z - a.z) > 34), name);
    assert.ok(Math.hypot((a.x - 20) / 62, (a.z + 450) / 38) > 1.6, `${name} is in the pond`);
  }
});
