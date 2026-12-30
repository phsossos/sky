/**
 * Authoritative city incidents: crimes, suspects, victims, police response, combat outcomes and
 * rewards. The room server runs one director per room; solo play runs the same class locally.
 */
import { getCity, raycast, rng, type City } from "../game/world/cityData";
import { blocked, line, nearestNode, neighbors, nodeX, nodeZ, type Node } from "./nav";

export const CRIME_TYPES = ["pickpocket", "snatch", "robbery", "disturbance", "cartheft"] as const;
export type CrimeType = (typeof CRIME_TYPES)[number];
export const ACTIONS = ["light", "heavy", "aerial", "web", "dodge"] as const;
export type ActionKind = (typeof ACTIONS)[number];

export type EntKind = "criminal" | "victim" | "police" | "copcar" | "getaway";
export type EntState =
  | "idle" | "walk" | "acting" | "alert" | "flee" | "fight" | "windup" | "attack" | "stagger" | "webbed"
  | "surrender" | "down" | "captured" | "arrest" | "drive" | "parked";
export type Phase = "active" | "secured" | "failed" | "closed";

export interface EntView {
  i: number; e: number; k: EntKind; l: number;
  x: number; z: number; h: number; s: EntState; hp: number; v: number; heavy: boolean;
}
export interface EventView {
  id: number; type: CrimeType; phase: Phase; x: number; z: number; police: boolean; left: number;
}
export interface CityState {
  t: number;
  events: EventView[];
  ents: EntView[];
}
export type CityFx =
  | { kind: "hit"; target: number; by: string; strength: "light" | "heavy" | "counter" | "web" | "aerial" }
  | { kind: "hurt"; to: string; from: number; composure: number }
  | { kind: "dodged"; to: string; from: number }
  | { kind: "report"; event: number; type: CrimeType; x: number; z: number }
  | { kind: "secured" | "failed"; event: number }
  | { kind: "reward"; to: string; xp: number; event: number; type: CrimeType; team: number }
  | { kind: "downed" | "revived"; who: string }
  | { kind: "notice"; key: string }
  | { kind: "ability"; by: string; ability: string; x: number; y: number; z: number }
  | { kind: "xp"; to: string; amount: number; reason: string; levels: number[]; achievements: string[] };

export interface PlayerRef {
  id: string;
  pos: [number, number, number];
  /** composure regeneration multiplier */
  regen?: number;
}

interface Ent extends Omit<EntView, "hp"> {
  hp: number;
  max: number;
  t: number;
  cool: number;
  node: Node | null;
  prev: Node | null;
  webMark: number;
  target: string | null;
  escaped: boolean;
  gone: boolean;
}

interface Incident {
  id: number;
  type: CrimeType;
  phase: Phase;
  x: number;
  z: number;
  age: number;
  closedFor: number;
  police: boolean;
  policeAt: number;
  contributors: Set<string>;
  quiet: number;
}

/** Progression-derived combat modifiers, resolved by the server from the stored profile. */
export interface ActOptions {
  light?: number;
  melee?: number;
  comboLength?: number;
  counter?: boolean;
  dodgeWindow?: number;
  webStun?: number;
  webRange?: number;
  cooldown?: number;
}

interface Fighter {
  composure: number;
  dodgedAt: number;
  down: number;
  dodge: number;
  ready: Partial<Record<ActionKind, number>>;
  combo: number;
  comboAt: number;
}

export const RANGE: Record<ActionKind, number> = { light: 3.4, heavy: 3.6, aerial: 7.5, web: 32, dodge: 0 };
export const COOLDOWN: Record<ActionKind, number> = { light: 0.26, heavy: 0.75, aerial: 0.8, web: 0.9, dodge: 0.8 };
const XP: Record<CrimeType, number> = { pickpocket: 80, snatch: 100, robbery: 220, disturbance: 180, cartheft: 150 };
const DURATION = 150;
const ACTIVE: EntState[] = ["idle", "walk", "acting", "alert", "flee", "fight", "windup", "attack", "stagger", "drive"];
export const isThreat = (e: { k: EntKind; s: EntState }) => (e.k === "criminal" || e.k === "getaway") && ACTIVE.includes(e.s);

const dist = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz);

