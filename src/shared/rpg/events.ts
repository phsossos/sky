/**
 * Authoritative major events: invasions and boss encounters. One instance per room (or one local
 * instance offline). Clients only send intents; all positions, health and phases live here.
 */
import { blocked, line } from "../nav";
import { getCity, PARK_ARENAS, rng, type City } from "../../game/world/cityData";
import { BOSSES, type Attack } from "./bosses";
import {
  BOSS_ID, ENEMY_BASE, LIMB_BASE, RELAY_BASE,
  type AlienKind, type BossId, type BossState, type Deployable, type EnemyState, type EventKind, type EventPhase, type Hazard, type Relay, type WorldView,
} from "./types";

export interface Fighter {
  id: string;
  pos: [number, number, number];
  yaw: number;
}

export interface EventHost {
  /** apply incoming damage; returns false when dodged or already down */
  hurt(to: string, amount: number, from: [number, number]): void;
  isDown(id: string): boolean;
  award(to: string, xp: number, reason: string, key?: string, counters?: Record<string, number>, farm?: string): void;
  notice(key: string): void;
  hit(target: number, by: string, strength: "light" | "heavy" | "counter" | "web" | "aerial", amount: number): void;
}

export const ALIENS: Record<AlienKind, { hp: number; speed: number; range: number; damage: number; windup: number; recover: number; xp: number; fly: number; ranged: boolean }> = {
  scout: { hp: 30, speed: 7.5, range: 2.2, damage: 6, windup: 0.55, recover: 1.2, xp: 12, fly: 0, ranged: false },
  infantry: { hp: 65, speed: 4, range: 16, damage: 8, windup: 0.95, recover: 2.2, xp: 20, fly: 0, ranged: true },
  heavy: { hp: 210, speed: 2.5, range: 4.5, damage: 22, windup: 1.45, recover: 2.4, xp: 55, fly: 0, ranged: false },
  drone: { hp: 36, speed: 8, range: 24, damage: 6, windup: 1, recover: 2.4, xp: 14, fly: 6, ranged: true },
  commander: { hp: 280, speed: 3.2, range: 20, damage: 15, windup: 1.1, recover: 2, xp: 90, fly: 0, ranged: true },
};

const WAVES: AlienKind[][] = [
  ["scout", "scout", "scout", "drone", "drone", "scout"],
  ["infantry", "infantry", "infantry", "heavy", "drone", "infantry", "scout", "scout"],
  ["commander", "infantry", "infantry", "heavy", "drone", "drone", "infantry", "scout"],
];
export const MAX_ALIVE = 14;

export const SITES: Record<EventKind, { x: number; z: number }> = {
  ...PARK_ARENAS,
  reaver: { x: line(11), z: line(12) },
};

const WARNING = 7;
const APPROACH = 11;
const TIME_LIMIT = 540;
export const FIRST_EVENT = 240;
const BETWEEN = 260;
const REQUEST_GAP = 15;

interface Enemy {
  i: number; k: AlienKind; x: number; y: number; z: number; h: number; s: EnemyState;
  hp: number; max: number; t: number; cool: number; webs: number; by: Set<string>; aim: [number, number]; called: number;
}
interface Boss {
  id: BossId; x: number; y: number; z: number; h: number; hp: number; max: number; stage: number;
  state: BossState; t: number; dur: number; attack: string; move: number; shield: boolean; grounded: boolean;
  limbs: number[]; web: number; goal: [number, number, number]; adds: Set<number>; evade: number; charge: [number, number] | null;
}
interface Pending extends Hazard { damage: number; air: number }

const dist = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz);
const round = (v: number) => Math.round(v * 100) / 100;

export class EventDirector {
  kind: EventKind | null = null;
  phase: EventPhase = "idle";
  id = 0;
  t = 0;
  age = 0;
  wave = 0;
  private site = { x: 0, z: 0 };
  private next: number;
  private sinceEnd = REQUEST_GAP;
  private rotation = 0;
  private enemies: Enemy[] = [];
  private queue: AlienKind[] = [];
  private spawnAt = 0;
  boss: Boss | null = null;
  private hazards: Pending[] = [];
  private relays: (Relay & { cool: number })[] = [];
  deploys: Deployable[] = [];
  private score = new Map<string, { points: number; at: number }>();
  private alone = 0;
  private allies: { x: number; z: number; h: number; shot: number; cool: number }[] = [];
  private nextId = 1;
  private players: Fighter[] = [];
  private city: City = getCity();
  private r: () => number;

