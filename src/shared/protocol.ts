export const MOVE_STATES = [
  "idle", "walk", "sprint", "jump", "fall", "land", "swing", "wall", "wallrun", "zip", "punch", "trick", "perch",
] as const;
export type MoveState = (typeof MOVE_STATES)[number];
export type Vec3T = [number, number, number];
import type { ActionKind, CityFx, CityState } from "./incidents";

export const SUIT_IDS = ["tidewater", "nightshade", "solar", "verdant"] as const;
export type SuitId = (typeof SUIT_IDS)[number];

export interface PlayerPose {
  p: Vec3T;
  v: Vec3T;
  yaw: number;
  pitch: number;
  st: MoveState;
  anchor: Vec3T | null;
  hand: 0 | 1;
}

export interface PlayerInfo extends PlayerPose {
  id: string;
  name: string;
  suit: SuitId;
  away: boolean;
}

export interface RoomSummary {
  code: string;
  players: number;
  max: number;
}

export type ClientMsg =
  | { t: "hello"; name: string; suit: SuitId; token?: string }
  | { t: "create"; public: boolean }
  | { t: "join"; code: string }
  | { t: "list" }
  | { t: "leave" }
  | { t: "suit"; suit: SuitId }
  | ({ t: "state" } & PlayerPose)
  | { t: "act"; kind: ActionKind; target?: number }
  | { t: "ping"; ts: number };

export type ServerMsg =
  | { t: "welcome"; id: string; token: string }
  | { t: "joined"; code: string; public: boolean; players: PlayerInfo[]; spawn: Vec3T }
  | { t: "left" }
  | { t: "player_join"; player: PlayerInfo }
  | { t: "player_leave"; id: string }
  | { t: "snapshot"; time: number; players: PlayerInfo[] }
  | { t: "correct"; p: Vec3T }
  | { t: "city"; city: CityState; composure: number; xp: number }
  | { t: "fx"; fx: CityFx[] }
  | { t: "rooms"; rooms: RoomSummary[] }
  | { t: "error"; code: "no_room" | "room_full" | "bad_message" | "server_full" }
  | { t: "pong"; ts: number };