export class CityDirector {
  time = 0;
  private events: Incident[] = [];
  private ents: Ent[] = [];
  private fighters = new Map<string, Fighter>();
  private fx: CityFx[] = [];
  private nextId = 1;
  private nextEventAt: number;
  private lastType: CrimeType | null = null;
  private r: () => number;
  private city: City = getCity();
  private players: PlayerRef[] = [];

  constructor(seed = 1, firstEventAfter = 7) {
    this.r = rng(seed);
    this.nextEventAt = firstEventAfter;
  }

  view(): CityState {
    const round = (v: number) => Math.round(v * 100) / 100;
    return {
      t: round(this.time),
      events: this.events.map((e) => ({ id: e.id, type: e.type, phase: e.phase, x: round(e.x), z: round(e.z), police: e.police, left: Math.max(0, Math.round(DURATION - e.age)) })),
      ents: this.ents.filter((e) => !e.gone).map((e) => ({
        i: e.i, e: e.e, k: e.k, l: e.l, x: round(e.x), z: round(e.z), h: round(e.h), s: e.s,
        hp: round(Math.max(0, e.hp / e.max)), v: round(e.v), heavy: e.heavy,
      })),
    };
  }

  drain(): CityFx[] {
    return this.fx.splice(0);
  }

  composure(id: string) {
    return this.fighter(id).composure;
  }

  drop(id: string) {
    this.fighters.delete(id);
  }

  private fighter(id: string) {
    let f = this.fighters.get(id);
    if (!f) this.fighters.set(id, (f = { composure: 100, dodgedAt: -9, down: 0, dodge: 0, ready: {}, combo: 0, comboAt: -9 }));
    return f;
  }

  // ------------------------------------------------------------------ player actions
  /** Validates range, line of sight, cooldown and target state. Returns false when rejected. */
  act(player: PlayerRef, kind: ActionKind, targetId?: number, o: ActOptions = {}): boolean {
    if (!ACTIONS.includes(kind)) return false;
    const f = this.fighter(player.id);
    if (f.down > this.time || (f.ready[kind] ?? 0) > this.time + 0.04) return false;
    if (kind === "dodge") {
      f.ready[kind] = this.time + (o.cooldown ?? COOLDOWN[kind]);
      f.dodge = this.time + (o.dodgeWindow ?? 0.6);
      return true;
    }
    const e = this.ents.find((x) => x.i === targetId && !x.gone);
    if (!e || !isThreat(e)) return false;
    const [px, py, pz] = player.pos;
    const flat = dist(px, pz, e.x, e.z);
    if (flat > (kind === "web" ? o.webRange ?? RANGE.web : RANGE[kind]) || (kind !== "web" && kind !== "aerial" && Math.abs(py) > 2.6)) return false;
    if (kind === "web" && Math.hypot(flat, py) > (o.webRange ?? RANGE.web)) return false;
    if (kind === "aerial" && (py < 0.25 || py > 9)) return false;
    const from: [number, number, number] = [px, py + 1.3, pz];
    const to = [e.x - from[0], 1.1 - from[1], e.z - from[2]];
    const len = Math.hypot(...to);
    const wall = raycast(this.city, from, [to[0] / len, to[1] / len, to[2] / len], len);
    if (wall && wall.dist < len - 0.5) return false;
    const ev = this.events.find((x) => x.id === e.e);
    if (!ev || ev.phase !== "active") return false;
    // only accepted actions start a cooldown
    f.ready[kind] = this.time + (o.cooldown ?? COOLDOWN[kind]);
    ev.contributors.add(player.id);
    ev.quiet = 0;

    if (e.k === "getaway") {
      if (kind !== "web") return false;
      this.fx.push({ kind: "hit", target: e.i, by: player.id, strength: "web" });
      e.hp -= 1;
      if (e.hp <= 0) this.stopCar(e);
      return true;
    }

    let strength: "light" | "heavy" | "counter" | "web" | "aerial" = kind;
    if (kind === "web") {
      this.webbed(e, o.webStun ?? 1);
    } else {
      if (this.time - f.comboAt > 1.1) f.combo = 0;
      f.combo += 1;
      f.comboAt = this.time;
      let damage = (kind === "heavy" ? 28 : kind === "aerial" ? 32 : 12) * (kind === "light" ? o.light ?? 1 : o.melee ?? 1);
      let stun = kind === "heavy" ? 1.2 : kind === "aerial" ? 1.6 : 0.4;
      if (kind === "light" && o.counter && this.time - f.dodgedAt < 1.3) {
        f.dodgedAt = -9;
        damage *= 2.5;
        stun = 1.8;
        strength = "counter";
      } else if (e.s === "windup") {
        damage += 14;
        stun = 1.7;
        strength = "counter";
      } else if (kind === "light" && f.combo % (o.comboLength ?? 3) === 0) {
        damage *= o.comboLength === 5 ? 2.2 : 1.67;
        stun = 1;
      }
      // big brawlers shrug off light jabs
      if (e.heavy && strength === "light") { damage *= 0.6; stun = 0; }
      e.hp -= damage;
      if (e.hp <= 0) this.set(e, "down");
      else if (!e.heavy && e.hp < e.max * 0.28 && this.r() < 0.45) this.set(e, "surrender");
      else if (stun > 0) this.set(e, "stagger", stun);
      // knockback, never through walls
      const push = kind === "light" ? 0.25 : 0.7;
      const d = flat || 1;
      this.move(e, ((e.x - px) / d) * push, ((e.z - pz) / d) * push);
    }
    e.h = Math.atan2(px - e.x, pz - e.z);
    this.fx.push({ kind: "hit", target: e.i, by: player.id, strength });
    return true;
  }

