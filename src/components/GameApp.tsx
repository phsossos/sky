"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SUITS } from "@/game/character/suitMaterial";
import type { Engine, Hud as HudData } from "@/game/engine";
import { translate, type Key } from "@/game/i18n";
import type { NetState } from "@/game/net/client";
import { isTouch, loadSettings, saveSettings, type Settings } from "@/game/settings";
import { SUIT_IDS } from "@/shared/protocol";
import { Hud } from "./Hud";
import { ControlsList, SettingsPanel } from "./SettingsPanel";
import { LayoutEditor, TouchControls } from "./TouchControls";
import "./game.css";

type Screen = "loading" | "menu" | "multiplayer" | "suits" | "settings" | "credits" | "play" | "pause";

export default function GameApp() {
  const host = useRef<HTMLDivElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [screen, setScreen] = useState<Screen>("loading");
  const [back, setBack] = useState<"menu" | "pause">("menu");
  const [hud, setHud] = useState<HudData | null>(null);
  const [net, setNet] = useState<NetState | null>(null);
  const [toast, setToast] = useState<{ text: string; id: number } | null>(null);
  const [error, setError] = useState(false);
  const [code, setCode] = useState("");
  const [touch, setTouch] = useState(false);
  const [portrait, setPortrait] = useState(false);
  const [allowPortrait, setAllowPortrait] = useState(false);
  const [editing, setEditing] = useState(false);
  const screenRef = useRef(screen);
  const langRef = useRef<"en" | "vi">("en");

  useEffect(() => { screenRef.current = screen; }, [screen]);

  const t = useMemo(() => translate(settings?.lang ?? "en"), [settings?.lang]);
  const notify = useCallback((text: string) => setToast({ text, id: Date.now() }), []);

  useEffect(() => {
    let disposed = false;
    const s = loadSettings();
    langRef.current = s.lang;
    const orient = () => setPortrait(window.innerHeight > window.innerWidth);
    window.addEventListener("resize", orient);
    // let the loading screen paint before the heavy synchronous build
    const boot = setTimeout(async () => {
      setSettings(s);
      setTouch(isTouch());
      orient();
      try {
        const { Engine } = await import("@/game/engine");
        if (disposed || !host.current) return;
        const tr = () => translate(langRef.current);
        const e: Engine = new Engine(host.current, s, {
          hud: setHud,
          notice: (k, extra) => notify(extra ? `${tr()(k as Key)} ${extra}` : tr()(k as Key)),
          pause: () => {
            if (screenRef.current === "play") { e.setPaused(true); setScreen("pause"); }
            else if (screenRef.current === "pause") { e.setPaused(false); setScreen("play"); }
          },
          net: () => setNet({ ...e.net.state }),
          netNotice: (kind, detail) =>
            notify(kind === "error" ? tr()(detail as Key) : `${detail} ${tr()(kind === "player_join" ? "joinedRoom" : "leftRoom")}`),
        });
        engineRef.current = e;
        setEngine(e);
        setScreen("menu");
        if (new URLSearchParams(location.search).has("qa")) (window as unknown as { __game: Engine }).__game = e;
      } catch (err) {
        console.error(err);
        setError(true);
      }
    }, 60);
    return () => {
      disposed = true;
      clearTimeout(boot);
      window.removeEventListener("resize", orient);
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [notify]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(id);
  }, [toast]);

  const change = useCallback((s: Settings) => {
    langRef.current = s.lang;
    document.documentElement.lang = s.lang;
    setSettings(s);
    saveSettings(s);
    engineRef.current?.apply(s);
  }, []);

  const fullscreen = async () => {
    const el = shell.current;
    if (!el?.requestFullscreen) return notify(t("fullscreenNo"));
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await el.requestFullscreen();
    } catch {
      notify(t("fullscreenNo"));
    }
  };

  const lockLandscape = async () => {
    if (!touch) return;
    try {
      if (!document.fullscreenElement) await shell.current?.requestFullscreen?.();
      await (screen_orientation() as { lock?: (o: string) => Promise<void> } | undefined)?.lock?.("landscape");
    } catch {
      /* unsupported (notably iOS Safari): the rotate prompt covers it */
    }
  };

  const click = () => {
    engine?.audio.unlock();
    engine?.audio.ui();
  };
  const go = (s: Screen) => { click(); setScreen(s); };
  const sub = (s: Screen, from: "menu" | "pause") => { setBack(from); go(s); };

  const play = () => {
    click();
    void lockLandscape();
    engine?.setPlaying(true);
    setScreen("play");
  };
  const resume = () => { click(); engine?.setPaused(false); setScreen("play"); };
  const quit = () => { engine?.net.close(); engine?.setPlaying(false); setNet(null); go("menu"); };

  const openMultiplayer = (from: "menu" | "pause") => {
    sub("multiplayer", from);
    if (engine && settings && engine.net.state.status === "offline") {
      engine.net.connect(settings.name, settings.suit, settings.serverUrl);
      engine.net.send({ t: "list" });
    }
  };

  // joining a room drops you straight into the city
  const room = net?.room ?? null;
  const lastRoom = useRef<string | null>(null);
  useEffect(() => {
    if (room && room !== lastRoom.current && screenRef.current === "multiplayer") {
      engineRef.current?.setPlaying(true);
      setScreen("play");
    }
    lastRoom.current = room;
  }, [room]);

  const rootStyle = settings ? ({ "--ui": settings.uiScale, width: `${settings.viewport}%`, height: `${settings.viewport}%` } as React.CSSProperties) : undefined;
  const inGame = screen === "play" || screen === "pause";

  return (
    <div className="shell" ref={shell}>
      <div className="stage" style={rootStyle}>
        <div className="canvas-host" ref={host} />

        {screen === "loading" && (
          <div className="loading">
            <h1 className="logo">SKYTHREAD</h1>
            <p>{error ? t("webglError") : t("loading")}</p>
          </div>
        )}

        {screen === "menu" && settings && (
          <div className="menu">
            <header>
              <h1 className="logo">SKYTHREAD</h1>
              <p className="tagline">{t("tagline")}</p>
            </header>
            <nav>
              <button onClick={play}>{t("play")}</button>
              <button onClick={() => openMultiplayer("menu")}>{t("multiplayer")}</button>
              <button onClick={() => sub("suits", "menu")}>{t("suits")}</button>
              <button onClick={() => sub("settings", "menu")}>{t("settings")}</button>
              <button onClick={() => sub("credits", "menu")}>{t("credits")}</button>
            </nav>
            <button className="lang" onClick={() => change({ ...settings, lang: settings.lang === "en" ? "vi" : "en" })}>
              {settings.lang === "en" ? "ENG · vie" : "eng · VIE"}
            </button>
          </div>
        )}

        {inGame && hud && <Hud data={hud} t={t} room={net?.room ?? null} ping={net?.ping ?? 0} />}
        {screen === "play" && engine && settings && touch && <TouchControls engine={engine} settings={settings} t={t} combat={!!hud?.combat} />}
        {screen === "play" && touch && (
          <button className="pause-btn" aria-label={t("paused")} onClick={() => { engine?.setPaused(true); setScreen("pause"); }}>❚❚</button>
        )}
        {screen === "play" && !touch && hud && !hud.locked && <div className="hint">{t("clickToLook")}</div>}

        {screen === "pause" && (
          <div className="panel pause">
            <h2>{t("paused")}</h2>
            {net?.room && <p className="note">{t("pausedNote")}</p>}
            <button className="primary" onClick={resume}>{t("resume")}</button>
            <button onClick={() => openMultiplayer("pause")}>{t("multiplayer")}</button>
            <button onClick={() => sub("suits", "pause")}>{t("suits")}</button>
            <button onClick={() => sub("settings", "pause")}>{t("settings")}</button>
            <button onClick={quit}>{t("quit")}</button>
            <h3>{t("howTo")}</h3>
            <ControlsList t={t} />
          </div>
        )}

        {(screen === "settings" || screen === "suits" || screen === "credits" || screen === "multiplayer") && settings && (
          <div className="panel">
            <div className="panel-head">
              <h2>{t(screen)}</h2>
              <button onClick={() => go(back)}>← {t("back")}</button>
            </div>

            {screen === "settings" && (
              <SettingsPanel settings={settings} t={t} onChange={change} onEditLayout={() => setEditing(true)} onFullscreen={fullscreen} />
            )}

            {screen === "suits" && (
              <div className="suit-grid">
                {SUIT_IDS.map((id) => {
                  const s = SUITS[id];
                  const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;
                  return (
                    <button key={id} className={settings.suit === id ? "on" : ""} onClick={() => { click(); change({ ...settings, suit: id }); }}>
                      <i style={{ background: `linear-gradient(135deg, ${hex(s.primary)} 0 55%, ${hex(s.secondary)} 55% 82%, ${hex(s.accent)} 82%)` }} />
                      {s.name}
                    </button>
                  );
                })}
              </div>
            )}

            {screen === "credits" && <p className="credits">{t("creditsBody")}</p>}

            {screen === "multiplayer" && engine && (
              <div className="mp">
                <p className={`status ${net?.status ?? "offline"}`}>
                  ● {t(net?.status ?? "offline")}{net?.status === "connected" && net.ping ? ` · ${net.ping} ms` : ""}
                </p>
                {net?.mode === "http" && <p className="note">{t("httpMode")}</p>}
                <label className="row">
                  <span>{t("playerName")}</span>
                  <input type="text" maxLength={18} value={settings.name} onChange={(e) => change({ ...settings, name: e.target.value })} onBlur={() => {
                    if (!engine.net.state.room) engine.net.connect(settings.name, settings.suit, settings.serverUrl);
                  }} />
                </label>
                {net?.room ? (
                  <>
                    <p className="room-code">{t("roomCode")}: <strong>{net.room}</strong></p>
                    <h3>{t("players")} ({net.players.length})</h3>
                    <ul className="players">
                      {net.players.map((p) => (
                        <li key={p.id}>{p.name}{p.id === net.id ? " ★" : ""}{p.away ? ` (${t("away")})` : ""}</li>
                      ))}
                    </ul>
                    <button onClick={() => engine.net.send({ t: "leave" })}>{t("leave")}</button>
                    <button className="primary" onClick={back === "pause" ? resume : play}>{t("play")}</button>
                  </>
                ) : (
                  <>
                    <div className="buttons">
                      <button className="primary" onClick={() => { click(); engine.net.send({ t: "create", public: true }); }}>{t("createPublic")}</button>
                      <button onClick={() => { click(); engine.net.send({ t: "create", public: false }); }}>{t("createPrivate")}</button>
                    </div>
                    <form className="buttons" onSubmit={(e) => { e.preventDefault(); click(); if (code) engine.net.send({ t: "join", code }); }}>
                      <input type="text" placeholder={t("roomCode")} maxLength={5} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
                      <button type="submit">{t("join")}</button>
                    </form>
                    <h3>{t("publicRooms")} <button className="small" onClick={() => engine.net.send({ t: "list" })}>{t("refresh")}</button></h3>
                    {net?.rooms.length ? (
                      <ul className="players">
                        {net.rooms.map((r) => (
                          <li key={r.code}>
                            <span>{r.code} · {r.players}/{r.max}</span>
                            <button className="small" onClick={() => engine.net.send({ t: "join", code: r.code })}>{t("join")}</button>
                          </li>
                        ))}
                      </ul>
                    ) : <p className="note">{t("noRooms")}</p>}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {editing && settings && <LayoutEditor settings={settings} t={t} onChange={change} onClose={() => setEditing(false)} />}
        {net?.status === "reconnecting" && <div className="banner">{t("reconnecting")}</div>}
        {toast && <div className="toast" key={toast.id}>{toast.text}</div>}
        {touch && portrait && !allowPortrait && (
          <div className="rotate">
            <b>⟳</b>
            <p>{t("rotate")}</p>
            <button onClick={() => setAllowPortrait(true)}>{t("rotateAnyway")}</button>
          </div>
        )}
      </div>
    </div>
  );
}

function screen_orientation() {
  return typeof screen !== "undefined" ? screen.orientation : undefined;
}