  constructor(private host: EventHost, seed = 1, private nonce = "local", first = FIRST_EVENT) {
    this.r = rng(seed + 77);
    this.next = first;
  }

  // ------------------------------------------------------------------ lifecycle
  /** A player asks for an event. Only one major event may exist per room. */
  request(kind: EventKind): boolean {
    if (this.phase !== "idle" || this.sinceEnd < REQUEST_GAP) return false;
    this.begin(kind);
    return true;
  }

  private begin(kind: EventKind) {
    this.kind = kind;
    this.id += 1;
    this.phase = "warning";
    this.t = this.age = this.wave = this.alone = 0;
    this.site = SITES[kind];
    this.enemies = [];
    this.queue = [];
    this.hazards = [];
    this.boss = null;
    this.score.clear();
    this.allies = [];
    this.relays = [0, 1, 2].map((k) => {
      const a = (k / 3) * Math.PI * 2 + 0.5;
      return { i: RELAY_BASE + k, x: this.site.x + Math.cos(a) * 17, z: this.site.z + Math.sin(a) * 17, ready: true, cool: 0 };
    });
    this.host.notice(`warn_${kind}`);
  }

  private setPhase(p: EventPhase) {
    this.phase = p;
    this.t = 0;
  }

  step(dt: number, players: Fighter[]) {
    this.players = players;
    this.sinceEnd += this.phase === "idle" ? dt : 0;
    for (const d of this.deploys) d.left -= dt;
    this.deploys = this.deploys.filter((d) => d.left > 0 && d.uses > 0);
    if (this.phase === "idle") {
      if (players.length && (this.next -= dt) <= 0) {
        this.begin((["invasion", "architect", "reaver", "siege"] as const)[this.rotation++ % 4]);
      }
      return;
    }
    this.t += dt;
    for (const e of this.relays) if (!e.ready && (e.cool -= dt) <= 0) e.ready = true;

    if (this.phase === "warning") {
      if (this.t >= WARNING) this.setPhase("approaching");
      return;
    }
    if (this.phase === "approaching") {
      if (this.t < APPROACH) return;
      if (this.kind === "invasion") {
        this.setPhase("active");
        this.startWave(1);
        // emergency response: two police squads take the southern perimeter, toward the city
        this.allies = [-18, -13, -8, 8, 13, 18].map((x, i) => ({ x: this.site.x + x, z: this.site.z + 34 + (i % 3) * 2, h: Math.PI, shot: 0, cool: 1 + i * 0.4 }));
        this.host.notice("invasionLanded");
      } else this.startBoss(this.kind as BossId);
      return;
    }
    if (this.phase === "victory" || this.phase === "defeat") {
      if (this.t > 10) {
        this.phase = "idle";
        this.kind = null;
        this.boss = null;
        this.enemies = [];
        this.sinceEnd = 0;
        this.next = BETWEEN;
      }
      return;
    }

    this.age += dt;
    const near = players.some((p) => dist(p.pos[0], p.pos[2], this.site.x, this.site.z) < 170);
    this.alone = near ? 0 : this.alone + dt;
    if (this.age > TIME_LIMIT || this.alone > 90) return this.finish(false);

    this.stepSpawns(dt);
    this.stepEnemies(dt);
    this.stepAllies(dt);
    this.stepDeploys();
    this.stepHazards(dt);
    if (this.boss) this.stepBoss(dt);
    else if (this.phase === "active" && !this.queue.length && this.enemies.every((e) => e.s === "down")) {
      if (this.wave < WAVES.length) this.startWave(this.wave + 1);
      else this.startBoss("overlord");
    }
  }

  private startWave(n: number) {
    this.wave = n;
    // more defenders, more attackers: repeat part of the wave per extra player
    const extra = Math.min(2, Math.max(0, this.players.length - 1));
    const base = WAVES[n - 1];
    this.queue = [...base, ...base.filter((k) => k !== "commander").slice(0, extra * 3)];
    this.spawnAt = 0.5;
    this.host.notice("wave");
  }

  private startBoss(id: BossId) {
    const def = BOSSES[id];
    const crowd = Math.max(1, this.players.filter((p) => dist(p.pos[0], p.pos[2], this.site.x, this.site.z) < 200).length);
    const max = Math.round(def.hp * (1 + 0.6 * (crowd - 1)));
    this.boss = {
      id, x: this.site.x, y: id === "reaver" ? 40 : 0, z: this.site.z, h: 0, hp: max, max, stage: 1, state: "intro", t: 0, dur: 4.5,
      attack: "", move: 0, shield: false, grounded: id !== "reaver", limbs: id === "architect" ? [0, 0, 0, 0] : [], web: 0,
      goal: [this.site.x, id === "reaver" ? 26 : 0, this.site.z + 14], adds: new Set(), evade: 0, charge: null,
    };
    this.setPhase("boss");
    this.host.notice(`boss_${id}_intro`);
  }