  private webbed(e: Ent, power: number) {
    const soft = e.s === "stagger" || e.hp < e.max * (e.heavy ? 0.35 : 0.55) || this.time - e.webMark < 5;
    e.webMark = this.time;
    if (soft) this.set(e, "webbed");
    else {
      e.hp -= 6;
      this.set(e, "stagger", (e.heavy ? 0.7 : 1.6) * power);
    }
  }

  /** Ids of suspects who can still be acted on within `radius`. */
  /** consume a counter-attack opening created by a recent successful dodge */
  takeCounter(id: string): boolean {
    const f = this.fighter(id);
    if (this.time - f.dodgedAt >= 1.3) return false;
    f.dodgedAt = -9;
    return true;
  }

  threatsNear(x: number, z: number, radius: number): number[] {
    return this.ents.filter((e) => !e.gone && e.k === "criminal" && isThreat(e) && e.s !== "drive" && dist(e.x, e.z, x, z) <= radius).map((e) => e.i);
  }

  position(id: number): [number, number, number] | null {
    const e = this.ents.find((x) => x.i === id && !x.gone);
    return e && isThreat(e) ? [e.x, 1.2, e.z] : null;
  }

  /** An already validated ability (area strike, trap, multi-thread) lands on one suspect. */
  affect(playerId: string, id: number, damage: number, stun: number, web: number): boolean {
    const e = this.ents.find((x) => x.i === id && !x.gone);
    const ev = e && this.events.find((x) => x.id === e.e);
    if (!e || !ev || ev.phase !== "active" || !isThreat(e) || e.k === "getaway" || e.s === "drive") return false;
    ev.contributors.add(playerId);
    ev.quiet = 0;
    if (web) {
      // strong restraints immobilise outright
      if (web >= 2) this.set(e, "webbed");
      else this.webbed(e, web);
    } else {
      e.hp -= damage;
      if (e.hp <= 0) this.set(e, "down");
      else if (stun > 0) this.set(e, "stagger", stun);
    }
    this.fx.push({ kind: "hit", target: e.i, by: playerId, strength: web ? "web" : "heavy" });
    return true;
  }

  /** The only way a player loses composure: dodges, knock-downs and recovery are handled here. */
  hurt(to: string, amount: number, from: number) {
    const f = this.fighter(to);
    if (f.down > this.time) return;
    if (f.dodge >= this.time - 0.05) {
      f.dodgedAt = this.time;
      this.fx.push({ kind: "dodged", to, from });
      return;
    }
    f.composure = Math.max(0, f.composure - amount);
    this.fx.push({ kind: "hurt", to, from, composure: Math.round(f.composure) });
    if (f.composure <= 0) {
      f.down = this.time + 6;
      this.fx.push({ kind: "downed", who: to });
    }
  }

