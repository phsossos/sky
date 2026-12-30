import { newProfile, respec, sanitize, unlock, upgradeStat } from "./rpg/profile";
import type { Profile } from "./rpg/defs";
import { MemoryStore, playerIdFor, type ProgressStore } from "./rpg/store";
import { EVENT_KINDS } from "./rpg/types";
import { GameWorld, WORLD_ACTIONS } from "./rpg/world";
import { MOVE_STATES, SUIT_IDS, type ClientMsg, type PlayerInfo, type ServerMsg, type SuitId, type Vec3T } from "./protocol";

export const MAX_PLAYERS = 12;
/** every single player also occupies a (tiny, private) room */
export const MAX_ROOMS = 250;
export const RESUME_MS = 20_000;
export const MAX_SPEED = 110;
const BOUND = 1300;

interface Session {
  id: string;
  token: string;
  info: PlayerInfo;
  room: string | null;
  lastSeen: number;
  lastState: number;
  awaySince: number | null;
  send: ((m: ServerMsg) => void) | null;
  budget: number;
  budgetAt: number;
  /** persistent identity (hash of the client's secret key); null for guests */
  pid: string | null;
  account: Account | null;
  rallyAt: number;
}

/** One profile per identity, shared by all of its sessions so writes never race. */
interface Account {
  profile: Profile;
  name: string;
  dirty: boolean;
}

interface Room {
  code: string;
  public: boolean;
  members: Set<string>;
  world: GameWorld;
  solo: boolean;
  paused: boolean;
  lastStep: number;
  ticks: number;
}

const rnd = (n: number, abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789") => {
  const b = new Uint32Array(n);
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, (x) => abc[x % abc.length]).join("");
};

const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const vec = (x: unknown): x is Vec3T => Array.isArray(x) && x.length === 3 && x.every(num);
const cleanName = (s: unknown) =>
  (typeof s === "string" ? s : "").replace(/[^\p{L}\p{N} _.-]/gu, "").trim().slice(0, 18) || "Kite";
const cleanSuit = (s: unknown): SuitId => (SUIT_IDS.includes(s as SuitId) ? (s as SuitId) : "tidewater");

export const SPAWN: Vec3T = [0, 62, 40];

/** Transport-agnostic authoritative room server. */
export class RoomHub {
  private sessions = new Map<string, Session>();
  private rooms = new Map<string, Room>();

  private accounts = new Map<string, Account>();
  private loading = new Map<string, Promise<Account>>();
  private saveAt = 0;

  constructor(private now: () => number = Date.now, private store: ProgressStore = new MemoryStore(), private firstEventAfter?: number) {}

  private async attach(s: Session, key: unknown) {
    // guests (no key) keep progress only for the session
    if (typeof key !== "string" || !/^[a-f0-9]{32,64}$/.test(key)) {
      s.account = { profile: newProfile(), name: s.info.name, dirty: false };
      return this.sendProfile(s);
    }
    try {
      const pid = await playerIdFor(key);
      let account = this.accounts.get(pid);
      if (!account) {
        let pending = this.loading.get(pid);
        if (!pending) {
          pending = this.store.load(pid).then((raw) => {
            const a: Account = { profile: sanitize(raw), name: s.info.name, dirty: false };
            this.accounts.set(pid, a);
            this.loading.delete(pid);
            return a;
          });
          this.loading.set(pid, pending);
        }
        account = await pending;
      }
      s.pid = pid;
      s.account = account;
      account.name = s.info.name;
    } catch (err) {
      // a database outage must not stop play; progress is simply not stored
      console.error("progress load failed", err instanceof Error ? err.message : err);
      this.loading.clear();
      s.account = { profile: newProfile(), name: s.info.name, dirty: false };
    }
    this.sendProfile(s);
  }

  private sendProfile(s: Session) {
    if (s.account) this.to(s, { t: "profile", profile: s.account.profile, saved: s.pid ? this.store.kind : "session" });
  }

