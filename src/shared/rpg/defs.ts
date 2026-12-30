/** Progression data: XP curve, skill tree, stats, derived gameplay modifiers, achievements. */

export const MAX_LEVEL = 30;
export const STAT_CAP = 10;

/** XP needed to go from `level` to `level + 1`. */
export const xpToNext = (level: number) => (level >= MAX_LEVEL ? 0 : Math.round(100 + 55 * (level - 1) + 6 * (level - 1) ** 2));

export const STAT_IDS = ["strength", "agility", "swing", "stamina", "efficiency", "recovery"] as const;
export type StatId = (typeof STAT_IDS)[number];
export type Stats = Record<StatId, number>;

export type Branch = "traversal" | "combat" | "tech";
export const BRANCHES: Branch[] = ["traversal", "combat", "tech"];

export interface SkillDef {
  id: string;
  branch: Branch;
  /** grid position inside the branch: row 0..5, column 0..2 */
  row: number;
  col: number;
  level: number;
  cost: number;
  needs: string[];
}

const s = (id: string, branch: Branch, row: number, col: number, level: number, cost: number, ...needs: string[]): SkillDef => ({ id, branch, row, col, level, cost, needs });

export const SKILLS = [
  s("swing", "traversal", 0, 1, 1, 1),
  s("momentum", "traversal", 1, 0, 3, 1, "swing"),
  s("airdash", "traversal", 1, 2, 2, 1, "swing"),
  s("wallrun", "traversal", 2, 0, 4, 1, "momentum"),
  s("doubledash", "traversal", 2, 2, 7, 2, "airdash"),
  s("walllaunch", "traversal", 3, 0, 6, 1, "wallrun"),
  s("zip", "traversal", 2, 1, 8, 2, "momentum"),
  s("precision", "traversal", 3, 2, 5, 1, "airdash"),
  s("recovery", "traversal", 4, 2, 9, 2, "precision"),
  s("skyrush", "traversal", 5, 1, 14, 3, "zip", "recovery"),

  s("punch", "combat", 0, 1, 1, 1),
  s("combo", "combat", 1, 0, 3, 1, "punch"),
  s("dodge", "combat", 1, 2, 2, 1, "punch"),
  s("heavy", "combat", 2, 0, 5, 2, "combo"),
  s("counter", "combat", 2, 2, 4, 1, "dodge"),
  s("aerial", "combat", 3, 0, 7, 2, "heavy"),
  s("restraint", "combat", 3, 2, 6, 1, "counter"),
  s("ground", "combat", 4, 0, 9, 2, "aerial"),
  s("multiweb", "combat", 4, 2, 8, 2, "restraint"),
  s("tempest", "combat", 5, 1, 15, 3, "ground", "multiweb"),

  s("capacity", "tech", 0, 1, 1, 1),
  s("regen", "tech", 1, 0, 2, 1, "capacity"),
  s("targeting", "tech", 1, 2, 3, 1, "capacity"),
  s("trap", "tech", 2, 0, 4, 1, "regen"),
  s("multiattach", "tech", 2, 2, 6, 2, "targeting"),
  s("detect", "tech", 3, 2, 5, 1, "targeting"),
  s("burst", "tech", 3, 0, 8, 2, "trap"),
  s("threat", "tech", 4, 2, 7, 1, "detect"),
  s("cooldowns", "tech", 4, 0, 10, 2, "burst"),
  s("aegis", "tech", 5, 1, 15, 3, "cooldowns", "threat"),
] as const satisfies readonly SkillDef[];

export type SkillId = (typeof SKILLS)[number]["id"];
export const SKILL = Object.fromEntries(SKILLS.map((k) => [k.id, k])) as Record<SkillId, SkillDef>;
export const isSkill = (x: unknown): x is SkillId => typeof x === "string" && Object.prototype.hasOwnProperty.call(SKILL, x);

/** Hero landing arrives as a level milestone, or earlier through Precision Landing. */
export const HERO_LANDING_LEVEL = 6;

export interface Profile {
  v: 1;
  level: number;
  /** progress inside the current level */
  xp: number;
  total: number;
  skillPoints: number;
  statPoints: number;
  skills: SkillId[];
  stats: Stats;
  achievements: string[];
  counters: Record<string, number>;
  /** one-time discoveries (hidden finds) */
  found: number[];
  /** reward keys already paid, newest last */
  claimed: string[];
  /** anti-farm: recent completions per activity as timestamps (ms) */
  recent: Record<string, number[]>;
}