  private finish(won: boolean) {
    const boss = this.boss;
    this.hazards = [];
    this.queue = [];
    for (const e of this.enemies) if (e.s !== "down") { e.s = "down"; e.t = 0; }
    if (won && boss) {
      const def = BOSSES[boss.id];
      // only people who actually took part, recently enough, are paid
      const eligible = [...this.score].filter(([, v]) => v.points >= 40 && this.age - v.at < 150).map(([id]) => id);
      const coop = eligible.length > 1 ? 1.2 : 1;
      for (const id of eligible) {
        const key = `${this.nonce}:e${this.id}`;
        this.host.award(id, def.xp * coop, `boss_${boss.id}`, `${key}:boss`, { bosses: 1, [`boss_${boss.id}`]: 1 }, `boss_${boss.id}`);
        if (this.kind === "invasion") this.host.award(id, 700 * coop, "invasionWon", `${key}:invasion`, { invasions: 1 }, "invasion");
      }
    } else if (boss) boss.state = "attack";
    this.setPhase(won ? "victory" : "defeat");
    this.host.notice(won ? "eventWon" : "eventLost");
  }

  // ------------------------------------------------------------------ aliens
  private spawnEnemy(k: AlienKind, x?: number, z?: number) {
    const a = this.r() * Math.PI * 2, d = 14 + this.r() * 22;
    const def = ALIENS[k];
    const e: Enemy = {
      i: ENEMY_BASE + this.nextId++, k, x: x ?? this.site.x + Math.cos(a) * d, z: z ?? this.site.z + Math.sin(a) * d, y: def.fly, h: 0,
      s: "arrive", hp: def.hp, max: def.hp, t: 1.4, cool: 1 + this.r() * 2, webs: 0, by: new Set(), aim: [0, 0], called: 8,
    };
    this.enemies.push(e);
    return e;
  }

  private stepSpawns(dt: number) {
    const alive = this.enemies.filter((e) => e.s !== "down").length;
    if (this.queue.length && alive < MAX_ALIVE && (this.spawnAt -= dt) <= 0) {
      this.spawnAt = 0.9;
      this.spawnEnemy(this.queue.shift()!);
    }
  }

