import assert from "node:assert/strict";
import { test } from "node:test";
import { collideCar, carPosition, TrafficSim, VEHICLES } from "../src/game/world/traffic";
import { CityDirector, CRIME_TYPES, isThreat, type CityFx, type PlayerRef } from "../src/shared/incidents";
import { blocked, neighbors, nearestNode, nodeX, nodeZ } from "../src/shared/nav";
import { getCity } from "../src/game/world/cityData";

const city = getCity();
const run = (d: CityDirector, players: PlayerRef[], seconds: number, each?: () => void) => {
  const fx: CityFx[] = [];
  for (let i = 0; i < seconds * 10; i++) {
    each?.();
    d.step(0.1, players);
    fx.push(...d.drain());
  }
  return fx;
};
const player = (x: number, z: number): PlayerRef => ({ id: "p", pos: [x, 0, z] });

test("pavement waypoints never sit inside buildings and connect to each other", () => {
  let n = nearestNode(0, 0);
  for (let i = 0; i < 300; i++) {
    assert.ok(!blocked(city, nodeX(n), nodeZ(n)));
    const next = neighbors(n);
    assert.ok(next.length >= 2);
    n = next[i % next.length];
  }
});

test("incidents spawn away from the player, with variety and participants", () => {
  const d = new CityDirector(3, 0.1);
  const me = player(8, 140);
  const fx = run(d, [me], 1);
  const report = fx.find((f) => f.kind === "report");
  assert.ok(report && report.kind === "report");
  assert.ok(Math.hypot(report.x - 8, report.z - 140) > 25);
  for (const type of CRIME_TYPES) {
    const each = new CityDirector(5, 1e9);
    each.create(type, 8.3, 128);
    assert.ok(each.view().ents.some((e) => e.k === "criminal"), type);
  }
});

test("theft: the thief steals, escapes along pavements and the event fails", () => {
  const d = new CityDirector(2, 1e9);
  d.create("snatch", 8.3, 128);
  // nobody near, police disabled, so the runner gets away
  (d as unknown as { dispatch: () => void }).dispatch = () => {};
  const seen = new Set<string>();
  const fx = run(d, [player(600, 600)], 60, () => {
    for (const e of d.view().ents) if (e.k === "criminal") { seen.add(e.s); assert.ok(!blocked(city, e.x, e.z, 0.2), "never inside a facade"); }
  });
  assert.ok(seen.has("flee"));
  assert.ok(fx.some((f) => f.kind === "failed"));
});

test("police respond from a distance, chase, arrest and leave", () => {
  const d = new CityDirector(4, 1e9);
  d.create("disturbance", 8.3, 128);
  let firstCar = 0;
  const states = new Set<string>();
  const fx = run(d, [{ id: "p", pos: [8.3, 60, 180] }], 110, () => {
    for (const e of d.view().ents) {
      states.add(`${e.k}:${e.s}`);
      if (e.k === "copcar" && !firstCar) firstCar = Math.hypot(e.x - 8.3, e.z - 180);
    }
  });
  assert.ok(firstCar > 60, `police spawned ${firstCar} m away`);
  for (const s of ["copcar:drive", "copcar:parked", "police:arrest", "criminal:captured"]) assert.ok(states.has(s), `${s} in ${[...states]}`);
  assert.ok(fx.some((f) => f.kind === "secured"));
  assert.equal(d.view().events.length, 0, "scene cleared");
  assert.ok(!fx.some((f) => f.kind === "reward"), "no reward without taking part");
});

test("combat: range, cooldown, stagger, combo, restraint, reward paid exactly once", () => {
  const d = new CityDirector(8, 1e9);
  d.create("pickpocket", 8.3, 128);
  d.step(0.1, []);
  const thief = () => d.view().ents.find((e) => e.k === "criminal")!;
  const at = () => player(thief().x + 1.5, thief().z);
  assert.equal(d.act(player(200, 200), "light", thief().i), false, "out of range");
  assert.equal(d.act(at(), "light", thief().i), true);
  assert.equal(thief().s, "stagger");
  assert.ok(thief().hp < 1);
  assert.equal(d.act(at(), "light", thief().i), false, "cooldown");
  run(d, [], 0.4);
  assert.equal(d.act(at(), "web", thief().i), true);
  assert.equal(thief().s, "webbed", "web on a staggered suspect restrains");
  assert.equal(d.act(at(), "heavy", thief().i), false, "restrained suspects cannot be hit again");
  const fx = [...d.drain(), ...run(d, [at()], 90)];
  assert.equal(fx.filter((f) => f.kind === "secured").length, 1);
  assert.equal(fx.filter((f) => f.kind === "reward").length, 1);
});

