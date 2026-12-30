/** Wire types for major events (invasions and boss encounters). */

export const EVENT_KINDS = ["invasion", "architect", "reaver", "siege"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export type EventPhase = "idle" | "warning" | "approaching" | "active" | "boss" | "victory" | "defeat";

export type AlienKind = "scout" | "infantry" | "heavy" | "drone" | "commander";
export type BossId = "architect" | "reaver" | "overlord" | "siege";

export type EnemyState = "arrive" | "move" | "windup" | "attack" | "recover" | "stagger" | "webbed" | "down";
export interface EnemyView {
  i: number; k: AlienKind; x: number; y: number; z: number; h: number; s: EnemyState; hp: number;
}

export type BossState = "intro" | "move" | "telegraph" | "attack" | "recover" | "vulnerable" | "phasing" | "defeated";
export interface BossView {
  i: number; id: BossId; x: number; y: number; z: number; h: number;
  hp: number; max: number; stage: number; stages: number;
  state: BossState; attack: string; t: number;
  shield: boolean; grounded: boolean;
  /** architect only: seconds each limb stays pinned */
  limbs: number[];
  /** web pressure gauge 0..1 */
  web: number;
}

export type HazardShape = "circle" | "ring" | "line" | "shot";
export interface Hazard {
  i: number; shape: HazardShape; x: number; y: number; z: number; r: number;
  /** end point for lines; origin for shots */
  tx: number; ty: number; tz: number;
  /** seconds until it resolves, and the full telegraph length */
  left: number; tele: number;
}

export interface Relay { i: number; x: number; z: number; ready: boolean }
export interface Deployable { i: number; by: string; kind: "trap" | "aegis"; x: number; z: number; left: number; uses: number }

export interface WorldView {
  kind: EventKind | null;
  id: number;
  phase: EventPhase;
  t: number;
  left: number;
  wave: number;
  waves: number;
  x: number;
  z: number;
  next: number;
  enemies: EnemyView[];
  boss: BossView | null;
  hazards: Hazard[];
  relays: Relay[];
  /** police squads holding the perimeter; `shot` is the alien just fired on */
  allies: { x: number; z: number; h: number; shot: number }[];
  deploys: Deployable[];
  /** participation score per player id */
  score: Record<string, number>;
  downed: Record<string, number>;
}

/** entity id ranges, so one target number is unambiguous */
export const ENEMY_BASE = 100_000;
export const BOSS_ID = 200_000;
export const RELAY_BASE = 300_000;
export const LIMB_BASE = 400_000;
