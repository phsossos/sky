"use client";

import { useRef, useState, type PointerEvent as RPE } from "react";
import type { Engine } from "@/game/engine";
import type { T } from "@/game/i18n";
import { DEFAULT_LAYOUT, SLOT_BUTTONS, TOUCH_BUTTONS, type Settings, type TouchButton } from "@/game/settings";
import type { AbilityId } from "@/shared/rpg/abilities";

type Id = TouchButton | "stick";

const place = (s: Settings, id: Id) => {
  const l = s.layout[id];
  return { right: `${l.x}%`, bottom: `${l.y}%`, width: l.size, height: l.size, opacity: s.touchOpacity };
};

const COMBAT: TouchButton[] = ["punch", "heavy", "dodge", "web"];

export function TouchControls({ engine, settings, t, combat, owned }: { engine: Engine; settings: Settings; t: T; combat: boolean; owned: AbilityId[] }) {
  // unlocked abilities only, so a new hero is not faced with a wall of buttons
  const slot = (b: TouchButton) => (SLOT_BUTTONS as readonly string[]).indexOf(b);
  const shown = (b: TouchButton) => (slot(b) >= 0 ? owned.includes(settings.slots[slot(b)]) : b === "dash" ? owned.includes("dash") || owned.includes("walllaunch") : true);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const stickId = useRef<number | null>(null);
  const lookId = useRef<{ id: number; x: number; y: number } | null>(null);

  const moveStick = (e: RPE<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    let x = (e.clientX - r.left - r.width / 2) / (r.width * 0.36);
    let y = (e.clientY - r.top - r.height / 2) / (r.height * 0.36);
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    engine.setStick(x, -y);
    setKnob({ x, y });
  };
  const endStick = (e: RPE) => {
    if (e.pointerId !== stickId.current) return;
    stickId.current = null;
    engine.setStick(0, 0);
    setKnob({ x: 0, y: 0 });
  };

  return (
    <div className="touch">
      <div
        className="look-pad"
        onPointerDown={(e) => {
          if (lookId.current) return;
          engine.audio.unlock();
          e.currentTarget.setPointerCapture(e.pointerId);
          lookId.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
        }}
        onPointerMove={(e) => {
          const l = lookId.current;
          if (!l || l.id !== e.pointerId) return;
          engine.look(e.clientX - l.x, e.clientY - l.y, 0.0055 * settings.touchSensitivity);
          l.x = e.clientX;
          l.y = e.clientY;
        }}
        onPointerUp={(e) => { if (lookId.current?.id === e.pointerId) lookId.current = null; }}
        onPointerCancel={() => { lookId.current = null; }}
      />
      <div
        className="stick"
        style={place(settings, "stick")}
        onPointerDown={(e) => {
          stickId.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          moveStick(e);
        }}
        onPointerMove={(e) => e.pointerId === stickId.current && moveStick(e)}
        onPointerUp={endStick}
        onPointerCancel={endStick}
      >
        <i style={{ transform: `translate(${knob.x * 34}px, ${knob.y * 34}px)` }} />
      </div>
      {/* combat actions only appear near suspects, keeping the screen clear while travelling */}
      {TOUCH_BUTTONS.filter((b) => shown(b) && (combat || b === "punch" || !COMBAT.includes(b))).map((b) => (
        <button
          key={b}
          className={`tbtn ${b} ${COMBAT.includes(b) ? "fight" : ""}`}
          style={place(settings, b)}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            engine.press(b);
          }}
          onPointerUp={() => engine.unpress(b)}
          onPointerCancel={() => engine.unpress(b)}
          onContextMenu={(e) => e.preventDefault()}
        >
          {slot(b) >= 0 ? t(`ab_${settings.slots[slot(b)]}`) : t(b)}
        </button>
      ))}
    </div>
  );
}

export function LayoutEditor({ settings, t, onChange, onClose }: { settings: Settings; t: T; onChange: (s: Settings) => void; onClose: () => void }) {
  const [selected, setSelected] = useState<Id>("swing");
  const drag = useRef<{ id: Id; pointer: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const update = (id: Id, patch: Partial<Settings["layout"][Id]>) =>
    onChange({ ...settings, layout: { ...settings.layout, [id]: { ...settings.layout[id], ...patch } } });

  return (
    <div className="layout-editor" ref={root}>
      <div className="editor-bar">
        <p>{t("editHint")}</p>
        <label>
          {t("buttonSize")}: {t(selected)}
          <input type="range" min={36} max={170} value={settings.layout[selected].size} onChange={(e) => update(selected, { size: +e.target.value })} />
        </label>
        <button onClick={() => onChange({ ...settings, layout: structuredClone(DEFAULT_LAYOUT) })}>{t("reset")}</button>
        <button className="primary" onClick={onClose}>{t("done")}</button>
      </div>
      {(["stick", ...TOUCH_BUTTONS] as Id[]).map((id) => (
        <button
          key={id}
          className={`tbtn editing ${id === selected ? "selected" : ""}`}
          style={place(settings, id)}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { id, pointer: e.pointerId };
            setSelected(id);
          }}
          onPointerMove={(e) => {
            if (drag.current?.pointer !== e.pointerId || !root.current) return;
            const r = root.current.getBoundingClientRect();
            const size = settings.layout[id].size;
            const x = ((r.right - e.clientX - size / 2) / r.width) * 100;
            const y = ((r.bottom - e.clientY - size / 2) / r.height) * 100;
            update(id, { x: Math.max(0, Math.min(92, x)), y: Math.max(0, Math.min(85, y)) });
          }}
          onPointerUp={() => { drag.current = null; }}
        >
          {t(id)}
        </button>
      ))}
    </div>
  );
}