  downed(): Record<string, number> {
    return Object.fromEntries([...this.fighters].filter(([, f]) => f.down > this.time).map(([id, f]) => [id, Math.ceil(f.down - this.time)]));
  }

  revive(id: string): boolean {
    const f = this.fighters.get(id);
    if (!f || f.down <= this.time) return false;
    f.down = 0;
    f.composure = 70;
    this.fx.push({ kind: "revived", who: id });
    return true;
  }

  heartbeat(id: string, dt: number, regen: number) {
    const f = this.fighter(id);
    if (f.down > this.time) return;
    if (f.down) { f.down = 0; f.composure = 60; }
    f.composure = Math.min(100, f.composure + dt * 7 * regen);
  }

  push(f: CityFx) {
    this.fx.push(f);
  }

  private set(e: Ent, s: EntState, t = 0) {
    e.s = s;
    e.t = t;
    e.v = 0;
  }

  // ------------------------------------------------------------------ simulation
  step(dt: number, players: PlayerRef[]) {
    this.time += dt;
    this.players = players;
    for (const p of players) {
      const f = this.fighter(p.id);
      this.heartbeat(p.id, dt, p.regen ?? 1);
    }
    const live = this.events.filter((e) => e.phase === "active" || e.phase === "secured").length;
    if (this.time >= this.nextEventAt && players.length && live < (players.length > 2 ? 2 : 1)) {
      this.spawn();
      this.nextEventAt = this.time + 18 + this.r() * 16;
    }
    for (const ev of this.events) this.stepEvent(ev, dt);
    for (const e of this.ents) {
      if (e.gone) continue;
      const ev = this.events.find((x) => x.id === e.e);
      if (!ev) { e.gone = true; continue; }
      if (e.k === "criminal") this.stepCriminal(e, ev, dt);
      else if (e.k === "police") this.stepPolice(e, ev, dt);
      else if (e.k === "copcar") this.stepCopCar(e, ev, dt);
      else if (e.k === "getaway") this.stepGetaway(e, ev, dt);
    }
    this.separate();
    this.events = this.events.filter((e) => !(e.phase === "closed" && e.closedFor > 1));
    this.ents = this.ents.filter((e) => !e.gone && this.events.some((ev) => ev.id === e.e));
  }

  /** People never stand inside each other. */
  private separate() {
    const people = this.ents.filter((e) => !e.gone && (e.k === "criminal" || e.k === "police" || e.k === "victim") && e.s !== "drive" && e.s !== "arrest" && e.s !== "captured");
    for (let i = 0; i < people.length; i++) for (let j = i + 1; j < people.length; j++) {
      const a = people[i], b = people[j];
      let dx = b.x - a.x, dz = b.z - a.z;
      let d = Math.hypot(dx, dz);
      if (d >= 1.1) continue;
      if (d < 0.01) { dx = 1; dz = 0; d = 1; }
      const k = (1.1 - d) / d / 2;
      this.move(a, -dx * k, -dz * k);
      this.move(b, dx * k, dz * k);
    }
    // suspects keep an arm's length from the hero instead of walking into the camera
    for (const e of people) for (const p of this.players) {
      if (p.pos[1] > 1.5) continue;
      const dx = e.x - p.pos[0], dz = e.z - p.pos[2], d = Math.hypot(dx, dz);
      if (d < 1.4 && d > 0.01) this.move(e, (dx / d) * (1.4 - d), (dz / d) * (1.4 - d));
    }
  }

  private ent(ev: Incident, k: EntKind, x: number, z: number, look: number, s: EntState, hp = 1, heavy = false): Ent {
    const e: Ent = {
      i: this.nextId++, e: ev.id, k, l: look, x, z, h: this.r() * 6.28, s, hp, max: hp, v: 0, heavy,
      t: 0, cool: 1 + this.r(), node: null, prev: null, webMark: -99, target: null, escaped: false, gone: false,
    };
    this.ents.push(e);
    return e;
  }

