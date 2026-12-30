"use client";

import type { Hud } from "@/game/engine";
import type { Key, T } from "@/game/i18n";
import { ABILITIES } from "@/shared/rpg/abilities";

export interface LevelUp { level: number; id: number }
export interface Reward { id: number; text: string }

/** Level, resources, ability timers, event banner, boss bar and warnings. */
export default function RpgHud({ data, t, levelUp, rewards, onMenu }: { data: Hud; t: T; levelUp: LevelUp | null; rewards: Reward[]; onMenu: () => void }) {
  const major = data.major;
  const boss = major?.boss && major.phase !== "victory" && major.phase !== "defeat" ? major.boss : null;
  return (
    <>
      <div className="rpg-hud">
        <button className="lvl" onClick={onMenu} aria-label={t("character")}>
          <b>{data.level}</b>
          <span>
            <i className="xpbar"><em style={{ width: `${data.nextXp ? (data.levelXp / data.nextXp) * 100 : 100}%` }} /></i>
            <i className="stam"><em style={{ width: `${(data.stamina / data.maxStamina) * 100}%` }} /></i>
            <i className="webm"><em style={{ width: `${(data.web / data.maxWeb) * 100}%` }} /></i>
          </span>
          {data.points > 0 && <u>{data.points}</u>}
        </button>
        {!data.online && <div className="offline">{t("offlineTag")}</div>}
        <div className="chips">
          {data.abilities.map((a) => (
            <div key={a.id} className={a.left > 0 ? "cooling" : ""}>
              <b>{ABILITIES[a.id].key.replace(/ \(.*/, "")}</b>
              <span>{t(`ab_${a.id}` as Key)}</span>
              {a.left > 0 && <em>{Math.ceil(a.left)}</em>}
            </div>
          ))}
        </div>

        {major && !boss && (
          <div className={`major ${major.phase}`}>
            <i style={{ transform: `rotate(${-major.bearing}rad)` }}>▲</i>
            <span>
              <b>{t(`e_${major.phase}` as Key)} · {t(`ev_${major.kind}` as Key)}</b>
              <small>
                {major.dist} m
                {major.phase === "active" ? ` · ${t("waveLabel")} ${major.wave}/${major.waves} · ${major.foes} ${t("foes")}` : ""}
                {major.phase === "active" || major.phase === "boss" ? ` · ${Math.floor(major.left / 60)}:${String(major.left % 60).padStart(2, "0")}` : ""}
              </small>
            </span>
          </div>
        )}

        {boss && (
          <div className="boss">
            <div className="boss-name"><b>{t(`b_${boss.id}` as Key)}</b><small>{t("phaseLabel")} {boss.stage}/{boss.stages}</small></div>
            <div className={`boss-bar ${boss.shield ? "shielded" : ""} ${boss.state === "vulnerable" ? "open" : ""}`}>
              <b style={{ width: `${(boss.hp / boss.max) * 100}%` }} />
              {Array.from({ length: boss.stages - 1 }, (_, i) => <s key={i} style={{ left: `${boss.id === "siege" ? 50 : (100 * (i + 1)) / 3}%` }} />)}
            </div>
            {boss.web > 0 && boss.state !== "vulnerable" && <div className="webbar"><b style={{ width: `${boss.web * 100}%` }} /></div>}
            <div className={`boss-call ${boss.state === "telegraph" ? "danger" : boss.state === "vulnerable" ? "open" : ""}`}>
              {boss.state === "telegraph" ? t(`atk_${boss.attack}` as Key)
                : boss.state === "vulnerable" ? t("bs_vulnerable")
                : boss.shield ? t("bs_shield")
                : boss.state === "phasing" ? t("bs_phasing")
                : t(`hint_${boss.id}` as Key)}
            </div>
          </div>
        )}

        {data.threats.map((a, i) => <div key={i} className="threat" style={{ transform: `rotate(${-a}rad) translateY(-92px)` }}>▲</div>)}
        <div className="rewards">{rewards.map((r) => <div key={r.id}>{r.text}</div>)}</div>
        {data.downed > 0 && <div className="downed"><b>{t("downedLabel")}</b><span>{data.downed}</span></div>}
      </div>
      {levelUp && (
        <div className="levelup" key={levelUp.id}>
          <small>{t("levelUp")}</small>
          <b>{levelUp.level}</b>
          <p>{t("newPoints")}</p>
        </div>
      )}
    </>
  );
}
