/** Validated, pure operations on a progression profile. Used by the server and by offline play. */
import { ACHIEVEMENTS, emptyStats, isSkill, MAX_LEVEL, SKILL, SKILLS, STAT_CAP, STAT_IDS, xpToNext, type Profile, type SkillId, type StatId } from "./defs";

export const newProfile = (): Profile => ({
  v: 1, level: 1, xp: 0, total: 0, skillPoints: 1, statPoints: 1, skills: [], stats: emptyStats(),
  achievements: [], counters: {}, found: [], claimed: [], recent: {},
});

/** skill points granted on reaching `level` (bonus every fifth level) */
export const skillPointsFor = (level: number) => (level % 5 === 0 ? 2 : 1);

export interface XpGain {
  amount: number;
  reason: string;
  levels: number[];
  achievements: string[];
}

function levelUp(p: Profile, amount: number, levels: number[]) {
  if (!(amount > 0)) return;
  p.total += amount;
  if (p.level >= MAX_LEVEL) return;
  p.xp += amount;
  while (p.level < MAX_LEVEL && p.xp >= xpToNext(p.level)) {
    p.xp -= xpToNext(p.level);
    p.level += 1;
    p.skillPoints += skillPointsFor(p.level);
    p.statPoints += 1;
    levels.push(p.level);
  }
  if (p.level >= MAX_LEVEL) p.xp = 0;
}

function achievements(p: Profile, levels: number[]) {
  const got: string[] = [];
  let again = true;
  while (again) {
    again = false;
    for (const d of ACHIEVEMENTS) {
      if (p.achievements.includes(d.id)) continue;
      const value = d.counter === "level" ? p.level : p.counters[d.counter] ?? 0;
      if (value < d.goal) continue;
      p.achievements.push(d.id);
      got.push(d.id);
      levelUp(p, d.xp, levels);
      again = true;
    }
  }
  return got;
}

/** Repeating the same easy activity inside a ten minute window pays less each time. */
export const FARM_WINDOW = 10 * 60_000;
export const farmFactor = (count: number) => [1, 0.75, 0.5, 0.35, 0.2][Math.min(4, count)];

export interface Award {
  xp: number;
  reason: string;
  /** unique per completion; a repeated key pays nothing */
  key?: string;
  /** activity name for diminishing returns */
  farm?: string;
  counters?: Record<string, number>;
  /** activity that pays in full `full` times per window, then a quarter */
  limit?: { name: string; full: number };
  /** hidden find index; pays once per profile */
  find?: number;
}

export function applyAward(p: Profile, award: Award, now: number): XpGain | null {
  if (award.key) {
    if (p.claimed.includes(award.key)) return null;
    p.claimed.push(award.key);
    if (p.claimed.length > 80) p.claimed.splice(0, p.claimed.length - 80);
  }
  if (award.find !== undefined) {
    if (p.found.includes(award.find)) return null;
    p.found.push(award.find);
  }
  let amount = Math.max(0, Math.round(award.xp));
  if (award.farm) {
    const list = (p.recent[award.farm] ?? []).filter((t) => now - t < FARM_WINDOW);
    amount = Math.round(amount * farmFactor(list.length));
    list.push(now);
    p.recent[award.farm] = list.slice(-6);
  }
  if (award.limit) {
    const { name, full } = award.limit;
    const list = (p.recent[name] ?? []).filter((t) => now - t < FARM_WINDOW);
    if (list.length >= full) amount = Math.round(amount * 0.25);
    list.push(now);
    p.recent[name] = list.slice(-full);
  }
  for (const [k, v] of Object.entries(award.counters ?? {})) p.counters[k] = (p.counters[k] ?? 0) + v;
  const levels: number[] = [];
  levelUp(p, amount, levels);
  const got = achievements(p, levels);
  return { amount, reason: award.reason, levels, achievements: got };
}

export type UnlockError = "unknown" | "owned" | "level" | "points" | "prereq";

export function canUnlock(p: Profile, id: unknown): UnlockError | null {
  if (!isSkill(id)) return "unknown";
  const d = SKILL[id];
  if (p.skills.includes(id)) return "owned";
  if (d.needs.some((n) => !p.skills.includes(n as SkillId))) return "prereq";
  if (p.level < d.level) return "level";
  if (p.skillPoints < d.cost) return "points";
  return null;
}

export function unlock(p: Profile, id: unknown): UnlockError | null {
  const err = canUnlock(p, id);
  if (err) return err;
  p.skillPoints -= SKILL[id as SkillId].cost;
  p.skills.push(id as SkillId);
  return null;
}

export function upgradeStat(p: Profile, stat: unknown): boolean {
  if (!STAT_IDS.includes(stat as StatId) || p.statPoints < 1 || p.stats[stat as StatId] >= STAT_CAP) return false;
  p.statPoints -= 1;
  p.stats[stat as StatId] += 1;
  return true;
}

/** Free reset: every point spent comes back. */
export function respec(p: Profile, what: "skills" | "stats") {
  if (what === "skills") {
    p.skillPoints += p.skills.reduce((n, k) => n + SKILL[k].cost, 0);
    p.skills = [];
  } else {
    p.statPoints += STAT_IDS.reduce((n, k) => n + p.stats[k], 0);
    p.stats = emptyStats();
  }
}

export const skillPointsEarned = (level: number) => 1 + Array.from({ length: level - 1 }, (_, i) => skillPointsFor(i + 2)).reduce((x, y) => x + y, 0);

const int = (v: unknown, lo: number, hi: number, d = lo) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.floor(v))) : d);

/** Rebuild a profile from untrusted storage: points are recomputed, illegal unlocks dropped. */
export function sanitize(raw: unknown): Profile {
  const p = newProfile();
  if (!raw || typeof raw !== "object") return p;
  const r = raw as Partial<Profile>;
  p.level = int(r.level, 1, MAX_LEVEL);
  p.xp = p.level >= MAX_LEVEL ? 0 : int(r.xp, 0, xpToNext(p.level) - 1);
  p.total = int(r.total, 0, 1e9);
  p.skillPoints = skillPointsEarned(p.level);
  p.statPoints = p.level;
  const wanted = Array.isArray(r.skills) ? r.skills.filter(isSkill) : [];
  // definition order is topological, so one pass validates prerequisites
  for (const d of SKILLS) if (wanted.includes(d.id)) unlock(p, d.id);
  for (const k of STAT_IDS) {
    const v = Math.min(int(r.stats?.[k], 0, STAT_CAP), p.statPoints);
    p.stats[k] = v;
    p.statPoints -= v;
  }
  p.achievements = Array.isArray(r.achievements) ? r.achievements.filter((x) => ACHIEVEMENTS.some((d) => d.id === x)) : [];
  if (r.counters && typeof r.counters === "object") for (const [k, v] of Object.entries(r.counters)) p.counters[k] = int(v, 0, 1e9);
  p.found = Array.isArray(r.found) ? r.found.filter((n) => Number.isInteger(n)).slice(0, 200) : [];
  p.claimed = Array.isArray(r.claimed) ? r.claimed.filter((x) => typeof x === "string").slice(-80) : [];
  if (r.recent && typeof r.recent === "object") for (const [k, v] of Object.entries(r.recent)) if (Array.isArray(v)) p.recent[k] = v.filter((n) => typeof n === "number").slice(-64);
  return p;
}
