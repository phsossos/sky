"use client";

import { useState } from "react";
import type { ClipName } from "@/game/character/actions";
import type { Engine, Hud } from "@/game/engine";
import type { Key, T } from "@/game/i18n";
import { importKey, playerKey } from "@/game/progress";
import type { Settings } from "@/game/settings";
import { ABILITIES, ABILITY_IDS, SLOT_ABILITIES, type AbilityId } from "@/shared/rpg/abilities";
import { ACHIEVEMENTS, BRANCHES, derive, MAX_LEVEL, SKILL, SKILLS, STAT_CAP, STAT_IDS, xpToNext, type Branch, type Profile, type SkillId, type StatId } from "@/shared/rpg/defs";
import { canUnlock } from "@/shared/rpg/profile";
import { EVENT_KINDS } from "@/shared/rpg/types";
import AnimPreview from "./AnimPreview";

const TABS = ["overview", "skillTree", "stats", "abilities", "achievements", "cityEvents"] as const;
export type CharacterTab = (typeof TABS)[number];

const SKILL_CLIP: Partial<Record<SkillId, ClipName>> = {
  airdash: "dash", doubledash: "dash2", walllaunch: "walllaunch", precision: "land_hero", recovery: "recover", skyrush: "skyrush",
  punch: "jab", combo: "finisher", dodge: "dodge", heavy: "heavy", counter: "counter", aerial: "dive", ground: "impact", multiweb: "multiweb", tempest: "tempest",
  targeting: "web", trap: "trap", burst: "burst", aegis: "aegis",
};
const ABILITY_CLIP: Record<AbilityId, ClipName> = {
  dash: "dash", walllaunch: "walllaunch", recover: "recover", skyrush: "skyrush", dive: "dive", impact: "impact",
  multiweb: "multiweb", tempest: "tempest", trap: "trap", burst: "burst", aegis: "aegis",
};
const STAT_VALUE: Record<StatId, (m: ReturnType<typeof derive>) => string> = {
  strength: (m) => `×${m.melee.toFixed(2)}`,
  agility: (m) => `×${m.groundSpeed.toFixed(2)}`,
  swing: (m) => `×${m.steer.toFixed(2)}`,
  stamina: (m) => `${m.maxStamina}`,
  efficiency: (m) => `×${m.webCost.toFixed(2)}`,
  recovery: (m) => `${m.staminaRegen.toFixed(1)}/s`,
};

