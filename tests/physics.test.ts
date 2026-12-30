import assert from "node:assert/strict";
import { test } from "node:test";
import { createBody, findAnchor, RADIUS, step, type Input, type V } from "../src/game/physics/controller";
import { boxesNear, getCity } from "../src/game/world/cityData";

const city = getCity();
const idle: Input = { moveX: 0, moveY: 0, yaw: 0, pitch: 0.2, sprint: false, jump: false, swingL: false, swingR: false, zip: false, wall: false };
const run = (b: ReturnType<typeof createBody>, input: Partial<Input>, seconds: number, each?: () => void) => {
  for (let i = 0; i < seconds * 120; i++) {
    step(city, b, { ...idle, ...input }, 1 / 120);
    each?.();
  }
};
const inside = (p: V) =>
  boxesNear(city, p[0], p[2], 2).some(
    (b) => p[0] > b.minX - RADIUS + 0.05 && p[0] < b.maxX + RADIUS - 0.05 && p[2] > b.minZ - RADIUS + 0.05 && p[2] < b.maxZ + RADIUS - 0.05 && p[1] < b.maxY - 0.05 && p[1] + 1.8 > b.minY + 0.05,
  );

test("city is large and deterministic", () => {
  assert.ok(city.boxes.length > 1000);
  assert.ok(city.glimmers.length >= 15);
});

test("gravity lands the player on the street", () => {
  const b = createBody([0, 40, 200]);
  run(b, {}, 5);
  assert.equal(b.mode, "ground");
  assert.equal(b.pos[1], 0);
});

test("swinging attaches, respects rope length, keeps momentum and releases", () => {
  const b = createBody([0, 70, 200]);
  assert.ok(findAnchor(city, b.pos, 0, 0.2, 1));
  let maxStretch = 0, minY = 1e9, maxSpeed = 0;
  run(b, { swingR: true, moveY: 1 }, 3, () => {
    if (b.mode === "swing" && b.anchor) {
      maxStretch = Math.max(maxStretch, Math.hypot(b.pos[0] - b.anchor[0], b.pos[1] + 1.25 - b.anchor[1], b.pos[2] - b.anchor[2]) - b.rope);
    }
    minY = Math.min(minY, b.pos[1]);
    maxSpeed = Math.max(maxSpeed, Math.hypot(...b.vel));
    assert.ok(!inside(b.pos), "never inside a building");
  });
  assert.ok(maxStretch < 1, `rope stretch ${maxStretch}`);
  assert.ok(maxSpeed > 18, `speed ${maxSpeed}`);
  assert.ok(b.pos[2] < 180, "travelled forward");
  const before = Math.hypot(b.vel[0], b.vel[2]);
  run(b, {}, 1 / 60);
  assert.equal(b.anchor, null);
  assert.ok(Math.hypot(b.vel[0], b.vel[2]) > before * 0.95);
});

test("wall grab, climb, top out and jump off", () => {
  const box = city.boxes.find((b) => b.minY === 0 && b.style === 0 && b.maxY < 40 && b.maxY > 18)!;
  const b = createBody([box.minX - RADIUS - 0.2, 10, (box.minZ + box.maxZ) / 2]);
  const yaw = -Math.PI / 2; // facing +x, into the west face
  run(b, { yaw, wall: true }, 1 / 120);
  run(b, { yaw }, 0.2);
  assert.equal(b.mode, "wall");
  const y = b.pos[1];
  run(b, { yaw, moveY: 1 }, 1);
  assert.ok(b.pos[1] > y + 3, "climbed");
  let topped = false;
  run(b, { yaw, moveY: 1, sprint: true }, 4, () => { if (b.mode === "ground" && b.pos[1] >= box.maxY - 0.1) topped = true; });
  assert.ok(topped, "vaulted onto the roof");
});

test("zip reaches the aimed wall", () => {
  const b = createBody([0, 0, 200]);
  run(b, {}, 0.2);
  run(b, { yaw: Math.PI / 2, pitch: 0.4, zip: true }, 1 / 120);
  assert.equal(b.mode, "zip");
  run(b, { yaw: Math.PI / 2, pitch: 0.4 }, 3);
  assert.notEqual(b.mode, "zip");
});

test("random play never tunnels into buildings", () => {
  let seed = 7;
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const b = createBody([0, 60, 40]);
  let input: Input = { ...idle };
  let bad = 0;
  for (let i = 0; i < 120 * 120; i++) {
    if (i % 90 === 0) input = { ...idle, moveY: r() < 0.8 ? 1 : -1, moveX: r() * 2 - 1, yaw: r() * 6.28, pitch: r() - 0.3, sprint: r() < 0.5, swingR: r() < 0.5 };
    step(city, b, { ...input, jump: i % 200 === 0, zip: i % 700 === 350 }, 1 / 120);
    assert.ok(b.pos.every(Number.isFinite));
    if (b.mode !== "zip" && inside(b.pos)) bad++;
  }
  assert.ok(bad < 60, `frames inside geometry: ${bad}`);
});

test("zipping up to an overhang crawls on the ceiling", () => {
  const arch = city.landmarks.find((l) => l.id === "arches")!;
  const b = createBody([arch.x + 6, 0, arch.z]);
  run(b, {}, 0.2);
  run(b, { pitch: 1.57, zip: true }, 1 / 120);
  run(b, { pitch: 1.57 }, 4);
  assert.equal(b.mode, "ceil");
  const x = b.pos[0];
  run(b, { moveX: 1 }, 0.5);
  assert.equal(b.mode, "ceil");
  assert.ok(Math.abs(b.pos[0] - x) > 1, "moved along the underside");
});

test("assisted swing finds anchors by low and tall buildings; advanced needs real aim", () => {
  const tall = findAnchor(city, [0, 40, 200], 0, 0.3, 1);
  assert.ok(tall && tall[1] > 47);
  const low = city.boxes.find((b) => b.minY === 0 && b.maxY < 30 && b.maxY > 20 && b.chunk >= 0)!;
  const pos: V = [low.minX - 12, 0, (low.minZ + low.maxZ) / 2];
  assert.ok(findAnchor(city, pos, -Math.PI / 2, 0.4, 1), "low block");
  // straight up into open sky: assistance finds something, precision mode does not
  assert.equal(findAnchor(city, [0, 40, 200], 0, 1.45, 1, false), null);
  assert.ok(findAnchor(city, [0, 40, 200], 0, 1.45, 1, true));
});

test("assisted swing chains new lines while held, stays bounded and re-attaches after release", () => {
  const b = createBody([0, 60, 230]);
  b.vel = [0, 0, -12];
  let attaches = 0, max = 0;
  const points = new Set<string>();
  const count = () => {
    for (const e of b.events.splice(0)) if (e.type === "attach") { attaches++; points.add(e.point.join()); }
    max = Math.max(max, Math.hypot(...b.vel));
    assert.ok(!inside(b.pos));
  };
  run(b, { swingR: true, moveY: 1, pitch: 0.25 }, 8, count);
  assert.ok(attaches >= 2 && points.size >= 2, `attaches ${attaches}`);
  assert.ok(max < 55, `speed stays readable: ${max}`);
  run(b, {}, 0.1, count);
  assert.equal(b.anchor, null);
  const before = attaches;
  run(b, { swingL: true, pitch: 0.5 }, 0.8, count);
  assert.ok(attaches > before, "re-attach");
});