test("enemy attacks can be dodged, otherwise cost composure", () => {
  for (const dodge of [false, true]) {
    const d = new CityDirector(11, 1e9);
    d.create("disturbance", 8.3, 128);
    let p = player(8.3, 130);
    const fx: CityFx[] = [];
    for (let i = 0; i < 120; i++) {
      if (dodge && d.view().ents.some((e) => e.s === "windup" && e.k === "criminal")) d.act(p, "dodge");
      d.step(0.1, [p]);
      fx.push(...d.drain());
    }
    assert.ok(fx.some((f) => f.kind === (dodge ? "dodged" : "hurt")), dodge ? "dodged" : "hurt");
    if (!dodge) assert.ok(d.view().ents.some(isThreat));
  }
});

test("traffic: real dimensions, spacing kept, stops for people, collisions never launch", () => {
  for (const v of Object.values(VEHICLES)) assert.ok(v.height >= 1.5 && v.length >= 4.8 && v.width < 3.2);
  const sim = new TrafficSim();
  assert.ok(sim.cars.length > 1500);
  const car = sim.cars.find((c) => c.axis === 0 && c.dir === 1 && c.line === 11 && c.lane === 0)!;
  const p = carPosition(car);
  const obstacle = { x: p.x + 25, z: p.z, r: 0.5 };
  for (let i = 0; i < 600; i++) sim.step(1 / 30, i / 30, [obstacle]);
  for (const c of sim.cars.filter((c) => c.axis === 0 && c.dir === 1 && c.line === 11 && c.lane === 0)) {
    const q = carPosition(c);
    const front = q.x + VEHICLES[c.type].length / 2;
    assert.ok(q.x > obstacle.x || front <= obstacle.x + 0.2 || q.x < obstacle.x - 500, "nobody drives through the person");
  }
  const lane = sim.cars.filter((c) => c.axis === 1 && c.dir === 1 && c.line === 5 && c.lane === 1).sort((a, b) => a.t - b.t);
  for (let i = 1; i < lane.length; i++) assert.ok(lane[i].t - lane[i - 1].t > (VEHICLES[lane[i].type].length + VEHICLES[lane[i - 1].type].length) / 2 - 0.5, "no overlap");
  const c = sim.cars[0];
  const at = carPosition(c);
  const body = { pos: [at.x, 0, at.z + 0.6] as [number, number, number], vel: [0, 0, 0] as [number, number, number], mode: "ground" };
  assert.ok(collideCar(body, c));
  assert.ok(Math.hypot(...body.vel) <= c.speed + 0.01, "no launch");
});

test("car theft: the getaway drives off, restraint lines stop it, otherwise it escapes", () => {
  for (const stop of [true, false]) {
    const d = new CityDirector(6, 1e9);
    (d as unknown as { dispatch: () => void }).dispatch = () => {};
    d.create("cartheft", 8.3, 128);
    d.step(0.1, []);
    const car = () => d.view().ents.find((e) => e.k === "getaway")!;
    const fx = run(d, [player(600, 600)], 18);
    assert.equal(car().s, "drive");
    if (stop) {
      for (let i = 0; i < 2; i++) {
        assert.ok(d.act(player(car().x + 4, car().z), "web", car().i), "web hits the moving car");
        run(d, [], 1);
      }
      assert.equal(car().s, "parked");
      assert.ok(d.view().ents.some((e) => e.k === "criminal" && e.s !== "drive"), "driver forced out");
    } else {
      fx.push(...run(d, [player(600, 600)], 30));
      assert.ok(fx.some((f) => f.kind === "failed"));
    }
  }
});

test("traffic pulls aside for a siren", () => {
  const sim = new TrafficSim();
  const car = sim.cars.find((c) => c.axis === 0 && c.dir === 1 && c.line === 11 && c.lane === 1)!;
  const start = carPosition(car);
  for (let i = 0; i < 60; i++) {
    const p = carPosition(car);
    sim.step(1 / 30, 1, [{ x: p.x - 8, z: start.z - 1.6, r: 2.4, siren: true }]);
  }
  assert.ok(carPosition(car).z - start.z > 0.8, "outer lane moves to the kerb");
});