export type Unlockable = { skills: readonly SkillId[]; stats: Stats; level: number };

/** Every number the game reads from progression lives here. */
export function derive(p: Unlockable) {
  const has = (k: SkillId) => p.skills.includes(k);
  const st = p.stats;
  const cd = (1 - 0.02 * st.efficiency) * (has("cooldowns") ? 0.8 : 1);
  return {
    has,
    // movement
    groundSpeed: 1 + 0.025 * st.agility,
    airControl: (has("momentum") ? 1.3 : 1) * (1 + 0.03 * st.agility),
    airDrag: has("momentum") ? 0.6 : 1,
    releaseBoost: has("momentum") ? 1.45 : 1,
    steer: (has("swing") ? 1.6 : 1) * (1 + 0.04 * st.swing),
    pump: (has("swing") ? 1.2 : 1) * (1 + 0.02 * st.swing),
    anchorAssist: 1 + 0.02 * st.swing,
    dashes: has("doubledash") ? 2 : has("airdash") ? 1 : 0,
    wallSpeed: has("wallrun") ? 1.3 : 1,
    wallLaunch: has("walllaunch"),
    precision: has("precision"),
    heroLanding: has("precision") || p.level >= HERO_LANDING_LEVEL,
    zipSpeed: has("zip") ? 1.18 : 1,
    lineRange: has("zip") ? 175 : 140,
    zipCooldown: has("zip") ? 0.22 : 0.5,
    aerialRecovery: has("recovery"),
    landingRecovery: Math.max(0.5, (1 - 0.04 * st.recovery) * (has("precision") ? 0.8 : 1)),
    // resources
    maxStamina: 100 + 8 * st.stamina,
    staminaRegen: 14 * (1 + 0.06 * st.recovery),
    composureRegen: 1 + 0.06 * st.recovery,
    maxWeb: has("capacity") ? 160 : 100,
    webRegen: has("regen") ? 19 : 12,
    webCost: (1 - 0.03 * st.efficiency),
    cooldown: cd,
    // combat
    melee: 1 + 0.04 * st.strength,
    light: (has("punch") ? 1.25 : 1) * (1 + 0.04 * st.strength),
    comboLength: has("combo") ? 5 : 3,
    heavyArea: has("heavy") ? 4 + 0.15 * st.strength : 0,
    heavyDamage: (has("heavy") ? 1.35 : 1) * (1 + 0.04 * st.strength),
    dodgeCooldown: (has("dodge") ? 0.6 : 1) * (1 - 0.02 * st.agility),
    dodgeWindow: has("dodge") ? 0.8 : 0.6,
    counter: has("counter"),
    webStun: has("restraint") ? 1.6 : 1,
    webRange: has("targeting") ? 46 : 32,
    webThreads: has("multiattach") ? 2 : 1,
    detect: has("detect"),
    threat: has("threat"),
  };
}
export type Mods = ReturnType<typeof derive>;

export const emptyStats = (): Stats => ({ strength: 0, agility: 0, swing: 0, stamina: 0, efficiency: 0, recovery: 0 });

export interface AchievementDef {
  id: string;
  group: "level" | "boss" | "invasion" | "explore" | "traversal";
  counter: string;
  goal: number;
  xp: number;
}
const a = (id: string, group: AchievementDef["group"], counter: string, goal: number, xp: number): AchievementDef => ({ id, group, counter, goal, xp });
export const ACHIEVEMENTS: AchievementDef[] = [
  a("lvl5", "level", "level", 5, 0),
  a("lvl10", "level", "level", 10, 0),
  a("lvl20", "level", "level", 20, 0),
  a("lvl30", "level", "level", 30, 0),
  a("firstBoss", "boss", "bosses", 1, 150),
  a("boss_architect", "boss", "boss_architect", 1, 200),
  a("boss_reaver", "boss", "boss_reaver", 1, 200),
  a("boss_overlord", "boss", "boss_overlord", 1, 300),
  a("boss_siege", "boss", "boss_siege", 1, 200),
  a("defender", "invasion", "invasions", 1, 200),
  a("veteran", "invasion", "invasions", 5, 600),
  a("hunter", "invasion", "aliens", 50, 300),
  a("guardian", "invasion", "crimes", 10, 250),
  a("finder", "explore", "finds", 5, 150),
  a("cartographer", "explore", "finds", 20, 600),
  a("racer", "traversal", "courses", 1, 100),
  a("acrobat", "traversal", "courses", 10, 500),
  a("heroLand", "traversal", "heroLandings", 1, 60),
];
