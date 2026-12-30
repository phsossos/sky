/**
 * The shared simulation of one room (or one offline session): city incidents, major events,
 * discoveries, traversal challenges and every XP award. The server is the only writer online.
 */
import { ACTIONS, CityDirector, COOLDOWN, RANGE, type ActionKind, type CityFx } from "../incidents";
import { getCity, raycast } from "../../game/world/cityData";
import { ABILITIES, type AbilityId } from "./abilities";
import { COURSES, RING_RADIUS } from "./courses";
import { derive, type Profile } from "./defs";
import { EventDirector } from "./events";
import { applyAward, type Award } from "./profile";
import { BOSS_ID, ENEMY_BASE, type EventKind, type WorldView } from "./types";

export type WorldAction = ActionKind | "dive" | "impact" | "multiweb" | "trap" | "burst" | "tempest" | "aegis" | "revive";
export const WORLD_ACTIONS: WorldAction[] = [...ACTIONS, "dive", "impact", "multiweb", "trap", "burst", "tempest", "aegis", "revive"];

export interface WorldPlayer {
  id: string;
  pos: [number, number, number];
  yaw: number;
}

export interface WorldHost {
  profile(id: string): Profile | null;
  changed(id: string): void;
  now(): number;
}

interface Track {
  ready: Partial<Record<string, number>>;
  heights: [number, number][];
  course: { i: number; next: number; started: number } | null;
  combo: number;
  comboAt: number;
}

export class GameWorld {
  readonly city: CityDirector;
  readonly events: EventDirector;
  private players: WorldPlayer[] = [];
  private tracks = new Map<string, Track>();
  private time = 0;

  constructor(seed: number, private host: WorldHost, private nonce = "local", firstEventAfter?: number) {
    this.city = new CityDirector(seed);
    this.events = new EventDirector(
      {
        hurt: (to, amount) => this.city.hurt(to, amount, 0),
        isDown: (id) => !!this.city.downed()[id],
        award: (to, xp, reason, key, counters, farm) => this.award(to, {
          xp, reason, key, counters, farm,
          // a full invasion is about 25 aliens; restarting one just to farm the first wave stops paying
          limit: reason === "alienDown" ? { name: "aliens", full: 60 } : undefined,
        }),
        notice: (key) => this.city.push({ kind: "notice", key }),
        hit: (target, by, strength) => this.city.push({ kind: "hit", target, by, strength }),
      },
      seed, nonce, firstEventAfter,
    );
  }

  private track(id: string) {
    let t = this.tracks.get(id);
    if (!t) this.tracks.set(id, (t = { ready: {}, heights: [], course: null, combo: 0, comboAt: -9 }));
    return t;
  }

  drop(id: string) {
    this.city.drop(id);
    this.tracks.delete(id);
  }

  award(to: string, award: Award) {
    const p = this.host.profile(to);
    if (!p) return;
    const gain = applyAward(p, award, this.host.now());
    if (!gain) return;
    this.city.push({ kind: "xp", to, amount: gain.amount, reason: gain.reason, levels: gain.levels, achievements: gain.achievements });
    this.host.changed(to);
  }

  requestEvent(kind: EventKind) {
    return this.events.request(kind);
  }

  step(dt: number, players: WorldPlayer[]) {
    this.time += dt;
    this.players = players;
    this.city.step(dt, players.map((p) => {
      const prof = this.host.profile(p.id);
      return { id: p.id, pos: p.pos, regen: prof ? derive(prof).composureRegen : 1 };
    }));
    this.events.step(dt, players);
    this.stepTraps();
    for (const p of players) this.explore(p);
  }

  /** Observed movement: fall heights, hidden finds and traversal rings. */
  private explore(p: WorldPlayer) {
    const t = this.track(p.id);
    const [x, y, z] = p.pos;
    t.heights.push([this.time, y]);
    while (t.heights.length && this.time - t.heights[0][0] > 3.5) t.heights.shift();

    const profile = this.host.profile(p.id);
    if (!profile) return;
    getCity().glimmers.forEach((g, i) => {
      if (!profile.found.includes(i) && Math.hypot(g[0] - x, g[1] - y - 1, g[2] - z) < 4.5) this.award(p.id, { xp: 60, reason: "discovery", find: i, counters: { finds: 1 } });
    });

    // a long fall that has just come to rest, by someone who has earned the hero landing
    const fell = Math.max(...t.heights.map((h) => h[1])) - y;
    const settled = t.heights.length > 4 && Math.abs(t.heights[t.heights.length - 4][1] - y) < 0.3;
    if (fell > 18 && settled && derive(profile).heroLanding && (t.ready.hero ?? 0) < this.time) {
      t.ready.hero = this.time + 30;
      this.award(p.id, { xp: 0, reason: "heroLanding", counters: { heroLandings: 1 } });
    }

    const near = (r: [number, number, number]) => Math.hypot(r[0] - x, r[1] - y - 1, r[2] - z) < RING_RADIUS;
    const c = t.course;
    if (c && this.time - c.started > COURSES[c.i].limit) t.course = null;
    if (!t.course) {
      const i = COURSES.findIndex((k) => near(k.rings[0]));
      if (i >= 0) t.course = { i, next: 1, started: this.time };
    } else if (near(COURSES[t.course.i].rings[t.course.next])) {
      const course = COURSES[t.course.i];
      if (++t.course.next >= course.rings.length) {
        this.award(p.id, { xp: course.xp, reason: "course", farm: `course_${course.id}`, counters: { courses: 1 } });
        t.course = null;
      }
    }
  }