function Tree({ branch, profile, selected, fresh, pick, t }: { branch: Branch; profile: Profile; selected: SkillId; fresh: SkillId | null; pick: (id: SkillId) => void; t: T }) {
  const nodes = SKILLS.filter((s) => s.branch === branch);
  const x = (col: number) => 16.7 + col * 33.3, y = (row: number) => 8 + row * 16.8;
  return (
    <section className={`branch ${branch}`}>
      <h3>{t(branch)}</h3>
      <div className="tree">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          {nodes.flatMap((n) => n.needs.map((need) => {
            const from = SKILL[need as SkillId];
            const lit = profile.skills.includes(n.id);
            const open = profile.skills.includes(need as SkillId);
            const mid = (y(from.row) + y(n.row)) / 2;
            return <path key={`${need}-${n.id}`} className={lit ? "lit" : open ? "open" : ""} d={`M ${x(from.col)} ${y(from.row)} L ${x(from.col)} ${mid} L ${x(n.col)} ${mid} L ${x(n.col)} ${y(n.row)}`} />;
          }))}
        </svg>
        {nodes.map((n) => {
          const owned = profile.skills.includes(n.id);
          const state = owned ? "owned" : canUnlock(profile, n.id) === null ? "ready" : "locked";
          return (
            <button key={n.id} style={{ left: `${x(n.col)}%`, top: `${y(n.row)}%` }} className={`node ${state} ${selected === n.id ? "sel" : ""} ${fresh === n.id && owned ? "fresh" : ""}`} onClick={() => pick(n.id)} data-skill={n.id}>
              <b>{t(`sk_${n.id}` as Key)}</b>
              <small>{owned ? "✓" : `${t("level")} ${n.level} · ${n.cost}◆`}</small>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export default function CharacterMenu({ engine, profile, saved, settings, hud, t, onChange, onClose, onPlay }: {
  engine: Engine; profile: Profile; saved: string; settings: Settings; hud: Hud | null; t: T;
  onChange: (s: Settings) => void; onClose: () => void; onPlay: () => void;
}) {
  const [tab, setTab] = useState<CharacterTab>("overview");
  const [selected, setSelected] = useState<SkillId>("swing");
  const [branch, setBranch] = useState<Branch>("traversal");
  const [fresh, setFresh] = useState<SkillId | null>(null);
  const [preview, setPreview] = useState<ClipName | null>(null);
  const [keyShown, setKeyShown] = useState(false);
  const [keyInput, setKeyInput] = useState("");
  const mods = derive(profile);
  const need = xpToNext(profile.level);
  const def = SKILL[selected];
  const error = canUnlock(profile, selected);
  const major = hud?.major;

  const click = () => { engine.audio.unlock(); engine.audio.ui(); };
  const unlock = () => {
    engine.audio.cue("unlock");
    setFresh(selected);
    engine.unlockSkill(selected);
  };
  const owned = ABILITY_IDS.filter((id) => mods.has(ABILITIES[id].skill));

  return (
    <div className="character" role="dialog" aria-label={t("character")}>
      <header>
        <div className="badge"><small>{t("level")}</small><b>{profile.level}</b></div>
        <div className="xp">
          <div className="bar"><b style={{ width: `${need ? (profile.xp / need) * 100 : 100}%` }} /></div>
          <small>{need ? `${profile.xp} / ${need} XP ${t("toNext")}` : t("maxLevel")}</small>
        </div>
        <div className="pts"><span><small>{t("skillPoints")}</small><b>{profile.skillPoints}</b></span><span><small>{t("statPoints")}</small><b>{profile.statPoints}</b></span></div>
        <button className="close" onClick={onClose}>✕</button>
      </header>
      <nav>
        {TABS.map((id) => <button key={id} data-tab={id} className={tab === id ? "on" : ""} onClick={() => { click(); setTab(id); setPreview(null); }}>{t(id)}</button>)}
      </nav>

      <div className="body">
        {tab === "overview" && (
          <div className="cards">
            <div className="card"><small>{t("totalXp")}</small><b className="big">{profile.total}</b><p className={`note saved-${saved}`}>{t(`saved_${saved}` as Key)}</p></div>
            <div className="card">
              <h3>{t("stats")}</h3>
              {STAT_IDS.map((id) => <div className="line" key={id}><span>{t(`st_${id}` as Key)}</span><b>{profile.stats[id]} / {STAT_CAP}</b></div>)}
            </div>
            <div className="card">
              <h3>{t("unlockedAbilities")}</h3>
              {profile.skills.length ? <ul className="chips">{profile.skills.map((id) => <li key={id}>{t(`sk_${id}` as Key)}</li>)}</ul> : <p className="note">{t("noneYet")}</p>}
            </div>
            <div className="card">
              <h3>{t("recoveryKey")}</h3>
              <p className="note">{t("recoveryHint")}</p>
              <div className="buttons">
                <button onClick={() => setKeyShown((v) => !v)}>{t("copy")}</button>
                <input type="text" value={keyInput} maxLength={64} onChange={(e) => setKeyInput(e.target.value.trim())} />
                <button onClick={() => { if (importKey(keyInput)) location.reload(); }}>{t("useKeyBtn")}</button>
              </div>
              {keyShown && <code className="key">{playerKey()}</code>}
            </div>
          </div>
        )}

        {tab === "skillTree" && (
          <div className="skills">
            <div className="branch-tabs">{BRANCHES.map((b) => <button key={b} className={branch === b ? "on" : ""} onClick={() => setBranch(b)}>{t(b)}</button>)}</div>
            <div className="branches" data-show={branch}>
              {BRANCHES.map((b) => <Tree key={b} branch={b} profile={profile} selected={selected} fresh={fresh} t={t} pick={(id) => { click(); setSelected(id); setPreview(null); }} />)}
            </div>
            <aside>
              <h3>{t(`sk_${selected}` as Key)}</h3>
              <p>{t(`sd_${selected}` as Key)}</p>
              <p className="note">{t("needLevel")} {def.level} · {t("cost")} {def.cost} {t("points")}</p>
              {def.needs.length > 0 && <p className="note">{t("needSkill")}: {def.needs.map((n) => t(`sk_${n}` as Key)).join(", ")}</p>}
              {error === "owned" ? <p className="got">✓ {t("unlocked")}</p> : (
                <button className="primary unlock" disabled={error !== null} onClick={unlock}>{t("unlockBtn")}</button>
              )}
              {error === "level" && <p className="warn">{t("needLevel")} {def.level}</p>}
              {error === "points" && <p className="warn">{t("needPoints")}</p>}
              {SKILL_CLIP[selected] && (preview ? <AnimPreview clip={preview} suit={settings.suit} /> : <button onClick={() => setPreview(SKILL_CLIP[selected]!)}>▶ {t("preview")}</button>)}
              <button className="small reset" disabled={!profile.skills.length} onClick={() => engine.reset("skills")}>{t("resetSkills")}</button>
            </aside>
          </div>
        )}

        {tab === "stats" && (
          <div className="stat-list">
            {STAT_IDS.map((id) => (
              <div className="stat" key={id}>
                <div>
                  <h3>{t(`st_${id}` as Key)} <em>{STAT_VALUE[id](mods)}</em></h3>
                  <p>{t(`stx_${id}` as Key)}</p>
                  <div className="pips">{Array.from({ length: STAT_CAP }, (_, i) => <i key={i} className={i < profile.stats[id] ? "on" : ""} />)}</div>
                </div>
                <button data-stat={id} disabled={!profile.statPoints || profile.stats[id] >= STAT_CAP} onClick={() => { engine.audio.cue("points"); engine.upgrade(id); }}>+ {t("upgrade")}</button>
              </div>
            ))}
            <button className="small" onClick={() => engine.reset("stats")}>{t("resetStats")}</button>
          </div>
        )}

        {tab === "abilities" && (
          <div className="ability-list">
            {preview && <AnimPreview clip={preview} suit={settings.suit} />}
            {owned.length === 0 && <p className="note">{t("noneYet")}</p>}
            {owned.map((id) => {
              const a = ABILITIES[id];
              return (
                <div className="ability" key={id}>
                  <div><h3>{t(`ab_${id}` as Key)}</h3><p>{t(`sd_${a.skill}` as Key)}</p></div>
                  <dl>
                    <div><dt>{t("input")}</dt><dd>{a.key === "—" ? t("automatic") : a.key}</dd></div>
                    <div><dt>{t("cooldown")}</dt><dd>{(a.cooldown * mods.cooldown).toFixed(1)} s</dd></div>
                    {a.stamina > 0 && <div><dt>{t("stamina")}</dt><dd>{a.stamina}</dd></div>}
                    {a.web > 0 && <div><dt>{t("webFluid")}</dt><dd>{Math.round(a.web * mods.webCost)}</dd></div>}
                  </dl>
                  <button onClick={() => setPreview(ABILITY_CLIP[id])}>▶</button>
                </div>
              );
            })}
            <h3>{t("touchSlots")}</h3>
            {[0, 1, 2].map((i) => (
              <label className="row" key={i}>
                <span>{t("slot")} {i + 1}</span>
                <select value={settings.slots[i]} onChange={(e) => onChange({ ...settings, slots: settings.slots.map((s, j) => (j === i ? (e.target.value as AbilityId) : s)) })}>
                  {SLOT_ABILITIES.map((id) => <option key={id} value={id}>{t(`ab_${id}` as Key)}{mods.has(ABILITIES[id].skill) ? "" : " 🔒"}</option>)}
                </select>
              </label>
            ))}
          </div>
        )}

        {tab === "achievements" && (
          <div className="achievements">
            {ACHIEVEMENTS.map((a) => {
              const value = a.counter === "level" ? Math.min(profile.level, MAX_LEVEL) : profile.counters[a.counter] ?? 0;
              const done = profile.achievements.includes(a.id);
              return (
                <div key={a.id} className={`ach ${done ? "done" : ""}`}>
                  <b>{done ? "★" : "☆"}</b>
                  <span>{t(`ac_${a.id}` as Key)}<i><em style={{ width: `${Math.min(100, (value / a.goal) * 100)}%` }} /></i></span>
                  <small>{Math.min(value, a.goal)}/{a.goal}{a.xp ? ` · ${a.xp} XP` : ""}</small>
                </div>
              );
            })}
          </div>
        )}

        {tab === "cityEvents" && (
          <div className="events">
            {major && (
              <div className="card running">
                <b>{t(`ev_${major.kind}` as Key)} · {t(`e_${major.phase}` as Key)}</b>
                <span>{major.dist} m</span>
                <button className="primary" onClick={() => { engine.rally(); onPlay(); }}>{t("travel")}</button>
              </div>
            )}
            {EVENT_KINDS.map((k) => (
              <div className="event" key={k}>
                <div><h3>{t(`ev_${k}` as Key)}</h3><p>{t(`evd_${k}` as Key)}</p></div>
                <button data-event={k} disabled={!!major} onClick={() => { click(); engine.startEvent(k); onPlay(); }}>{t("startEvent")}</button>
              </div>
            ))}
            <p className="note">{major ? t("eventBusy") : t("nextEvent")}</p>
            <p className="note">{t("courses")}</p>
          </div>
        )}
      </div>
    </div>
  );
}