  private target(x: number, z: number, range = 200): Fighter | null {
    let best: Fighter | null = null, bd = range;
    for (const p of this.players) {
      if (this.host.isDown(p.id)) continue;
      const d = dist(x, z, p.pos[0], p.pos[2]);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  private walk(e: { x: number; z: number }, dx: number, dz: number, fly: boolean) {
    if (fly) { e.x += dx; e.z += dz; return; }
    if (!blocked(this.city, e.x + dx, e.z, 0.6)) e.x += dx;
    if (!blocked(this.city, e.x, e.z + dz, 0.6)) e.z += dz;
  }

  private stepEnemies(dt: number) {
    const commanders = this.enemies.filter((e) => e.k === "commander" && e.s !== "down" && e.s !== "webbed");
    for (const e of this.enemies) {
      const def = ALIENS[e.k];
      e.cool -= dt;
      if (e.s === "down") {
        e.t += dt;
        e.y = Math.max(0, e.y - dt * 9);
        continue;
      }
      if (e.s === "arrive" || e.s === "stagger" || e.s === "webbed") {
        if (e.s === "webbed") e.y = Math.max(0, e.y - dt * 9);
        if ((e.t -= dt) <= 0) { e.s = "move"; e.webs = 0; }
        continue;
      }
      if (def.fly) e.y += (def.fly - e.y) * Math.min(1, dt * 2);
      const buffed = commanders.some((c) => c !== e && dist(c.x, c.z, e.x, e.z) < 22);
      const p = this.target(e.x, e.z);
      if (e.k === "commander" && (e.called -= dt) <= 0) {
        e.called = 16;
        if (this.enemies.filter((x) => x.s !== "down").length < MAX_ALIVE - 1) {
          this.spawnEnemy("scout", e.x + 3, e.z);
          this.spawnEnemy("drone", e.x - 3, e.z);
        }
      }
      if (e.s === "windup") {
        if ((e.t -= dt) <= 0) { e.s = "attack"; e.t = 0.3; }
        continue;
      }
      if (e.s === "attack" || e.s === "recover") {
        if ((e.t -= dt) <= 0) {
          if (e.s === "attack") { e.s = "recover"; e.t = def.recover * (buffed ? 0.7 : 1); } else e.s = "move";
        }
        continue;
      }
      const tx = p ? p.pos[0] : this.site.x, tz = p ? p.pos[2] : this.site.z;
      const d = dist(e.x, e.z, tx, tz);
      e.h = Math.atan2(tx - e.x, tz - e.z);
      const reachable = p && (def.ranged ? p.pos[1] < 40 : p.pos[1] < 3.5);
      if (reachable && d < def.range && e.cool <= 0) {
        e.s = "windup";
        e.t = def.windup;
        e.cool = def.windup + def.recover + 0.5 + this.r();
        const damage = def.damage * (buffed ? 1.3 : 1);
        if (def.ranged) this.hazard("shot", p.pos[0], p.pos[1], p.pos[2], 1.6, def.windup, damage, e.x, e.y + 1.4, e.z, 3.5);
        else this.hazard("circle", e.x + Math.sin(e.h) * def.range * 0.55, 0, e.z + Math.cos(e.h) * def.range * 0.55, e.k === "heavy" ? 4 : 1.8, def.windup, damage, 0, 0, 0, 2.6);
        continue;
      }
      const keep = def.ranged ? def.range * 0.6 : def.range * 0.7;
      if (d > keep || (!p && d > 12)) {
        const v = def.speed * (buffed ? 1.2 : 1) * dt;
        // flank a little so a squad does not stack into one line
        const side = ((e.i % 5) - 2) * 0.22;
        this.walk(e, (Math.sin(e.h) + Math.cos(e.h) * side) * v, (Math.cos(e.h) - Math.sin(e.h) * side) * v, def.fly > 0);
      }
    }
    // keep bodies apart
    const live = this.enemies.filter((e) => e.s !== "down");
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j];
      const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
      if (d > 1.5 || d < 0.01) continue;
      const k = (1.5 - d) / d / 2;
      this.walk(a, -dx * k, -dz * k, false);
      this.walk(b, dx * k, dz * k, false);
    }
    this.enemies = this.enemies.filter((e) => !(e.s === "down" && e.t > 4));
  }

  /** Police keep pressure on the aliens but can never finish them: heroes decide the fight. */
  private stepAllies(dt: number) {
    for (const a of this.allies) {
      a.cool -= dt;
      if (a.cool > 0.6) continue;
      if (a.cool > 0) continue;
      a.cool = 2.6 + this.r() * 1.4;
      let best: Enemy | null = null, bd = 48;
      for (const e of this.enemies) {
        const d = dist(a.x, a.z, e.x, e.z);
        if (e.s !== "down" && d < bd) { bd = d; best = e; }
      }
      a.shot = best?.i ?? 0;
      if (!best) continue;
      a.h = Math.atan2(best.x - a.x, best.z - a.z);
      if (best.hp > best.max * 0.4) best.hp -= 4;
    }
  }

  // ------------------------------------------------------------------ hazards and deployables
  private hazard(shape: Hazard["shape"], x: number, y: number, z: number, r: number, tele: number, damage: number, tx = 0, ty = 0, tz = 0, air = 3) {
    this.hazards.push({ i: this.nextId++, shape, x, y, z, r, tx, ty, tz, left: tele, tele, damage, air });
  }

  private sheltered(p: Fighter) {
    return this.deploys.some((d) => d.kind === "aegis" && dist(d.x, d.z, p.pos[0], p.pos[2]) < 9);
  }

  private stepHazards(dt: number) {
    for (const h of this.hazards) {
      h.left -= dt;
      if (h.left > 0) continue;
      for (const p of this.players) {
        const [px, py, pz] = p.pos;
        let hit = false;
        if (h.shape === "circle") hit = dist(px, pz, h.x, h.z) < h.r + 0.4 && py - h.y < h.air;
        else if (h.shape === "ring") hit = dist(px, pz, h.x, h.z) < h.r && py - h.y < h.air; // jump or swing over it
        else if (h.shape === "shot") hit = Math.hypot(px - h.x, py - h.y, pz - h.z) < h.r;
        else {
          const dx = h.tx - h.x, dz = h.tz - h.z, len = dx * dx + dz * dz || 1;
          const k = Math.max(0, Math.min(1, ((px - h.x) * dx + (pz - h.z) * dz) / len));
          hit = dist(px, pz, h.x + dx * k, h.z + dz * k) < h.r + 0.4 && py - h.y < h.air;
        }
        if (hit) this.host.hurt(p.id, h.damage * (this.sheltered(p) ? 0.3 : 1), [h.x, h.z]);
      }
    }
    this.hazards = this.hazards.filter((h) => h.left > 0);
  }