  /** Effects raised since the last call, with incident rewards turned into progression. */
  drain(): CityFx[] {
    const out = this.city.drain();
    for (const f of out) {
      if (f.kind !== "reward") continue;
      const civilian = f.type === "pickpocket" || f.type === "snatch" || f.type === "robbery";
      this.award(f.to, {
        xp: (f.xp + (civilian ? 30 : 0)) * (f.team > 1 ? 1.25 : 1),
        reason: civilian ? "civilian" : "crime",
        key: `${this.nonce}:c${f.event}`,
        farm: `crime_${f.type}`,
        counters: { crimes: 1 },
      });
    }
    // the awards above raise their own effects
    return out.concat(this.city.drain());
  }

  view(): WorldView {
    return this.events.view(this.city.downed());
  }

  /** Is the straight path from the player to the target free of buildings? */
  private sees(from: [number, number, number], to: [number, number, number]) {
    const o: [number, number, number] = [from[0], from[1] + 1.4, from[2]];
    const d = [to[0] - o[0], to[1] - o[1], to[2] - o[2]];
    const len = Math.hypot(...d) || 1;
    const wall = raycast(getCity(), o, [d[0] / len, d[1] / len, d[2] / len], len);
    return !wall || wall.dist > len - 1;
  }

  /**
   * Validate and apply a player's intent. Nothing the client says about damage, position or
   * rewards is used: only the kind of action and the intended target.
   */
  act(id: string, kind: WorldAction, target?: number): boolean {
    const p = this.players.find((q) => q.id === id);
    const profile = this.host.profile(id);
    if (!p || !profile || !WORLD_ACTIONS.includes(kind)) return false;
    const mods = derive(profile);
    const t = this.track(id);
    const [px, py, pz] = p.pos;

    if (kind === "revive") {
      const ally = this.players.find((q) => q.id !== id && this.city.downed()[q.id] && Math.hypot(q.pos[0] - px, q.pos[1] - py, q.pos[2] - pz) < 5);
      if (!ally || this.city.downed()[id] || !this.city.revive(ally.id)) return false;
      this.events.support(id);
      return true;
    }
    if (this.city.downed()[id]) return false;
    const ready = (cd: number) => {
      if ((t.ready[kind] ?? 0) > this.time + 0.06) return false;
      t.ready[kind] = this.time + cd;
      return true;
    };

    if (ACTIONS.includes(kind as ActionKind)) {
      const k = kind as ActionKind;
      const opts = {
        light: mods.light, melee: k === "heavy" ? mods.heavyDamage : mods.melee, comboLength: mods.comboLength, counter: mods.counter,
        dodgeWindow: mods.dodgeWindow, webStun: mods.webStun, webRange: mods.webRange,
        cooldown: COOLDOWN[k] * (k === "dodge" ? mods.dodgeCooldown : mods.cooldown),
      };
      if (k === "dodge") return this.city.act({ id, pos: p.pos }, k, undefined, opts);
      if (target === undefined) return false;
      if (target < ENEMY_BASE) {
        const done = this.city.act({ id, pos: p.pos }, k, target, opts);
        if (done && k === "web" && mods.webThreads > 1) this.secondThread(p, target, mods.webStun);
        return done;
      }
      const at = this.events.locate(target);
      if (!at) return false;
      const flat = Math.hypot(at[0] - px, at[2] - pz), full = Math.hypot(flat, at[1] - py - 1.2);
      const big = target === BOSS_ID ? 2.2 : 0.6;
      if (k === "web" ? full > mods.webRange + big + 4 : flat > RANGE[k] + big || Math.abs(at[1] - py - 1) > (k === "aerial" ? 8 : 3.4)) return false;
      if (!this.sees(p.pos, at) || !ready(opts.cooldown)) return false;
      if (k === "web") {
        const done = this.events.damage(p, target, 0, 0, "web", mods.webStun);
        if (done && mods.webThreads > 1 && target < BOSS_ID) this.secondThread(p, target, mods.webStun);
        return done;
      }
      let damage = k === "heavy" ? 28 * mods.heavyDamage : k === "aerial" ? 32 * mods.melee : 12 * mods.light;
      let strength: "light" | "heavy" | "counter" | "aerial" = k as "light" | "heavy" | "aerial";
      if (k === "light") {
        t.combo = this.time - t.comboAt > 1.1 ? 1 : t.combo + 1;
        t.comboAt = this.time;
        if (mods.counter && this.city.takeCounter(id)) { damage *= 2.5; strength = "counter"; }
        else if (t.combo % mods.comboLength === 0) damage *= mods.comboLength === 5 ? 2.2 : 1.67;
      }
      const ok = this.events.damage(p, target, damage, strength === "light" ? 0.4 : 1.3, strength, 0);
      // Heavy Impact turns the strike into a shockwave
      if (ok && k === "heavy" && mods.heavyArea) this.area(p, at[0], at[2], mods.heavyArea, damage * 0.5, 1, 0, target);
      return ok;
    }

    const ability = ABILITIES[kind as AbilityId];
    if (!mods.has(ability.skill)) return false;
    const cd = ability.cooldown * mods.cooldown;
    const peak = Math.max(py, ...t.heights.map((h) => h[1]));
    if (kind === "impact" && peak - py < 8) return false;
    if (kind === "dive" && peak < 3) return false;
    if (!ready(cd)) return false;
    this.city.push({ kind: "ability", by: id, ability: kind, x: px, y: py, z: pz });
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    switch (kind) {
      case "dive":
        this.area(p, px + fx * 1.5, pz + fz * 1.5, 6, 45 * mods.melee, 1.8, 0);
        break;
      case "impact":
        this.area(p, px, pz, 7, 25 * mods.melee, 2, 0);
        break;
      case "burst":
        this.area(p, px, pz, 10, 12, 2.2, 0);
        break;
      case "tempest":
        this.area(p, px, pz, 15, 0, 0, 3);
        break;
      case "multiweb": {
        const near = [...this.city.threatsNear(px, pz, mods.webRange), ...this.events.targetsNear(px, pz, mods.webRange, py)]
          .map((i) => ({ i, at: i < ENEMY_BASE ? this.city.position(i) : this.events.locate(i) }))
          .filter((e) => e.at && (e.at[0] - px) * fx + (e.at[2] - pz) * fz > 0 && this.sees(p.pos, e.at))
          .sort((a, b) => Math.hypot(a.at![0] - px, a.at![2] - pz) - Math.hypot(b.at![0] - px, b.at![2] - pz))
          .slice(0, 4);
        for (const e of near) this.strikeOne(p, e.i, 0, 0, 2 * mods.webStun);
        break;
      }
      case "trap":
        this.events.deploy(id, "trap", px + fx * 4, pz + fz * 4, 3 + (mods.has("restraint") ? 1 : 0));
        break;
      case "aegis":
        this.events.deploy(id, "aegis", px, pz);
        this.events.support(id);
        break;
    }
    return true;
  }