  /** Write every changed profile. */
  async flushProfiles() {
    const writes: Promise<void>[] = [];
    for (const [pid, a] of this.accounts) {
      if (!a.dirty) continue;
      a.dirty = false;
      writes.push(this.store.save(pid, a.name, a.profile).catch((err) => {
        a.dirty = true;
        console.error("progress save failed", err instanceof Error ? err.message : err);
      }));
    }
    await Promise.all(writes);
    // forget identities nobody is using once they are safely stored
    for (const [pid, a] of this.accounts) if (!a.dirty && ![...this.sessions.values()].some((s) => s.pid === pid)) this.accounts.delete(pid);
  }

  /** Handle the first message of a connection; returns the session id. */
  connect(msg: unknown, send: (m: ServerMsg) => void): string | null {
    const m = msg as Extract<ClientMsg, { t: "hello" }>;
    if (!m || m.t !== "hello") return null;
    const now = this.now();
    if (typeof m.token === "string") {
      for (const s of this.sessions.values()) {
        if (s.token !== m.token) continue;
        s.send = send;
        s.awaySince = null;
        s.lastSeen = now;
        s.lastState = now;
        s.info.away = false;
        send({ t: "welcome", id: s.id, token: s.token });
        const room = s.room ? this.rooms.get(s.room) : undefined;
        if (room) this.sendJoined(s, room);
        this.sendProfile(s);
        return s.id;
      }
    }
    if (this.sessions.size >= MAX_ROOMS * MAX_PLAYERS) {
      send({ t: "error", code: "server_full" });
      return null;
    }
    const id = rnd(8);
    const s: Session = {
      id,
      token: rnd(32),
      room: null,
      lastSeen: now,
      lastState: now,
      awaySince: null,
      send,
      budget: 60,
      budgetAt: now,
      pid: null,
      account: null,
      rallyAt: 0,
      info: {
        id, name: cleanName(m.name), suit: cleanSuit(m.suit), away: false,
        p: [...SPAWN], v: [0, 0, 0], yaw: 0, pitch: 0, st: "idle", anchor: null, hand: 1,
      },
    };
    this.sessions.set(id, s);
    send({ t: "welcome", id, token: s.token });
    void this.attach(s, m.key);
    return id;
  }

  has(id: string, token: string) {
    return this.sessions.get(id)?.token === token;
  }