  private stepDeploys() {
    for (const d of this.deploys) {
      if (d.kind !== "trap") continue;
      for (const e of this.enemies) {
        if (d.uses <= 0) break;
        if (e.s === "down" || e.s === "webbed" || e.s === "arrive" || dist(e.x, e.z, d.x, d.z) > 3) continue;
        e.s = "webbed";
        e.t = e.k === "heavy" || e.k === "commander" ? 3 : 6;
        d.uses -= 1;
      }
    }
  }

  deploy(by: string, kind: Deployable["kind"], x: number, z: number, uses = 3) {
    this.deploys.push({ i: this.nextId++, by, kind, x, z, left: kind === "trap" ? 25 : 10, uses: kind === "trap" ? uses : 1 });
    if (this.deploys.length > 12) this.deploys.shift();
  }

  private credit(by: string, points: number) {
    const s = this.score.get(by) ?? { points: 0, at: 0 };
    s.points += points;
    s.at = this.age;
    this.score.set(by, s);
  }

  /** helping a downed teammate counts as taking part */
  support(by: string) {
    if (this.phase === "active" || this.phase === "boss") this.credit(by, 25);
  }

  // ------------------------------------------------------------------ player attacks
  /** World position of anything a player can target, or null. */
  locate(target: number): [number, number, number] | null {
    if (target === BOSS_ID || (target >= LIMB_BASE && target < LIMB_BASE + 4)) {
      const b = this.boss;
      return b && b.state !== "defeated" ? [b.x, b.y + 1.6, b.z] : null;
    }
    if (target >= RELAY_BASE && target < RELAY_BASE + 3) {
      const r = this.relays[target - RELAY_BASE];
      return r && r.ready && (this.phase === "boss" || this.phase === "active") ? [r.x, 3, r.z] : null;
    }
    const e = this.enemies.find((x) => x.i === target && x.s !== "down");
    return e ? [e.x, e.y + 1.2, e.z] : null;
  }

  targetsNear(x: number, z: number, radius: number, y = 0): number[] {
    const out = this.enemies.filter((e) => e.s !== "down" && dist(e.x, e.z, x, z) <= radius && Math.abs(e.y - y) < 9).map((e) => e.i);
    const b = this.boss;
    if (b && b.state !== "defeated" && dist(b.x, b.z, x, z) <= radius + 1.5 && Math.abs(b.y - y) < 9) out.push(BOSS_ID);
    return out;
  }

  /** Apply an already validated strike or web to one target. */
  damage(by: Fighter, target: number, amount: number, stun: number, strength: "light" | "heavy" | "counter" | "web" | "aerial", webPower = 0): boolean {
    if (this.phase !== "active" && this.phase !== "boss") return false;
    if (target === BOSS_ID) return this.damageBoss(by, amount, strength, webPower);
    if (target >= LIMB_BASE && target < LIMB_BASE + 4) {
      const b = this.boss;
      if (!b || !b.limbs.length || !webPower || b.limbs[target - LIMB_BASE] > 0 || b.state === "phasing" || b.state === "intro") return false;
      b.limbs[target - LIMB_BASE] = 11 * webPower;
      this.credit(by.id, 14);
      this.host.hit(target, by.id, "web", 0);
      const need = b.stage + 1;
      if (b.limbs.filter((t) => t > 0).length >= need && b.state !== "vulnerable") {
        this.bossState("vulnerable", 7);
        this.hazards = [];
        this.host.notice("coreExposed");
      }
      return true;
    }
    if (target >= RELAY_BASE && target < RELAY_BASE + 3) {
      const r = this.relays[target - RELAY_BASE];
      if (!webPower || !r?.ready) return false;
      r.ready = false;
      r.cool = 30;
      this.host.hit(target, by.id, "web", 0);
      const b = this.boss;
      if (b && dist(b.x, b.z, r.x, r.z) < 26 && b.state !== "phasing" && b.state !== "intro") {
        b.shield = false;
        this.ground();
        this.bossState("vulnerable", 5);
        this.credit(by.id, 15);
        this.host.notice("relayOverload");
      }
      for (const e of this.enemies) if (e.s !== "down" && dist(e.x, e.z, r.x, r.z) < 10) { e.s = "stagger"; e.t = 3; }
      return true;
    }
    const e = this.enemies.find((x) => x.i === target && x.s !== "down");
    if (!e) return false;
    const heavy = e.k === "heavy" || e.k === "commander";
    e.by.add(by.id);
    if (webPower) {
      e.webs += webPower;
      if (!heavy || e.webs >= 2.5) { e.s = "webbed"; e.t = (heavy ? 2.5 : 4.5) * (webPower > 1 ? 1.4 : 1); }
      else { e.s = "stagger"; e.t = 0.6; }
      this.credit(by.id, 4);
    } else {
      // webbed targets are helpless: strikes hit harder
      const dealt = amount * (e.s === "webbed" ? 1.5 : 1);
      e.hp -= dealt;
      this.credit(by.id, Math.min(dealt, e.hp + dealt) * 0.5);
      if (stun > 0 && (!heavy || strength !== "light") && e.s !== "webbed") { e.s = "stagger"; e.t = stun; }
    }
    this.host.hit(e.i, by.id, strength, Math.round(amount));
    if (e.hp <= 0) {
      e.s = "down";
      e.t = 0;
      const def = ALIENS[e.k];
      for (const id of e.by) this.host.award(id, def.xp, "alienDown", `${this.nonce}:a${this.id}:${e.i}`, { aliens: 1 });
    }
    return true;
  }

