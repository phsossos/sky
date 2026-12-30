"use client";

import { useEffect, useMemo, useRef } from "react";
import type { Hud as HudData } from "@/game/engine";
import type { T } from "@/game/i18n";
import { getCity } from "@/game/world/cityData";

export function Hud({ data, t, room, ping }: { data: HudData; t: T; room: string | null; ping: number }) {
  const map = useRef<HTMLCanvasElement>(null);
  const city = useMemo(() => getCity(), []);

  useEffect(() => {
    const c = map.current?.getContext("2d");
    if (!c) return;
    const size = 168, scale = 0.3;
    c.clearRect(0, 0, size, size);
    c.fillStyle = "#0b1b26";
    c.fillRect(0, 0, size, size);
    c.save();
    c.translate(size / 2, size / 2);
    c.rotate(data.yaw);
    c.scale(scale, scale);
    c.translate(-data.x, -data.z);
    c.fillStyle = "#5f93a8";
    for (const b of city.boxes) {
      if (b.minY > 1 || Math.abs(b.minX - data.x) > 340 || Math.abs(b.minZ - data.z) > 340) continue;
      c.fillRect(b.minX, b.minZ, b.maxX - b.minX, b.maxZ - b.minZ);
    }
    for (const e of data.events) {
      c.fillStyle = e.phase === "active" ? "#ff5a3c" : "#7dffa0";
      c.beginPath();
      // off-map incidents stay pinned to the rim
      const d = Math.hypot(e.x - data.x, e.z - data.z), k = d > 240 ? 240 / d : 1;
      c.arc(data.x + (e.x - data.x) * k, data.z + (e.z - data.z) * k, 16, 0, Math.PI * 2);
      c.fill();
    }
    if (data.major) {
      // the event beacon stays on the rim until you are close
      const e = data.major, d = Math.hypot(e.x - data.x, e.z - data.z), k = d > 240 ? 240 / d : 1;
      c.strokeStyle = "#ff4fc0";
      c.lineWidth = 9;
      c.beginPath();
      c.arc(data.x + (e.x - data.x) * k, data.z + (e.z - data.z) * k, 22, 0, Math.PI * 2);
      c.stroke();
    }
    c.fillStyle = "#ff77d0";
    for (const [x, z] of data.blips) {
      c.beginPath();
      c.arc(x, z, 8, 0, Math.PI * 2);
      c.fill();
    }
    for (const o of data.others) {
      c.fillStyle = "#ffb12b";
      c.beginPath();
      c.arc(o.x, o.z, 14, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
    c.fillStyle = "#fff";
    c.beginPath();
    c.moveTo(size / 2, size / 2 - 8);
    c.lineTo(size / 2 + 6, size / 2 + 7);
    c.lineTo(size / 2 - 6, size / 2 + 7);
    c.fill();
  }, [data, city]);

  return (
    <div className="hud">
      <div className={`reticle ${data.canSwing ? "ready" : "none"}`} />
      {!data.canSwing && !data.swinging && data.altitude > 3 && <div className="no-anchor">{t("noAnchorMark")}</div>}
      {data.warning && <div className="warning">{t("danger")}</div>}
      <div className="incidents">
        {data.events.map((e) => (
          <div key={e.id} className={`incident ${e.phase}`}>
            <i style={{ transform: `rotate(${-e.bearing}rad)` }}>▲</i>
            <span>
              <b>{t(e.type)}</b>
              <small>
                {e.dist} m{Math.abs(e.bearing) > 2.2 ? ` · ${t("behind")}` : ""}
                {e.phase === "secured" ? ` · ${t("secured")}` : e.phase === "failed" ? ` · ${t("failed")}` : e.police ? ` · ${t("police")}` : ""}
              </small>
            </span>
          </div>
        ))}
      </div>
      {(data.composure < 99 || data.combat) && (
        <div className="composure">
          <small>{t("composure")}</small>
          <i><b style={{ width: `${data.composure}%` }} /></i>
        </div>
      )}
      <div className="stats">
        <span><small>{t("speed")}</small>{data.speed} km/h</span>
        <span><small>{t("altitude")}</small>{data.altitude} m</span>
        <span><small>{t("glimmers")}</small>{data.glimmers}/{data.total}</span>
        <span><small>XP</small>{data.xp}</span>
      </div>
      <canvas ref={map} width={168} height={168} className="minimap" />
      <div className="net-tag">{data.fps} FPS{room ? ` · ${room} · ${ping} ms` : ""}</div>
    </div>
  );
}