  /** Multi-Web Attachment: the thread splits to one more target close to the first. */
  private secondThread(p: WorldPlayer, first: number, power: number) {
    const at = first < ENEMY_BASE ? this.city.position(first) : this.events.locate(first);
    if (!at) return;
    const other = [...this.city.threatsNear(at[0], at[2], 12), ...this.events.targetsNear(at[0], at[2], 12, at[1])].find((i) => i !== first && i !== BOSS_ID);
    if (other !== undefined) this.strikeOne(p, other, 0, 0, power);
  }

  private strikeOne(p: WorldPlayer, target: number, damage: number, stun: number, web: number) {
    if (target < ENEMY_BASE) this.city.affect(p.id, target, damage, stun, web);
    else this.events.damage(p, target, damage, stun, web ? "web" : "heavy", web);
  }

  private area(p: WorldPlayer, x: number, z: number, radius: number, damage: number, stun: number, web: number, except?: number) {
    for (const i of [...this.city.threatsNear(x, z, radius), ...this.events.targetsNear(x, z, radius, p.pos[1])]) {
      if (i !== except && Math.abs(p.pos[1]) < 12) this.strikeOne(p, i, damage, stun, web);
    }
  }

  /** city criminals caught in web traps */
  private stepTraps() {
    for (const d of this.events.deploys) {
      if (d.kind !== "trap" || d.uses <= 0) continue;
      for (const id of this.city.threatsNear(d.x, d.z, 3)) {
        if (d.uses > 0 && this.city.affect(d.by, id, 0, 0, 3)) d.uses -= 1;
      }
    }
  }
}