  /** Incidents appear on a pavement 40–120 m from a player, never on top of anyone. */
  private spawn(forced?: CrimeType) {
    const p = this.players[Math.floor(this.r() * this.players.length)];
    let x = 0, z = 0, found = false;
    for (let k = 0; k < 60 && !found; k++) {
      const a = this.r() * Math.PI * 2, d = 40 + this.r() * 75;
      const n = nearestNode(p.pos[0] + Math.cos(a) * d, p.pos[2] + Math.sin(a) * d);
      // somewhere along the pavement leaving that corner
      x = nodeX(n) + (this.r() < 0.5 ? n.sx * (8 + this.r() * 50) : 0);
      z = x === nodeX(n) ? nodeZ(n) + n.sz * (8 + this.r() * 50) : nodeZ(n);
      // no crimes on the park lawn, where the painted-over streets would put cars on the grass
      found = !(Math.abs(x) < 182 && z > -722 && z < -268) && !blocked(this.city, x, z, 2) && this.players.every((q) => dist(q.pos[0], q.pos[2], x, z) > 28) && dist(p.pos[0], p.pos[2], x, z) < 140;
    }
    if (!found) return;
    let type = forced ?? CRIME_TYPES[Math.floor(this.r() * CRIME_TYPES.length)];
    if (!forced && type === this.lastType) type = CRIME_TYPES[(CRIME_TYPES.indexOf(type) + 1) % CRIME_TYPES.length];
    this.create(type, x, z);
  }

  /** Create a specific incident (also used by tests and QA). */
  create(type: CrimeType, x: number, z: number) {
    this.lastType = type;
    const ev: Incident = { id: this.nextId++, type, phase: "active", x, z, age: 0, closedFor: 0, police: false, policeAt: type === "snatch" ? 7 : 13, contributors: new Set(), quiet: 0 };
    this.events.push(ev);
    const around = (rad: number) => {
      for (let k = 0; k < 20; k++) {
        const px = x + (this.r() - 0.5) * rad * 2, pz = z + (this.r() - 0.5) * rad * 2;
        if (!blocked(this.city, px, pz)) return [px, pz] as const;
      }
      return [x, z] as const;
    };
    const look = () => Math.floor(this.r() * 4);
    if (type === "pickpocket" || type === "snatch") {
      const victim = this.ent(ev, "victim", x, z, Math.floor(this.r() * 12), "idle");
      const thief = this.ent(ev, "criminal", ...around(1.2), look(), "acting", 40);
      thief.t = type === "snatch" ? 2.5 : 6;
      thief.h = Math.atan2(victim.x - thief.x, victim.z - thief.z);
    } else if (type === "robbery") {
      for (let i = 0; i < 3; i++) {
        const c = this.ent(ev, "criminal", ...around(3), [2, 0, 1][i], "acting", i === 0 ? 90 : 55, i === 0);
        c.t = 22 + this.r() * 4;
      }
      this.ent(ev, "victim", ...around(5), Math.floor(this.r() * 12), "alert");
    } else if (type === "disturbance") {
      const n = 3 + Math.floor(this.r() * 2);
      for (let i = 0; i < n; i++) this.ent(ev, "criminal", ...around(3.5), [2, 3, 1, 0][i], "fight", i === 0 ? 100 : 60, i === 0);
    } else {
      const corner = nearestNode(x, z);
      // the parked car sits at the kerb of the street that passes the incident
      const alongZ = Math.abs(x - line(corner.i)) < Math.abs(z - line(corner.j));
      const car = this.ent(ev, "getaway", alongZ ? line(corner.i) + Math.sign(x - line(corner.i)) * 5.4 : x, alongZ ? z : line(corner.j) + Math.sign(z - line(corner.j)) * 5.4, Math.floor(this.r() * 3), "parked", 2);
      car.h = alongZ ? 0 : Math.PI / 2;
      const thief = this.ent(ev, "criminal", alongZ ? car.x + Math.sign(x - car.x) * 1.35 : car.x, alongZ ? car.z : car.z + Math.sign(z - car.z) * 1.35, look(), "acting", 45);
      thief.t = 16;
      thief.h = Math.atan2(car.x - thief.x, car.z - thief.z);
    }
    this.fx.push({ kind: "report", event: ev.id, type, x, z });
    return ev.id;
  }