  private ground() {
    const b = this.boss!;
    if (b.id !== "reaver") return;
    b.grounded = true;
    b.y = 0;
    b.x = Math.max(this.site.x - 8, Math.min(this.site.x + 8, b.x));
    b.z = Math.max(this.site.z - 30, Math.min(this.site.z + 30, b.z));
    if (blocked(this.city, b.x, b.z, 1)) { b.x = this.site.x; b.z = this.site.z; }
  }

  private damageBoss(by: Fighter, amount: number, strength: "light" | "heavy" | "counter" | "web" | "aerial", webPower: number): boolean {
    const b = this.boss;
    if (!b || b.state === "defeated" || b.state === "intro" || b.state === "phasing") return false;
    const def = BOSSES[b.id];
    let mult = b.state === "vulnerable" ? 2 : 1;
    if (b.shield) mult = 0.06;
    if (webPower) {
      this.credit(by.id, 6);
      amount = 5 * webPower;
      if (b.id === "reaver" && !b.grounded && (b.evade = (b.evade + 1) % 4) === 0) {
        // evasive roll: every fourth thread misses
        b.goal = [this.site.x + (this.r() - 0.5) * 60, 22 + this.r() * 18, this.site.z + (this.r() - 0.5) * 60];
        this.host.notice("evaded");
        return true;
      }
      if (b.state !== "vulnerable") b.web += webPower / def.webNeed;
      if (b.web >= 1) {
        b.web = 0;
        this.ground();
        this.hazards = [];
        this.bossState("vulnerable", b.id === "reaver" ? 7 : 3.5);
        this.host.notice(b.id === "reaver" ? "gliderStalled" : "bossBound");
      }
    } else if (b.state !== "vulnerable") {
      if (b.id === "architect") mult *= 0.3;
      else if (b.id === "siege") {
        // armoured front, exposed coolant vents at the back
        const toward = Math.atan2(by.pos[0] - b.x, by.pos[2] - b.z);
        const off = Math.abs(Math.atan2(Math.sin(toward - b.h), Math.cos(toward - b.h)));
        mult *= off > 2 ? 1.3 : 0.25;
      } else if (b.id === "reaver" && !b.grounded) mult *= 0.8;
    }
    const dealt = amount * mult;
    // a single blow never skips a phase
    b.hp = Math.max(b.max * (def.stages[b.stage - 1] ?? 0), b.hp - dealt);
    this.credit(by.id, dealt);
    this.host.hit(BOSS_ID, by.id, strength, Math.round(dealt));
    const nextAt = def.stages[b.stage - 1];
    if (b.hp <= 0) {
      this.bossState("defeated", 6);
      b.shield = false;
      this.ground();
      this.hazards = [];
      this.finish(true);
    } else if (nextAt !== undefined && b.hp <= b.max * nextAt) {
      b.stage += 1;
      b.hp = b.max * nextAt;
      b.move = 0;
      b.web = 0;
      b.limbs.fill(0);
      this.hazards = [];
      this.bossState("phasing", 3);
      if (b.id === "reaver") {
        b.grounded = b.stage === 3;
        if (b.stage === 3) { this.ground(); b.x = this.site.x; b.z = this.site.z; }
        else this.perch();
      }
      this.host.notice(`phase_${b.id}_${b.stage}`);
    }
    return true;
  }

  // ------------------------------------------------------------------ boss behaviour
  private bossState(s: BossState, dur: number) {
    const b = this.boss!;
    b.state = s;
    b.t = 0;
    b.dur = dur;
  }