  handle(id: string, raw: unknown) {
    const s = this.sessions.get(id);
    if (!s) return;
    const now = this.now();
    s.lastSeen = now;
    // token bucket: 40 msgs/s sustained, 80 burst
    s.budget = Math.min(80, s.budget + ((now - s.budgetAt) / 1000) * 40);
    s.budgetAt = now;
    if (s.budget < 1) return;
    s.budget -= 1;

    const m = raw as ClientMsg;
    if (!m || typeof m !== "object") return this.to(s, { t: "error", code: "bad_message" });
    switch (m.t) {
      case "ping":
        return this.to(s, { t: "pong", ts: num(m.ts) ? m.ts : 0 });
      case "list":
        return this.to(s, {
          t: "rooms",
          rooms: [...this.rooms.values()]
            .filter((r) => r.public && !r.solo)
            .slice(0, 30)
            .map((r) => ({ code: r.code, players: r.members.size, max: MAX_PLAYERS })),
        });
      case "create":
        if (this.rooms.size >= MAX_ROOMS) return this.to(s, { t: "error", code: "server_full" });
        this.leave(s);
        return this.enter(s, this.open(!!m.public, false));
      case "solo": {
        const current = s.room ? this.rooms.get(s.room) : undefined;
        if (current?.solo) return this.sendJoined(s, current);
        if (this.rooms.size >= MAX_ROOMS) return this.to(s, { t: "error", code: "server_full" });
        this.leave(s);
        return this.enter(s, this.open(false, true));
      }
      case "pause": {
        const room = s.room ? this.rooms.get(s.room) : undefined;
        if (room?.solo) room.paused = !!m.on;
        return;
      }
      case "unlock":
      case "stat":
      case "respec": {
        if (!s.account) return;
        const p = s.account.profile;
        const ok = m.t === "unlock" ? unlock(p, m.skill) === null : m.t === "stat" ? upgradeStat(p, m.stat) : m.what === "skills" || m.what === "stats" ? (respec(p, m.what), true) : false;
        if (ok) s.account.dirty = true;
        return this.sendProfile(s);
      }
      case "event": {
        const room = s.room ? this.rooms.get(s.room) : undefined;
        if (!room || !EVENT_KINDS.includes(m.kind)) return this.to(s, { t: "error", code: "bad_message" });
        if (room.world.requestEvent(m.kind)) this.flush(room);
        return;
      }
      case "rally": {
        // server-chosen travel to the running event: the client cannot pick the destination
        const room = s.room ? this.rooms.get(s.room) : undefined;
        const view = room?.world.view();
        if (!view?.kind || view.phase === "idle" || now - s.rallyAt < 8000) return;
        s.rallyAt = now;
        s.info.p = [view.x + (this.rooms.size % 3) * 2, 28, view.z + 42];
        s.lastState = now;
        return this.to(s, { t: "correct", p: s.info.p });
      }
      case "join": {
        const room = this.rooms.get(String(m.code).toUpperCase().trim());
        if (!room || (room.solo && s.room !== room.code)) return this.to(s, { t: "error", code: "no_room" });
        if (s.room === room.code) return this.sendJoined(s, room);
        if (room.members.size >= MAX_PLAYERS) return this.to(s, { t: "error", code: "room_full" });
        this.leave(s);
        return this.enter(s, room);
      }
      case "leave":
        this.leave(s);
        return this.to(s, { t: "left" });
      case "act": {
        const room = s.room ? this.rooms.get(s.room) : undefined;
        if (!room || !WORLD_ACTIONS.includes(m.kind)) return this.to(s, { t: "error", code: "bad_message" });
        // positions come from the server's own validated record, never from the action message
        if (room.world.act(s.id, m.kind, num(m.target) ? m.target : undefined)) this.flush(room);
        return;
      }
      case "suit":
        s.info.suit = cleanSuit(m.suit);
        return;
      case "state":
        return this.applyState(s, m, now);
      default:
        return this.to(s, { t: "error", code: "bad_message" });
    }
  }

  private open(isPublic: boolean, solo: boolean): Room {
    let code = rnd(5);
    while (this.rooms.has(code)) code = rnd(5);
    const seed = 1 + (globalThis.crypto.getRandomValues(new Uint32Array(1))[0] % 100000);
    const world = new GameWorld(seed, {
      profile: (id) => this.sessions.get(id)?.account?.profile ?? null,
      changed: (id) => {
        const s = this.sessions.get(id);
        if (!s?.account) return;
        s.account.dirty = true;
        this.sendProfile(s);
      },
      now: () => this.now(),
    }, `${code}${rnd(8)}`, this.firstEventAfter);
    const room: Room = { code, public: isPublic, solo, paused: false, members: new Set(), world, lastStep: this.now(), ticks: 0 };
    this.rooms.set(code, room);
    return room;
  }

  private applyState(s: Session, m: Extract<ClientMsg, { t: "state" }>, now: number) {
    if (!vec(m.p) || !vec(m.v) || !num(m.yaw) || !num(m.pitch) || !MOVE_STATES.includes(m.st)) {
      return this.to(s, { t: "error", code: "bad_message" });
    }
    const dt = Math.min(2, Math.max(0.02, (now - s.lastState) / 1000));
    const [x, y, z] = m.p;
    const moved = Math.hypot(x - s.info.p[0], y - s.info.p[1], z - s.info.p[2]);
    const inBounds = Math.abs(x) <= BOUND && Math.abs(z) <= BOUND && y >= -10 && y <= 800;
    // Respawning at the spawn point is the one legal teleport.
    const respawn = Math.hypot(x - SPAWN[0], y - SPAWN[1], z - SPAWN[2]) < 3;
    s.lastState = now;
    if (!inBounds || (!respawn && moved > MAX_SPEED * dt + 8)) {
      return this.to(s, { t: "correct", p: s.info.p });
    }
    Object.assign(s.info, {
      p: m.p,
      v: m.v,
      yaw: m.yaw,
      pitch: Math.max(-1.6, Math.min(1.6, m.pitch)),
      st: m.st,
      anchor: vec(m.anchor) ? m.anchor : null,
      hand: m.hand === 0 ? 0 : 1,
    });
  }

