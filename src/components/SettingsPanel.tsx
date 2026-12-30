"use client";

import { useState, type ReactNode } from "react";
import type { Key, T } from "@/game/i18n";
import { PRESETS, recommendPreset, type Graphics, type PresetName, type Settings } from "@/game/settings";

const TABS = ["graphics", "audio", "controls", "mobile", "display", "network", "language"] as const;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="row">
      <span>{label}</span>
      <span className="ctl">{children}</span>
    </label>
  );
}

function Range({ value, min, max, step, onChange, show }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; show?: string }) {
  return (
    <>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} />
      <output>{show ?? `${Math.round(value * 100)}%`}</output>
    </>
  );
}

export function ControlsList({ t }: { t: T }) {
  const rows: [string, Key][] = [
    ["W A S D", "kMove"], ["Mouse", "kLook"], ["LMB / RMB · Q / R", "kSwing"], ["Space", "kJump"], ["Shift", "kSprint"],
    ["F", "kZip"], ["G", "kBoth"], ["E", "kWall"], ["M / Tab", "kMenu"], ["Z", "kDash"], ["H", "kRush"], ["Y · J · K", "kAbil"], ["U · I", "kUlt"], ["V", "kLight"], ["B", "kHeavy"], ["C", "kDodge"], ["X", "kWeb"], ["T", "kTrick"], ["Esc / P", "kPause"],
  ];
  return (
    <dl className="keys">
      {rows.map(([k, d]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{t(d)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SettingsPanel({ settings: s, t, onChange, onEditLayout, onFullscreen }: {
  settings: Settings; t: T; onChange: (s: Settings) => void; onEditLayout: () => void; onFullscreen: () => void;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("graphics");
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onChange({ ...s, [k]: v });
  const gfx = <K extends keyof Graphics>(k: K, v: Graphics[K]) => set("graphics", { ...s.graphics, [k]: v, preset: "custom" });
  const g = s.graphics;
  const select = (value: string | number, options: [string | number, string][], on: (v: string) => void) => (
    <select value={value} onChange={(e) => on(e.target.value)}>
      {options.map(([v, label]) => (
        <option key={v} value={v}>{label}</option>
      ))}
    </select>
  );
  const check = (value: boolean, on: (v: boolean) => void) => <input type="checkbox" checked={value} onChange={(e) => on(e.target.checked)} />;

  return (
    <div className="settings">
      <nav className="tabs">
        {TABS.map((id) => (
          <button key={id} className={id === tab ? "on" : ""} onClick={() => setTab(id)}>{t(id)}</button>
        ))}
      </nav>
      <div className="tab-body">
        {tab === "graphics" && (
          <>
            <Row label={t("preset")}>
              {select(g.preset, [...(Object.keys(PRESETS) as PresetName[]).map((p): [string, string] => [p, t(p)]), ["custom", t("custom")]], (v) => {
                if (v !== "custom") set("graphics", { preset: v as PresetName, ...PRESETS[v as PresetName] });
              })}
            </Row>
            <p className="note">{t("recommended")}: {t(recommendPreset())}</p>
            <Row label={t("resolution")}><Range min={0.5} max={1} step={0.05} value={g.resolution} onChange={(v) => gfx("resolution", v)} /></Row>
            <Row label={t("shadows")}>{select(g.shadows, [[0, t("off")], [1, t("low")], [2, t("medium")], [3, t("high")]], (v) => gfx("shadows", +v as Graphics["shadows"]))}</Row>
            <Row label={t("textures")}>{select(g.textures, [[0, t("low")], [1, t("high")]], (v) => gfx("textures", +v as 0 | 1))}</Row>
            <Row label={t("viewDistance")}><Range min={350} max={2000} step={50} value={g.viewDistance} onChange={(v) => gfx("viewDistance", v)} show={`${g.viewDistance} m`} /></Row>
            <Row label={t("effects")}><Range min={0} max={1} step={0.1} value={g.effects} onChange={(v) => gfx("effects", v)} /></Row>
            <Row label={t("aa")}>{check(g.aa, (v) => gfx("aa", v))}</Row>
            <Row label={t("post")}>{check(g.post, (v) => gfx("post", v))}</Row>
            <Row label={t("fpsLimit")}>{select(g.fpsLimit, [[0, t("unlimited")], [60, "60"], [30, "30"]], (v) => gfx("fpsLimit", +v as Graphics["fpsLimit"]))}</Row>
            <Row label={t("dynamicRes")}>{check(g.dynamicRes, (v) => gfx("dynamicRes", v))}</Row>
            <Row label={t("timeOfDay")}>{select(s.timeOfDay, (["cycle", "morning", "noon", "golden", "night"] as const).map((v): [string, string] => [v, t(v)]), (v) => set("timeOfDay", v as Settings["timeOfDay"]))}</Row>
            <Row label={t("rain")}>{check(s.rain, (v) => set("rain", v))}</Row>
          </>
        )}
        {tab === "audio" && (
          [["master", "master"], ["sfx", "sfx"], ["ambience", "ambience"], ["ui", "uiSound"]] as const).map(([k, label]) => (
          <Row key={k} label={t(label)}><Range min={0} max={1} step={0.05} value={s.volumes[k]} onChange={(v) => set("volumes", { ...s.volumes, [k]: v })} /></Row>
        ))}
        {tab === "controls" && (
          <>
            <Row label={t("sensitivity")}><Range min={0.2} max={3} step={0.1} value={s.sensitivity} onChange={(v) => set("sensitivity", v)} /></Row>
            <Row label={t("invertY")}>{check(s.invertY, (v) => set("invertY", v))}</Row>
            <Row label={t("swingMode")}>{select(s.swingMode, [["assisted", t("assisted")], ["advanced", t("advanced")]], (v) => set("swingMode", v as Settings["swingMode"]))}</Row>
            <Row label={t("swingToggle")}>{check(s.swingToggle, (v) => set("swingToggle", v))}</Row>
            <Row label={t("cameraShake")}><Range min={0} max={1} step={0.1} value={s.cameraShake} onChange={(v) => set("cameraShake", v)} /></Row>
            <ControlsList t={t} />
          </>
        )}
        {tab === "mobile" && (
          <>
            <Row label={t("touchSensitivity")}><Range min={0.3} max={3} step={0.1} value={s.touchSensitivity} onChange={(v) => set("touchSensitivity", v)} /></Row>
            <Row label={t("stickSensitivity")}><Range min={0.5} max={2} step={0.1} value={s.stickSensitivity} onChange={(v) => set("stickSensitivity", v)} /></Row>
            <Row label={t("touchOpacity")}><Range min={0.2} max={1} step={0.05} value={s.touchOpacity} onChange={(v) => set("touchOpacity", v)} /></Row>
            <button className="wide" onClick={onEditLayout}>{t("editLayout")}</button>
          </>
        )}
        {tab === "display" && (
          <>
            <button className="wide" onClick={onFullscreen}>{t("fullscreen")}</button>
            <Row label={t("viewport")}><Range min={50} max={100} step={5} value={s.viewport} onChange={(v) => set("viewport", v)} show={`${s.viewport}%`} /></Row>
            <Row label={t("uiScale")}><Range min={0.8} max={1.3} step={0.05} value={s.uiScale} onChange={(v) => set("uiScale", v)} /></Row>
            <Row label={t("fov")}><Range min={65} max={100} step={1} value={s.fov} onChange={(v) => set("fov", v)} show={`${s.fov}°`} /></Row>
          </>
        )}
        {tab === "network" && (
          <>
            <Row label={t("playerName")}><input type="text" maxLength={18} value={s.name} onChange={(e) => set("name", e.target.value)} /></Row>
            <Row label={t("serverUrl")}><input type="url" placeholder="wss://your-service.onrender.com/ws" value={s.serverUrl} onChange={(e) => set("serverUrl", e.target.value.trim())} /></Row>
          </>
        )}
        {tab === "language" && (
          <Row label={t("language")}>{select(s.lang, [["en", "English (ENG)"], ["vi", "Tiếng Việt (VIE)"]], (v) => set("lang", v as Settings["lang"]))}</Row>
        )}
      </div>
    </div>
  );
}
