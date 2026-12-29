import { MOVE_STATES, SUIT_IDS, type ClientMsg, type PlayerInfo, type ServerMsg, type SuitId, type Vec3T } from "./protocol";

export const MAX_PLAYERS = 12;
export const MAX_ROOMS = 100;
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
}

interface Room {
  code: string;
  public: boolean;
  members: Set<string>;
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

  constructor(private now: () => number = Date.now) {}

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
      info: {
        id, name: cleanName(m.name), suit: cleanSuit(m.suit), away: false,
        p: [...SPAWN], v: [0, 0, 0], yaw: 0, pitch: 0, st: "idle", anchor: null, hand: 1,
      },
    };
    this.sessions.set(id, s);
    send({ t: "welcome", id, token: s.token });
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
            .filter((r) => r.public)
            .slice(0, 30)
            .map((r) => ({ code: r.code, players: r.members.size, max: MAX_PLAYERS })),
        });
      case "create": {
        if (this.rooms.size >= MAX_ROOMS) return this.to(s, { t: "error", code: "server_full" });
        this.leave(s);
        let code = rnd(5);
        while (this.rooms.has(code)) code = rnd(5);
        const room: Room = { code, public: !!m.public, members: new Set() };
        this.rooms.set(code, room);
        return this.enter(s, room);
      }
      case "join": {
        const room = this.rooms.get(String(m.code).toUpperCase().trim());
        if (!room) return this.to(s, { t: "error", code: "no_room" });
        if (s.room === room.code) return this.sendJoined(s, room);
        if (room.members.size >= MAX_PLAYERS) return this.to(s, { t: "error", code: "room_full" });
        this.leave(s);
        return this.enter(s, room);
      }
      case "leave":
        this.leave(s);
        return this.to(s, { t: "left" });
      case "suit":
        s.info.suit = cleanSuit(m.suit);
        return;
      case "state":
        return this.applyState(s, m, now);
      default:
        return this.to(s, { t: "error", code: "bad_message" });
    }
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
      players: [...room.members].map((i) => this.sessions.get(i)!.info),
      spawn: s.info.p,
    });
  }

  private leave(s: Session) {
    if (!s.room) return;
    const room = this.rooms.get(s.room);
    s.room = null;
    if (!room) return;
    room.members.delete(s.id);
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
    }
  }

  stats() {
    return { rooms: this.rooms.size, players: this.sessions.size };
  }
}
