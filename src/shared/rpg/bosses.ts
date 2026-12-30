/** Data for the reusable boss framework. Behaviour lives in events.ts; looks live in game/fx. */
import type { BossId, HazardShape } from "./types";

export interface Attack {
  id: string;
  shape: HazardShape | "summon" | "charge";
  /** telegraph seconds: the window to read and dodge */
  tele: number;
  recover: number;
  damage: number;
  radius: number;
  count?: number;
  /** weakness window that follows this attack */
  opening?: number;
}

export interface BossDef {
  id: BossId;
  hp: number;
  xp: number;
  speed: number;
  /** health fraction at which each later stage starts */
  stages: number[];
  /** attack rotation per stage */
  moves: string[][];
  attacks: Record<string, Attack>;
  /** web hits needed to bind or stall */
  webNeed: number;
}

const at = (list: Attack[]) => Object.fromEntries(list.map((a) => [a.id, a]));

export const BOSSES: Record<BossId, BossDef> = {
  architect: {
    id: "architect", hp: 900, xp: 850, speed: 3.2, stages: [0.66, 0.33], webNeed: 99,
    moves: [["slam", "sweep", "debris", "slam"], ["pincer", "slam", "debris", "sweep"], ["frenzy", "pincer", "sweep", "frenzy"]],
    attacks: at([
      { id: "slam", shape: "circle", tele: 1.2, recover: 1.4, damage: 18, radius: 3.6 },
      { id: "sweep", shape: "ring", tele: 1.3, recover: 1.6, damage: 20, radius: 9, opening: 2.5 },
      { id: "debris", shape: "shot", tele: 1.3, recover: 1.2, damage: 14, radius: 2.6, count: 3 },
      { id: "pincer", shape: "line", tele: 1.2, recover: 1.5, damage: 20, radius: 1.8, count: 2 },
      { id: "frenzy", shape: "circle", tele: 1.0, recover: 1.8, damage: 16, radius: 3.2, count: 4, opening: 3 },
    ]),
  },
  reaver: {
    id: "reaver", hp: 850, xp: 900, speed: 17, stages: [0.66, 0.33], webNeed: 4,
    moves: [["volley", "strafe", "volley", "mines"], ["mines", "volley", "strafe"], ["charge", "gale", "charge", "volley"]],
    attacks: at([
      { id: "volley", shape: "shot", tele: 1.1, recover: 1.0, damage: 11, radius: 2.4, count: 3 },
      { id: "strafe", shape: "line", tele: 1.4, recover: 1.2, damage: 18, radius: 2.4 },
      { id: "mines", shape: "circle", tele: 1.8, recover: 1.0, damage: 16, radius: 3.4, count: 4 },
      { id: "charge", shape: "charge", tele: 1.1, recover: 0.6, damage: 22, radius: 2.2, opening: 2.5 },
      { id: "gale", shape: "ring", tele: 1.2, recover: 1.4, damage: 18, radius: 8, opening: 2 },
    ]),
  },
  overlord: {
    id: "overlord", hp: 1300, xp: 1300, speed: 3, stages: [0.66, 0.33], webNeed: 6,
    moves: [["orbs", "crush", "orbs", "lance"], ["summon", "orbs", "lance", "crush"], ["nova", "meteors", "lance", "nova", "orbs"]],
    attacks: at([
      { id: "orbs", shape: "shot", tele: 1.3, recover: 1.1, damage: 15, radius: 2.6, count: 3 },
      { id: "crush", shape: "circle", tele: 1.4, recover: 1.8, damage: 26, radius: 6, opening: 3 },
      { id: "lance", shape: "line", tele: 1.4, recover: 1.4, damage: 24, radius: 2.2 },
      { id: "summon", shape: "summon", tele: 2, recover: 1, damage: 0, radius: 0, count: 4 },
      { id: "nova", shape: "ring", tele: 1.8, recover: 2, damage: 34, radius: 26, opening: 3.5 },
      { id: "meteors", shape: "circle", tele: 1.6, recover: 1.2, damage: 20, radius: 3.6, count: 5 },
    ]),
  },
  siege: {
    id: "siege", hp: 1050, xp: 800, speed: 2.4, stages: [0.5], webNeed: 5,
    moves: [["mortar", "stomp", "beam", "mortar"], ["beam", "mortar", "stomp", "beam", "overheat"]],
    attacks: at([
      { id: "mortar", shape: "circle", tele: 1.7, recover: 1.2, damage: 20, radius: 4, count: 4 },
      { id: "stomp", shape: "ring", tele: 1.2, recover: 1.6, damage: 24, radius: 10 },
      { id: "beam", shape: "line", tele: 1.5, recover: 1.5, damage: 26, radius: 2 },
      { id: "overheat", shape: "ring", tele: 1.6, recover: 0.5, damage: 16, radius: 12, opening: 6 },
    ]),
  },
};
