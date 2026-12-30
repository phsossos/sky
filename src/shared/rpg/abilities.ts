/** Every activatable ability: who may use it, what it costs and how long it takes to return. */
import type { SkillId } from "./defs";

export const ABILITY_IDS = [
  "dash", "walllaunch", "recover", "skyrush",
  "dive", "impact", "multiweb", "tempest",
  "trap", "burst", "aegis",
] as const;
export type AbilityId = (typeof ABILITY_IDS)[number];

export interface AbilityDef {
  skill: SkillId;
  cooldown: number;
  stamina: number;
  web: number;
  /** desktop key label */
  key: string;
  /** movement abilities run on the client; the rest are validated by the server */
  server: boolean;
}

const a = (skill: SkillId, cooldown: number, stamina: number, web: number, key: string, server: boolean): AbilityDef => ({ skill, cooldown, stamina, web, key, server });

export const ABILITIES: Record<AbilityId, AbilityDef> = {
  dash: a("airdash", 0.35, 22, 0, "Z", false),
  walllaunch: a("walllaunch", 1.2, 25, 0, "Z (wall)", false),
  recover: a("recovery", 1, 15, 0, "Space (fall)", false),
  skyrush: a("skyrush", 18, 45, 0, "H", false),
  dive: a("aerial", 4, 30, 0, "B (air)", true),
  impact: a("ground", 3, 0, 0, "—", true),
  multiweb: a("multiweb", 6, 0, 30, "Y", true),
  tempest: a("tempest", 45, 60, 40, "U", true),
  trap: a("trap", 8, 0, 30, "J", true),
  burst: a("burst", 10, 0, 40, "K", true),
  aegis: a("aegis", 45, 0, 50, "I", true),
};

/** abilities a player may place on the three customisable touch slots */
export const SLOT_ABILITIES: AbilityId[] = ["skyrush", "multiweb", "tempest", "trap", "burst", "aegis"];