  private enter(s: Session, room: Room) {
    const offset = room.members.size;
    s.info.p = [SPAWN[0] + (offset % 4) * 2 - 3, SPAWN[1], SPAWN[2] + Math.floor(offset / 4) * 2];
    s.info.v = [0, 0, 0];
    s.info.anchor = null;
    s.lastState = this.now();
    room.members.add(s.id);
    s.room = room.code;
    this.sendJoined(s, room);
    this.broadcast(room, { t: "player_join", player: s.info }, s.id);
  }

  private sendJoined(s: Session, room: Room) {
    this.to(s, {
      t: "joined",
      code: room.code,
      public: room.public,
      solo: room.solo,
      players: [...room.members].map((i) => this.sessions.get(i)!.info),
      spawn: s.info.p,
    });
    this.sendCity(s, room);
  }

  private leave(s: Session) {
    if (!s.room) return;
    const room = this.rooms.get(s.room);
    s.room = null;
    if (!room) return;
    room.members.delete(s.id);
    room.world.drop(s.id);
    this.broadcast(room, { t: "player_leave", id: s.id });
    if (room.members.size === 0) this.rooms.delete(room.code);
  }

  private to(s: Session, m: ServerMsg) {
    s.send?.(m);
  }

  private broadcast(room: Room, m: ServerMsg, except?: string) {
    for (const i of room.members) {
      const s = this.sessions.get(i);
      if (s && i !== except) this.to(s, m);
    }
  }

  private sendCity(s: Session, room: Room) {
    this.to(s, { t: "city", city: room.world.city.view(), composure: Math.round(room.world.city.composure(s.id)), xp: s.account?.profile.total ?? 0 });
    this.to(s, { t: "world", world: room.world.view() });
  }

  /** Deliver combat results and rewards exactly once. */
  private flush(room: Room) {
    const fx = room.world.drain();
    if (!fx.length) return;
    this.broadcast(room, { t: "fx", fx });
  }

  /** Socket dropped: keep the slot for RESUME_MS so the client can resume. */
  disconnect(id: string) {
    const s = this.sessions.get(id);
    if (!s) return;
    s.send = null;
    s.awaySince = this.now();
    s.info.away = true;
    s.info.anchor = null;
    s.info.v = [0, 0, 0];
  }

  /** Server tick: expire dead sessions and push snapshots. */
  tick(idleMs = 15_000) {
    const now = this.now();
    if (now - this.saveAt > 2000) {
      this.saveAt = now;
      void this.flushProfiles();
    }
    for (const s of [...this.sessions.values()]) {
      if (s.awaySince === null && now - s.lastSeen > idleMs) this.disconnect(s.id);
      if (s.awaySince !== null && now - s.awaySince > RESUME_MS) {
        this.leave(s);
        this.sessions.delete(s.id);
      }
    }
    for (const room of this.rooms.values()) {
      const players = [...room.members].map((i) => this.sessions.get(i)!.info);
      this.broadcast(room, { t: "snapshot", time: now, players });
      const dt = Math.min(0.25, Math.max(0, (now - room.lastStep) / 1000));
      room.lastStep = now;
      // away players are neither targets nor spawn anchors
      if (!room.paused) room.world.step(dt, players.filter((p) => !p.away).map((p) => ({ id: p.id, pos: p.p, yaw: p.yaw })));
      this.flush(room);
      if (++room.ticks % 2 === 0) for (const i of room.members) {
        const s = this.sessions.get(i);
        if (s) this.sendCity(s, room);
      }
    }
  }

  stats() {
    return { rooms: this.rooms.size, players: this.sessions.size };
  }
}
