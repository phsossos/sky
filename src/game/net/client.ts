import type { CityFx, CityState } from "@/shared/incidents";
import { playerKey } from "../progress";
import type { Profile } from "@/shared/rpg/defs";
import type { WorldView } from "@/shared/rpg/types";
import type { ClientMsg, PlayerInfo, RoomSummary, ServerMsg, SuitId, Vec3T } from "@/shared/protocol";

export type NetStatus = "offline" | "connecting" | "connected" | "reconnecting";

export interface NetState {
  status: NetStatus;
  mode: "ws" | "http";
  id: string | null;
  room: string | null;
  isPublic: boolean;
  /** a private authoritative room used for single-player */
  solo: boolean;
  players: PlayerInfo[];
  rooms: RoomSummary[];
  ping: number;
}

export interface NetEvents {
  change: () => void;
  joined: (spawn: Vec3T) => void;
  correct: (p: Vec3T) => void;
  notice: (kind: "player_join" | "player_leave" | "error", detail: string) => void;
  city?: (city: CityState, composure: number, xp: number) => void;
  fx?: (fx: CityFx[]) => void;
  world?: (world: WorldView) => void;
  profile?: (profile: Profile, saved: string) => void;
}

// `process` only exists when a bundler substitutes it (Next, the Netlify config)
function env(read: () => string | undefined, fallback: string) {
  try {
    return read() ?? "";
  } catch {
    return fallback;
  }
}
const noRelay = () => env(() => process.env.NEXT_PUBLIC_NO_RELAY, "1");