  private stepEvent(ev: Incident, dt: number) {
    ev.age += dt;
    ev.quiet += dt;
    const mine = this.ents.filter((e) => e.e === ev.id && !e.gone);
    const suspects = mine.filter((e) => e.k === "criminal");
    if (ev.phase === "active") {
      const loose = suspects.filter((e) => ACTIVE.includes(e.s) && !e.escaped);
      const held = suspects.filter((e) => !ACTIVE.includes(e.s));
      if (!loose.length) {
        ev.phase = held.length ? "secured" : "failed";
        this.fx.push({ kind: held.length ? "secured" : "failed", event: ev.id });
        if (held.length) {
          const share = held.length / suspects.length;
          for (const id of ev.contributors) this.fx.push({ kind: "reward", to: id, xp: Math.round(XP[ev.type] * share), event: ev.id, type: ev.type, team: ev.contributors.size });
        } else ev.closedFor = 0;
      } else if (ev.age > DURATION) {
        ev.phase = "failed";
        this.fx.push({ kind: "failed", event: ev.id });
      }
    }
    if (!ev.police && ev.age > ev.policeAt && (ev.phase === "active" || ev.phase === "secured")) this.dispatch(ev);
    if (ev.phase === "secured" && ev.police && suspects.every((e) => e.s === "captured" || e.escaped)) ev.closedFor += dt;
    if (ev.phase === "failed") ev.closedFor += dt;
    // a finished scene is cleared once officers have driven off (or after a timeout)
    const cops = mine.some((e) => e.k === "police" || e.k === "copcar");
    if ((ev.phase === "failed" && (!cops || ev.closedFor > 25) && ev.closedFor > 6) || (ev.closedFor > 9 && !cops) || ev.closedFor > 35 || ev.age > DURATION + 60) {
      if (ev.phase !== "closed") { ev.phase = "closed"; ev.closedFor = 0; }
    }
    if (ev.phase === "closed") {
      ev.closedFor += dt;
      for (const e of mine) e.gone = true;
    }
  }

  private dispatch(ev: Incident) {
    const n = nearestNode(ev.x, ev.z);
    // approach along the horizontal street nearest the scene, from the side away from players
    const street = line(n.j);
    const clear = (x: number) => Math.min(...this.players.map((p) => dist(p.pos[0], p.pos[2], x, street)), 999);
    const a = Math.max(-960, ev.x - 130), b = Math.min(960, ev.x + 130);
    const from = clear(a) > clear(b) ? a : b;
    const dir = Math.sign(ev.x - from) || 1;
    // emergency vehicles run between the two lanes; traffic pulls aside for them
    const car = this.ent(ev, "copcar", from, street + dir * 3.25, 0, "drive");
    car.h = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    car.t = ev.x - dir * 6;
    ev.police = true;
  }

  private stepCopCar(car: Ent, ev: Incident, dt: number) {
    const dir = car.h > 0 ? 1 : -1;
    if (car.s === "drive") {
      const left = (car.t - car.x) * dir;
      car.v = Math.min(19, Math.max(4, left * 0.8));
      car.x += dir * Math.min(Math.max(0, left), car.v * dt);
      if (left < 0.3) {
        car.s = "parked";
        car.v = 0;
        for (let i = 0; i < 2; i++) {
          const o = this.ent(ev, "police", car.x + (i ? 1.6 : -1.6), car.z + Math.sign(ev.z - car.z) * 1.8, i, "walk");
          o.cool = 0.5 + i * 0.4;
        }
      }
    } else if (car.s === "parked") {
      if (!this.ents.some((e) => e.e === ev.id && e.k === "police" && !e.gone)) { car.s = "walk"; car.t = 0; }
    } else {
      car.t += dt;
      car.v = Math.min(14, car.t * 5);
      car.x += dir * car.v * dt;
      if (car.t > 9 || Math.abs(car.x) > 975) car.gone = true;
    }
  }