  /** Sky Reaver's second stage: hop between rooftops around the arena. */
  private perch() {
    const b = this.boss!;
    const roofs = this.city.boxes.filter((x) => x.chunk >= 0 && x.style !== 5 && x.maxY > 25 && x.maxY < 90 && x.maxX - x.minX > 14
      && dist((x.minX + x.maxX) / 2, (x.minZ + x.maxZ) / 2, this.site.x, this.site.z) < 130);
    const roof = roofs[Math.floor(this.r() * roofs.length)];
    if (roof) b.goal = [(roof.minX + roof.maxX) / 2, roof.maxY + 1.5, (roof.minZ + roof.maxZ) / 2];
  }

  private stepBoss(dt: number) {
    const b = this.boss!;
    if (b.state === "defeated") return;
    const def = BOSSES[b.id];
    b.t += dt;
    for (let i = 0; i < b.limbs.length; i++) b.limbs[i] = Math.max(0, b.limbs[i] - dt);
    const p = this.target(b.x, b.z, 260);
    if (p && b.state !== "attack" && b.state !== "vulnerable" && !b.charge) b.h = Math.atan2(p.pos[0] - b.x, p.pos[2] - b.z);

    // movement
    if (b.id === "reaver" && !b.grounded && b.state !== "vulnerable") {
      const [gx, gy, gz] = b.goal;
      const d = Math.hypot(gx - b.x, gy - b.y, gz - b.z);
      if (d > 0.5) {
        const k = Math.min(1, (def.speed * dt) / d);
        b.x += (gx - b.x) * k; b.y += (gy - b.y) * k; b.z += (gz - b.z) * k;
      }
    } else if (b.charge && b.state === "attack") {
      this.walk(b, b.charge[0] * 30 * dt, b.charge[1] * 30 * dt, false);
    } else if (b.state === "move" && p) {
      const d = dist(b.x, b.z, p.pos[0], p.pos[2]);
      // stay within the arena, close the distance to the nearest hero
      if (d > 7 && dist(p.pos[0], p.pos[2], this.site.x, this.site.z) < 60) this.walk(b, Math.sin(b.h) * def.speed * dt, Math.cos(b.h) * def.speed * dt, false);
    }

    if (b.shield && b.adds.size && ![...b.adds].some((i) => this.enemies.some((e) => e.i === i && e.s !== "down"))) {
      b.shield = false;
      b.adds.clear();
      this.bossState("vulnerable", 6);
      this.host.notice("shieldDown");
    }

    if (b.t < b.dur) return;
    switch (b.state) {
      case "intro":
      case "recover":
      case "vulnerable":
      case "phasing":
        if (b.state === "vulnerable") {
          b.limbs.fill(0);
          if (b.id === "reaver" && b.stage < 3) { b.grounded = false; b.goal = [this.site.x, 28, this.site.z]; }
        }
        this.bossState("move", 0.9 + this.r() * 0.8);
        if (b.id === "reaver" && !b.grounded) {
          if (b.stage === 2) this.perch();
          else {
            const a = this.r() * Math.PI * 2;
            b.goal = [this.site.x + Math.cos(a) * 34, 16 + this.r() * 24, this.site.z + Math.sin(a) * 34];
          }
        }
        break;
      case "move": {
        if (!p) { b.t = 0; break; }
        const list = def.moves[b.stage - 1];
        const attack = def.attacks[list[b.move++ % list.length]];
        b.attack = attack.id;
        this.bossState("telegraph", attack.tele);
        this.cast(attack, p);
        break;
      }
      case "telegraph": {
        const a = def.attacks[b.attack];
        this.bossState("attack", a.shape === "charge" ? 0.8 : 0.45);
        if (a.shape === "summon") {
          b.shield = true;
          b.adds.clear();
          const kinds: AlienKind[] = ["infantry", "scout", "infantry", "drone"];
          for (let i = 0; i < (a.count ?? 3); i++) {
            const at = (i / (a.count ?? 3)) * Math.PI * 2;
            b.adds.add(this.spawnEnemy(kinds[i % 4], b.x + Math.cos(at) * 7, b.z + Math.sin(at) * 7).i);
          }
          this.host.notice("reinforcements");
        }
        break;
      }
      case "attack": {
        const a = def.attacks[b.attack];
        b.charge = null;
        if (a?.opening) this.bossState("vulnerable", a.opening);
        else this.bossState("recover", a?.recover ?? 1);
        break;
      }
    }
  }