function sameOriginWebSocketUrl() {
  if (typeof window === "undefined") return "";
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws`;
}

/** Prefer an explicit override; otherwise connect to this Render service's own /ws endpoint. */
export const defaultWsUrl = () => env(() => process.env.NEXT_PUBLIC_WS_URL, "") || sameOriginWebSocketUrl();

/** WebSocket when a server URL is configured, otherwise the same protocol over HTTP polling. */
export class NetClient {
  state: NetState = { status: "offline", mode: "http", id: null, room: null, isPublic: false, solo: false, players: [], rooms: [], ping: 0 };
  /** snapshot history per remote player, for interpolation */
  history = new Map<string, { at: number; p: PlayerInfo }[]>();
  private ws: WebSocket | null = null;
  private token: string | undefined;
  private queue: ClientMsg[] = [];
  private stopped = true;
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private url = "";
  private name = "";
  private suit: SuitId = "tidewater";
  private generation = 0;

  constructor(private events: NetEvents) {}

  /** is there any server to talk to at all? */
  available(url = "") {
    return !!(url || defaultWsUrl()) || !noRelay();
  }

  connect(name: string, suit: SuitId, url = "") {
    this.close();
    this.name = name;
    this.suit = suit;
    this.url = url || defaultWsUrl();
    // static hosts have no /api/mp relay, so a server URL is mandatory there
    if (!this.url && noRelay()) {
      this.state = { ...this.state, status: "offline" };
      this.events.notice("error", "needServer");
      this.events.change();
      return;
    }
    this.stopped = false;
    this.token = undefined;
    this.state = { ...this.state, mode: this.url ? "ws" : "http", status: "connecting" };
    this.events.change();
    if (this.url) this.openSocket();
    else void this.poll(++this.generation);
    this.pingTimer = setInterval(() => this.send({ t: "ping", ts: performance.now() }), 2000);
  }

  private hello(): ClientMsg {
    return { t: "hello", name: this.name, suit: this.suit, token: this.token, key: playerKey() };
  }

  private openSocket() {
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      ws.send(JSON.stringify(this.hello()));
      for (const m of this.queue.splice(0)) ws.send(JSON.stringify(m));
    };
    ws.onmessage = (e) => this.receive(JSON.parse(String(e.data)) as ServerMsg);
    ws.onclose = () => {
      if (this.ws === ws && !this.stopped) this.scheduleReconnect();
    };
  }

  private scheduleReconnect() {
    this.state.status = "reconnecting";
    this.events.change();
    const delay = Math.min(8000, 500 * 2 ** this.retry++);
    this.timer = setTimeout(() => this.openSocket(), delay);
  }

  private async poll(gen: number) {
    let id: string | null = null;
    let needHello = true;
    while (!this.stopped && gen === this.generation) {
      const started = performance.now();
      const pending = this.queue.splice(0, 15);
      const messages = needHello ? [this.hello(), ...pending] : pending;
      try {
        const res = await fetch("/api/mp", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id, token: this.token, messages }),
          signal: AbortSignal.timeout(6000),
        });
        if (res.status === 409) {
          needHello = true;
          id = null;
          continue;
        }
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { id: string; messages: ServerMsg[] };
        if (gen !== this.generation) return;
        id = body.id;
        needHello = false;
        this.retry = 0;
        if (this.state.status === "reconnecting") this.state.status = "connected";
        for (const m of body.messages) this.receive(m);
      } catch {
        if (gen !== this.generation) return;
        needHello = true;
        this.state.status = "reconnecting";
        this.events.change();
        this.queue = [...pending.filter((m) => m.t !== "state"), ...this.queue];
        await new Promise((r) => setTimeout(r, Math.min(5000, 500 * 2 ** this.retry++)));
      }
      await new Promise((r) => setTimeout(r, Math.max(10, 90 - (performance.now() - started))));
    }
  }

  send(m: ClientMsg) {
    if (this.stopped) return;
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m));
    else if (m.t !== "ping" || this.state.mode === "http") {
      if (m.t === "state") this.queue = this.queue.filter((q) => q.t !== "state");
      this.queue.push(m);
      if (this.queue.length > 32) this.queue.shift();
    }
  }

  private receive(m: ServerMsg) {
    const s = this.state;
    switch (m.t) {
      case "welcome":
        // a different id means the server restarted: the old room no longer exists
        if (s.id && s.id !== m.id && s.room) {
          s.room = null;
          s.players = [];
          if (s.solo) this.send({ t: "solo" });
        }
        this.token = m.token;
        s.id = m.id;
        s.status = "connected";
        break;
      case "city":
        this.events.city?.(m.city, m.composure, m.xp);
        return;
      case "world":
        this.events.world?.(m.world);
        return;
      case "profile":
        this.events.profile?.(m.profile, m.saved);
        return;
      case "fx":
        this.events.fx?.(m.fx);
        return;
      case "joined":
        s.room = m.code;
        s.isPublic = m.public;
        s.solo = m.solo;
        s.players = m.players;
        this.history.clear();
        this.record(m.players);
        this.events.joined(m.spawn);
        break;
      case "left":
        s.room = null;
        s.players = [];
        this.history.clear();
        break;
      case "player_join":
        s.players = [...s.players.filter((p) => p.id !== m.player.id), m.player];
        this.events.notice("player_join", m.player.name);
        break;
      case "player_leave": {
        const p = s.players.find((q) => q.id === m.id);
        s.players = s.players.filter((q) => q.id !== m.id);
        this.history.delete(m.id);
        if (p) this.events.notice("player_leave", p.name);
        break;
      }
      case "snapshot":
        s.players = m.players;
        this.record(m.players);
        return;
      case "correct":
        this.events.correct(m.p);
        return;
      case "rooms":
        s.rooms = m.rooms;
        break;
      case "error":
        this.events.notice("error", m.code);
        break;
      case "pong":
        if (m.ts > 0) s.ping = Math.round(performance.now() - m.ts);
        break;
    }
    this.events.change();
  }

  private record(players: PlayerInfo[]) {
    const at = performance.now();
    for (const p of players) {
      if (p.id === this.state.id) continue;
      let h = this.history.get(p.id);
      if (!h) this.history.set(p.id, (h = []));
      h.push({ at, p });
      if (h.length > 20) h.shift();
    }
  }

  /** Interpolated remote state, rendered slightly in the past. */
  sample(id: string, delay = this.state.mode === "ws" ? 120 : 250) {
    const h = this.history.get(id);
    if (!h?.length) return null;
    const t = performance.now() - delay;
    for (let i = h.length - 1; i > 0; i--) {
      const a = h[i - 1], b = h[i];
      if (a.at <= t && t <= b.at) {
        const k = (t - a.at) / (b.at - a.at || 1);
        const p = a.p.p.map((v, j) => v + (b.p.p[j] - v) * k) as Vec3T;
        const dy = Math.atan2(Math.sin(b.p.yaw - a.p.yaw), Math.cos(b.p.yaw - a.p.yaw));
        return { ...b.p, p, yaw: a.p.yaw + dy * k };
      }
    }
    return t > h[h.length - 1].at ? h[h.length - 1].p : h[0].p;
  }

  close() {
    if (this.state.room && this.ws?.readyState === 1) this.ws.send(JSON.stringify({ t: "leave" }));
    else if (this.state.room && this.state.mode === "http" && this.state.id)
      void fetch("/api/mp", { method: "POST", keepalive: true, body: JSON.stringify({ id: this.state.id, token: this.token, messages: [{ t: "leave" }] }) }).catch(() => {});
    this.stopped = true;
    this.generation++;
    if (this.timer) clearTimeout(this.timer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.ws?.close();
    this.ws = null;
    this.queue = [];
    this.history.clear();
    this.state = { ...this.state, status: "offline", id: null, room: null, players: [] };
  }
}