  private stepPolice(o: Ent, ev: Incident, dt: number) {
    o.cool -= dt;
    const car = this.ents.find((e) => e.e === ev.id && e.k === "copcar" && !e.gone);
    const suspects = this.ents.filter((e) => e.e === ev.id && e.k === "criminal" && !e.gone && e.s !== "captured" && !e.escaped);
    let best: Ent | null = null, bd = 1e9;
    for (const s of suspects) {
      // officers split up: avoid the suspect a colleague is already cuffing
      if (this.ents.some((p) => p !== o && p.k === "police" && p.s === "arrest" && p.target === String(s.i))) continue;
      const d = dist(o.x, o.z, s.x, s.z) + (ACTIVE.includes(s.s) ? 0 : 3);
      if (d < bd) { bd = d; best = s; }
    }
    if (o.s === "arrest") {
      o.t -= dt;
      const s = suspects.find((x) => String(x.i) === o.target);
      if (!s || ACTIVE.includes(s.s)) o.s = "walk";
      else if (o.t <= 0) { this.set(s, "captured"); o.s = "walk"; o.target = null; }
      return;
    }
    if (!best || ev.phase === "failed") {
      if (!car) { o.gone = true; return; }
      if (dist(o.x, o.z, car.x, car.z) < 2.6) o.gone = true;
      else this.goto(o, car.x, car.z, 1.8, dt);
      return;
    }
    const d = dist(o.x, o.z, best.x, best.z);
    if (d > 1.5) {
      this.goto(o, best.x, best.z, ACTIVE.includes(best.s) ? 5.3 : 2.6, dt);
    } else if (!ACTIVE.includes(best.s)) {
      o.s = "arrest";
      o.t = 2.6;
      o.v = 0;
      o.target = String(best.i);
      o.h = Math.atan2(best.x - o.x, best.z - o.z);
    } else {
      o.v = 0;
      o.h = Math.atan2(best.x - o.x, best.z - o.z);
      o.s = "fight";
      if (o.cool <= 0) {
        o.cool = 1.6;
        best.hp -= 12;
        if (best.hp <= 0) this.set(best, "down");
        else this.set(best, "stagger", 0.8);
      }
    }
  }

  private stepGetaway(car: Ent, ev: Incident, dt: number) {
    if (car.s === "drive") {
      car.v = Math.min(13, car.v + dt * 4);
      car.x += Math.sin(car.h) * car.v * dt;
      car.z += Math.cos(car.h) * car.v * dt;
      if (dist(car.x, car.z, ev.x, ev.z) > 230 || Math.abs(car.x) > 975 || Math.abs(car.z) > 975) {
        car.gone = true;
        for (const c of this.ents) if (c.e === ev.id && c.k === "criminal" && c.s === "drive") { c.escaped = true; c.gone = true; }
        if (!this.ents.some((c) => c.e === ev.id && c.k === "criminal" && !c.gone)) {
          ev.phase = "failed";
          this.fx.push({ kind: "failed", event: ev.id });
        }
      }
    }
  }

  private stopCar(car: Ent) {
    car.s = "parked";
    car.v = 0;
    for (const c of this.ents) if (c.e === car.e && c.k === "criminal" && c.s === "drive") {
      c.x = car.x + Math.cos(car.h) * 1.7;
      c.z = car.z - Math.sin(car.h) * 1.7;
      this.set(c, "stagger", 2);
    }
  }

  private nearestPlayer(e: Ent) {
    let best: PlayerRef | null = null, bd = 1e9;
    for (const p of this.players) {
      const d = dist(e.x, e.z, p.pos[0], p.pos[2]) + Math.max(0, p.pos[1] - 2) * 1.5;
      if (d < bd) { bd = d; best = p; }
    }
    return { p: best, d: bd };
  }