  private cast(a: Attack, p: Fighter) {
    const b = this.boss!;
    const [px, py, pz] = p.pos;
    const count = a.count ?? 1;
    // every nearby hero is threatened, not only the closest
    const marks = [p, ...this.players.filter((q) => q !== p && !this.host.isDown(q.id) && dist(q.pos[0], q.pos[2], b.x, b.z) < 80)];
    const air = b.id === "overlord" && a.id === "nova" ? 2.2 : 2.6;
    if (a.shape === "circle") {
      if (a.id === "crush") this.hazard("circle", b.x + Math.sin(b.h) * 3, 0, b.z + Math.cos(b.h) * 3, a.radius, a.tele, a.damage);
      else for (let i = 0; i < Math.max(count, marks.length); i++) {
        const q = marks[i % marks.length].pos;
        const spread = i < marks.length ? 0 : 9;
        const floor = q[1] > 8 ? q[1] - 1 : 0;
        this.hazard("circle", q[0] + (this.r() - 0.5) * spread, floor, q[2] + (this.r() - 0.5) * spread, a.radius, a.tele + i * 0.12, a.damage);
      }
    } else if (a.shape === "ring") this.hazard("ring", b.x, b.grounded ? 0 : b.y - 4, b.z, a.radius, a.tele, a.damage, 0, 0, 0, air);
    else if (a.shape === "shot") {
      for (let i = 0; i < Math.max(count, marks.length); i++) {
        const q = marks[i % marks.length].pos;
        const lead = i < marks.length ? 0 : 5;
        this.hazard("shot", q[0] + (this.r() - 0.5) * lead, q[1] + 1, q[2] + (this.r() - 0.5) * lead, a.radius, a.tele + i * 0.18, a.damage, b.x, b.y + 2.2, b.z);
      }
    } else if (a.shape === "line") {
      const floor = py > 8 ? py - 1 : 0;
      for (let i = 0; i < count; i++) {
        const turn = count > 1 ? (i ? 0.35 : -0.35) : 0;
        const ang = Math.atan2(px - b.x, pz - b.z) + turn;
        this.hazard("line", b.x, floor, b.z, a.radius, a.tele, a.damage, b.x + Math.sin(ang) * 40, floor, b.z + Math.cos(ang) * 40);
      }
    } else if (a.shape === "charge") {
      const ang = Math.atan2(px - b.x, pz - b.z);
      b.charge = [Math.sin(ang), Math.cos(ang)];
      b.h = ang;
      this.hazard("line", b.x, 0, b.z, a.radius, a.tele + 0.2, a.damage, b.x + Math.sin(ang) * 24, 0, b.z + Math.cos(ang) * 24);
    }
  }

  // ------------------------------------------------------------------ snapshot
  view(downed: Record<string, number>): WorldView {
    const b = this.boss;
    return {
      kind: this.kind, id: this.id, phase: this.phase, t: round(this.t), wave: this.wave, waves: WAVES.length,
      left: Math.max(0, Math.round(TIME_LIMIT - this.age)), x: this.site.x, z: this.site.z,
      next: this.phase === "idle" ? Math.round(this.next) : 0,
      enemies: this.enemies.map((e) => ({ i: e.i, k: e.k, x: round(e.x), y: round(e.y), z: round(e.z), h: round(e.h), s: e.s, hp: round(Math.max(0, e.hp / e.max)) })),
      boss: b && this.kind ? {
        i: BOSS_ID, id: b.id, x: round(b.x), y: round(b.y), z: round(b.z), h: round(b.h), hp: Math.ceil(b.hp), max: b.max, stage: b.stage,
        stages: BOSSES[b.id].stages.length + 1, state: b.state, attack: b.attack, t: round(b.t), shield: b.shield, grounded: b.grounded,
        limbs: b.limbs.map(round), web: round(b.web),
      } : null,
      hazards: this.hazards.map(({ damage: _d, air: _a, ...h }) => ({ ...h, x: round(h.x), y: round(h.y), z: round(h.z), left: round(h.left) })),
      allies: this.phase === "active" || this.phase === "boss" ? this.allies.map((a) => ({ x: round(a.x), z: round(a.z), h: round(a.h), shot: a.cool > 2.2 ? a.shot : 0 })) : [],
      relays: this.phase === "active" || this.phase === "boss" ? this.relays.map(({ cool: _c, ...r }) => r) : [],
      deploys: this.deploys.map((d) => ({ ...d, left: round(d.left) })),
      score: Object.fromEntries([...this.score].map(([k, v]) => [k, Math.round(v.points)])),
      downed,
    };
  }
}