  private stepCriminal(c: Ent, ev: Incident, dt: number) {
    c.cool -= dt;
    c.t -= dt;
    if (ev.phase === "failed") {
      if (ACTIVE.includes(c.s) && c.s !== "drive") this.flee(c, ev, dt);
      return;
    }
    const { p, d } = this.nearestPlayer(c);
    switch (c.s) {
      case "acting": {
        if (d < (ev.type === "disturbance" ? 20 : 12) && p) {
          c.s = ev.type === "robbery" ? "fight" : "alert";
          c.t = 0.5;
          break;
        }
        if (c.t > 0) break;
        const car = this.ents.find((e) => e.e === ev.id && e.k === "getaway" && !e.gone);
        if (car && car.hp > 0) {
          c.s = "drive";
          car.s = "drive";
          c.x = car.x; c.z = car.z;
        } else {
          c.s = "alert";
          c.t = 0.8;
          const victim = this.ents.find((e) => e.e === ev.id && e.k === "victim");
          if (victim) victim.s = "alert";
        }
        break;
      }
      case "drive": {
        const car = this.ents.find((e) => e.e === ev.id && e.k === "getaway");
        if (car) { c.x = car.x; c.z = car.z; }
        break;
      }
      case "alert":
        if (p) c.h = Math.atan2(p.pos[0] - c.x, p.pos[2] - c.z);
        if (c.t <= 0) c.s = "flee";
        break;
      case "flee":
        this.flee(c, ev, dt);
        break;
      case "stagger":
        if (c.t <= 0) c.s = ev.type === "disturbance" || ev.type === "robbery" || d < 3 ? "fight" : "flee";
        break;
      case "fight": {
        if (!p || d > 26) {
          if (ev.type !== "disturbance" || ev.age > 60) c.s = "flee";
          else c.v = 0;
          break;
        }
        c.h = Math.atan2(p.pos[0] - c.x, p.pos[2] - c.z);
        const crowding = this.ents.some((o) => o !== c && o.e === c.e && o.k === "criminal" && o.s === "windup");
        if (d > 1.55 && d < 18) this.goto(c, p.pos[0], p.pos[2], c.heavy ? 2.8 : 3.6, dt, "fight");
        else {
          c.v = 0;
          if (d < 2 && p.pos[1] < 1.6 && c.cool <= 0 && !crowding) {
            c.s = "windup";
            c.t = c.heavy ? 0.85 : 0.65;
            c.target = p.id;
          }
        }
        break;
      }
      case "windup":
        c.v = 0;
        if (c.t <= 0) {
          c.s = "attack";
          c.t = 0.35;
          c.cool = 1.8 + this.r() * 1.4;
          const victim = this.players.find((q) => q.id === c.target);
          if (victim && dist(c.x, c.z, victim.pos[0], victim.pos[2]) < 2.4 && victim.pos[1] < 2) {
            this.hurt(victim.id, c.heavy ? 26 : 15, c.i);
          }
        }
        break;
      case "attack":
        if (c.t <= 0) c.s = "fight";
        break;
    }
  }

  /** Run along the pavements, choosing the corner farthest from pursuers. */
  private flee(c: Ent, ev: Incident, dt: number) {
    if (!c.node) c.node = nearestNode(c.x, c.z);
    let tx = nodeX(c.node), tz = nodeZ(c.node);
    if (dist(c.x, c.z, tx, tz) < 1.2) {
      const threats: [number, number][] = this.players.map((p) => [p.pos[0], p.pos[2]]);
      for (const e of this.ents) if (e.e === c.e && e.k === "police") threats.push([e.x, e.z]);
      const options = neighbors(c.node).filter((n) => !c.prev || n.i !== c.prev.i || n.j !== c.prev.j || n.sx !== c.prev.sx || n.sz !== c.prev.sz);
      const score = (n: Node) => Math.min(...threats.map(([x, z]) => dist(x, z, nodeX(n), nodeZ(n))), 200) + dist(ev.x, ev.z, nodeX(n), nodeZ(n)) * 0.6 + this.r() * 8;
      const next = options.map((n) => [n, score(n)] as const).sort((a, b) => b[1] - a[1])[0]?.[0];
      c.prev = c.node;
      if (next) c.node = next;
      tx = nodeX(c.node);
      tz = nodeZ(c.node);
    }
    this.goto(c, tx, tz, c.heavy ? 4.6 : 5.6, dt, "flee");
    if (dist(c.x, c.z, ev.x, ev.z) > 170) { c.escaped = true; c.gone = true; }
  }

  private goto(e: Ent, x: number, z: number, speed: number, dt: number, state: EntState = "walk") {
    const dx = x - e.x, dz = z - e.z, d = Math.hypot(dx, dz) || 1;
    const step = Math.min(d, speed * dt);
    e.s = state;
    e.h = Math.atan2(dx, dz);
    e.v = speed;
    if (!this.move(e, (dx / d) * step, (dz / d) * step)) e.node = null;
  }

  /** Axis-separated movement so agents slide along facades instead of entering them. */
  private move(e: Ent, dx: number, dz: number) {
    let moved = false;
    if (!blocked(this.city, e.x + dx, e.z)) { e.x += dx; moved = true; }
    if (!blocked(this.city, e.x, e.z + dz)) { e.z += dz; moved = true; }
    return moved;
  }
}
