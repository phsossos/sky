import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { CityDirector, isThreat, type ActionKind, type CityFx, type CrimeType, type EntView } from "@/shared/incidents";
import { SUIT_IDS, type MoveState, type Vec3T } from "@/shared/protocol";
import { SPAWN } from "@/shared/room-core";
import { GameAudio } from "./audio/audio";
import { Arms, type ArmsState } from "./character/armRig";
import { HeroBody } from "./character/bodyModel";
import type { PoseName } from "./character/handPoses";
import { Effects, WebLine } from "./fx/vfx";
import { NetClient } from "./net/client";
import { CityActors } from "./npc/cityActors";
import { Crowd } from "./npc/crowd";
import { collideBox, collideCar, TrafficView, type Obstacle } from "./world/traffic";
import { createBody, EYE, findAnchor, forwardOf, moveStateOf, step, type Input } from "./physics/controller";
import { getCity, raycast } from "./world/cityData";
import { CityView } from "./world/cityRender";
import { Sky } from "./world/sky";
import type { Settings, TouchButton } from "./settings";

export interface Hud {
  speed: number;
  altitude: number;
  glimmers: number;
  total: number;
  x: number;
  z: number;
  yaw: number;
  canSwing: boolean;
  locked: boolean;
  fps: number;
  others: { id: string; x: number; z: number; name: string }[];
  composure: number;
  xp: number;
  events: { id: number; type: CrimeType; phase: string; x: number; z: number; dist: number; bearing: number; police: boolean }[];
  combat: boolean;
  warning: boolean;
  swinging: boolean;
}

export interface EngineEvents {
  hud: (h: Hud) => void;
  notice: (key: string, extra?: string) => void;
  pause: () => void;
  net: () => void;
  netNotice: (kind: "player_join" | "player_leave" | "error", detail: string) => void;
}

const HOURS = { morning: 8.2, noon: 12.5, golden: 17.1, night: 22.5 };
/** Menu shot: a mast high above the tallest roof south of midtown, skyline behind. */
function findPerch() {
  let best = { x: 0, y: 140, z: 300, roof: 0 };
  for (const b of getCity().boxes) {
    if (b.chunk < 0 || b.style === 5 || b.minZ < 230 || b.minZ > 430 || Math.abs(b.minX) > 220) continue;
    if (b.maxY > best.roof && b.maxY < 175) best = { x: b.minX + 3, y: b.maxY + 20, z: b.minZ + 3, roof: b.maxY };
  }
  return best;
}

interface Remote {
  body: HeroBody;
  line: WebLine;
  label: THREE.Sprite;
  anchored: boolean;
  last: THREE.Vector3;
  suit: string;
  speed: number;
}

export class Engine {
  readonly audio = new GameAudio();
  readonly net: NetClient;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private handScene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(78, 1, 0.1, 6000);
  private handCamera = new THREE.PerspectiveCamera(66, 1, 0.01, 5);
  private composer: EffectComposer | null = null;
  private composerKey = "";
  private city = getCity();
  private view: CityView;
  private sky: Sky;
  private arms: Arms;
  private handSun = new THREE.DirectionalLight(0xffffff, 2);
  private handHemi = new THREE.HemisphereLight(0xcfe0ff, 0x6a5540, 1.2);
  private effects = new Effects();
  private line: WebLine;
  private burstLines: WebLine[];
  private hero: HeroBody;
  private remotes = new Map<string, Remote>();
  private body = createBody(SPAWN);
  private perch = findPerch();
  private yaw = 0;
  private pitch = -0.12;
  private keys = new Set<string>();
  private mouse = { l: false, r: false };
  private edges = new Set<string>();
  touch = { x: 0, y: 0, held: new Set<TouchButton>() };
  playing = false;
  paused = false;
  private collected = new Set<number>();
  private timers = { castL: 0, castR: 0, punch: 0, trick: 0, interact: 0, landing: 0, released: 0, burst: 0, shake: 0, heavy: 0, dodge: 0, web: 0, flash: 0 };
  readonly traffic = new TrafficView();
  readonly crowd = new Crowd(getCity());
  readonly actors = new CityActors();
  director: CityDirector | null = null;
  private cityAcc = 0;
  private wasRoom = false;
  private composure = 100;
  private xp = Number(globalThis.localStorage?.getItem("skythread.xp")) || 0;
  private serverXp = 0;
  private target: number | null = null;
  private pending: { kind: ActionKind; id: number; at: number; until: number } | null = null;
  private latch = { l: false, r: false };
  private lag = new THREE.Vector3();
  private prevVel = new THREE.Vector3();
  private anchorPreview: Vec3T | null = null;
  private previewAt = 0;
  private marker = document.createElement("div");
  private tag = document.createElement("div");
  private flash = document.createElement("div");
  private punchHand: 0 | 1 = 1;
  private bob = 0;
  private lookVel = { x: 0, y: 0 };
  private time = 0;
  private hour = 17.1;
  private dip = 0;
  private roll = 0;
  private acc = 0;
  private last = 0;
  private raf = 0;
  private hudAt = 0;
  private netAt = 0;
  private frameMs = 16;
  private resScale = 1;
  private resAt = 0;
  private locked = false;
  private moveState: MoveState = "idle";
  private cleanup: (() => void)[] = [];
  private tmpV = new THREE.Vector3();
  private emitterW = new THREE.Vector3();

  constructor(private host: HTMLElement, public settings: Settings, private events: EngineEvents) {
    this.renderer = new THREE.WebGLRenderer({ antialias: settings.graphics.aa, powerPreference: "high-performance" });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.autoClear = false;
    this.renderer.domElement.style.cssText = "display:block;width:100%;height:100%;touch-action:none";
    host.appendChild(this.renderer.domElement);

    this.view = new CityView(this.city);
    this.sky = new Sky(this.renderer);
    this.scene.fog = this.sky.fog;
    this.scene.add(this.view.group, this.sky.group, this.effects.group, this.traffic.group, this.crowd.group, this.actors.group);
    this.marker.className = "anchor-mark";
    this.tag.className = "target-tag";
    this.tag.innerHTML = "<span></span><i><b></b></i>";
    this.flash.className = "hurt-flash";
    host.append(this.flash, this.marker, this.tag);
    this.line = new WebLine(this.scene);
    this.burstLines = [new WebLine(this.scene), new WebLine(this.scene)];

    this.arms = new Arms(settings.suit);
    this.handScene.add(this.arms.group, this.handSun, this.handHemi);

    this.hero = new HeroBody(settings.suit);
    this.hero.group.position.set(this.perch.x, this.perch.y, this.perch.z);
    this.hero.group.rotation.y = 2.45;
    this.scene.add(this.hero.group);
    this.addPerchLedge();

    this.net = new NetClient({
      change: () => events.net(),
      joined: (p) => this.teleport(p),
      correct: (p) => this.teleport(p),
      notice: (k, d) => events.netNotice(k, d),
      city: (city, composure, xp) => {
        if (!this.net.state.room) return;
        this.actors.apply(city);
        this.composure = composure;
        // the server's running total survives reconnects, so no reward is lost or doubled
        if (xp > this.serverXp) this.addXp(xp - this.serverXp);
        this.serverXp = xp;
      },
      fx: (fx) => this.processFx(fx),
    });

    this.bindInput();
    this.apply(settings);
    this.last = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      this.frame(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** A steel beam on a mast: the hero's lookout in the menu shot. */
  private addPerchLedge() {
    const { x, y, z, roof } = this.perch;
    const steel = new THREE.MeshStandardMaterial({ color: 0x3a3f48, metalness: 0.8, roughness: 0.4 });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 2.6, 20), steel);
    beam.rotation.z = Math.PI / 2;
    beam.position.set(x + 0.55, y - 0.22, z);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.45, y - roof, 8), steel);
    mast.position.set(x + 1.7, (y + roof) / 2 - 0.25, z);
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.07, 8, 24), steel);
    collar.rotation.y = Math.PI / 2;
    collar.position.set(x + 1.7, y - 0.22, z);
    beam.castShadow = mast.castShadow = true;
    this.scene.add(beam, mast, collar);
  }

  apply(s: Settings) {
    this.settings = s;
    const g = s.graphics;
    this.renderer.shadowMap.enabled = g.shadows > 0;
    const size = [512, 1024, 2048, 4096][g.shadows];
    if (this.sky.sun.shadow.mapSize.x !== size) {
      this.sky.sun.shadow.mapSize.set(size, size);
      this.sky.sun.shadow.map?.dispose();
      this.sky.sun.shadow.map = null;
    }
    this.sky.sun.castShadow = g.shadows > 0;
    this.view.uniforms.uDetail.value = g.textures;
    this.audio.setVolumes(s.volumes);
    this.arms.setSuit(s.suit);
    this.hero.setSuit(s.suit);
    this.net.send({ t: "suit", suit: s.suit });
    this.resScale = 1;
    this.composerKey = "";
    this.resize();
  }

  resize() {
    const w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight);
    const g = this.settings.graphics;
    const ratio = Math.min(window.devicePixelRatio || 1, 2) * g.resolution * this.resScale;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = this.handCamera.aspect = w / h;
    this.handCamera.updateProjectionMatrix();
    const key = `${g.post}:${g.aa}:${w}x${h}:${ratio.toFixed(2)}`;
    if (key === this.composerKey) return;
    this.composerKey = key;
    this.composer?.dispose();
    this.composer = null;
    if (!g.post) return;
    const target = new THREE.WebGLRenderTarget(w * ratio, h * ratio, { type: THREE.HalfFloatType, samples: g.aa ? 4 : 0 });
    const composer = new EffectComposer(this.renderer, target);
    composer.setPixelRatio(ratio);
    composer.setSize(w, h);
    const hands = new RenderPass(this.handScene, this.handCamera);
    hands.clear = false;
    hands.clearDepth = true;
    composer.addPass(new RenderPass(this.scene, this.camera));
    composer.addPass(hands);
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(w / 2, h / 2), 0.32, 0.5, 0.92));
    composer.addPass(new OutputPass());
    this.composer = composer;
  }

  private bindInput() {
    const on = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void, target: Window | Document | HTMLElement = window) => {
      target.addEventListener(type, fn as EventListener);
      this.cleanup.push(() => target.removeEventListener(type, fn as EventListener));
    };
    const canvas = this.renderer.domElement;
    on("keydown", (e) => {
      if (!this.playing || e.target instanceof HTMLInputElement) return;
      if (e.code === "Escape" || e.code === "KeyP") {
        if (!e.repeat) this.events.pause();
        return;
      }
      if (this.paused) return;
      if (e.code === "Space" || e.code.startsWith("Arrow")) e.preventDefault();
      if (!e.repeat) {
        this.edges.add(e.code);
        if (e.code === "KeyQ") this.pressSwing("l");
        if (e.code === "KeyR") this.pressSwing("r");
      }
      this.keys.add(e.code);
    });
    on("keyup", (e) => this.keys.delete(e.code));
    on("blur", () => this.releaseAll());
    on("pagehide", () => this.net.close());
    on("resize", () => this.resize());
    on("mousedown", (e) => {
      if (!this.playing || this.paused) return;
      this.audio.unlock();
      if (!this.locked) {
        void (canvas.requestPointerLock?.() as unknown as Promise<void> | undefined)?.catch?.(() => {});
      }
      if (e.button === 0) { this.mouse.l = true; this.pressSwing("l"); }
      if (e.button === 2) { this.mouse.r = true; this.pressSwing("r"); }
    }, canvas);
    on("mouseup", (e) => {
      if (e.button === 0) this.mouse.l = false;
      if (e.button === 2) this.mouse.r = false;
    });
    on("contextmenu", (e) => e.preventDefault(), canvas);
    on("mousemove", (e) => {
      if (!this.playing || this.paused) return;
      // drag-look works where pointer lock is unavailable (embedded previews)
      if (this.locked || e.buttons) this.look(e.movementX, e.movementY, 0.0022 * this.settings.sensitivity);
    });
    document.addEventListener("pointerlockchange", this.onLock);
    this.cleanup.push(() => document.removeEventListener("pointerlockchange", this.onLock));
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(this.host);
    this.cleanup.push(() => ro.disconnect());
  }

  private onLock = () => {
    const was = this.locked;
    this.locked = document.pointerLockElement === this.renderer.domElement;
    if (was && !this.locked && this.playing && !this.paused) this.events.pause();
  };

  look(dx: number, dy: number, k: number) {
    this.yaw -= dx * k;
    this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch - dy * k * (this.settings.invertY ? -1 : 1)));
    this.lookVel.x += dx * 0.05;
    this.lookVel.y += dy * 0.05;
  }

  setStick(x: number, y: number) {
    this.touch.x = x;
    this.touch.y = y;
  }

  press(b: TouchButton) {
    this.audio.unlock();
    this.touch.held.add(b);
    this.edges.add("touch:" + b);
    if (b === "swing") this.pressSwing("r");
  }
  unpress(b: TouchButton) {
    this.touch.held.delete(b);
  }

  private releaseAll() {
    this.keys.clear();
    this.edges.clear();
    this.mouse.l = this.mouse.r = false;
    this.touch.held.clear();
    this.touch.x = this.touch.y = 0;
    this.latch.l = this.latch.r = false;
    this.pending = null;
  }

  private pressSwing(side: "l" | "r") {
    if (this.settings.swingToggle) this.latch[side] = !this.latch[side];
  }

  setPlaying(playing: boolean) {
    this.playing = playing;
    this.paused = false;
    this.releaseAll();
    this.hero.group.visible = !playing;
    if (!playing) {
      this.director = null;
      this.actors.clear();
      this.marker.style.display = this.tag.style.display = "none";
    }
    if (!playing && document.pointerLockElement) document.exitPointerLock();
  }

  setPaused(p: boolean) {
    this.paused = p;
    this.releaseAll();
    if (p && document.pointerLockElement) document.exitPointerLock();
    if (!p && !("ontouchstart" in window)) {
      void (this.renderer.domElement.requestPointerLock?.() as unknown as Promise<void> | undefined)?.catch?.(() => {});
    }
  }

  private teleport(p: Vec3T) {
    this.body.pos = [...p];
    this.body.vel = [0, 0, 0];
    this.body.mode = "air";
    this.body.anchor = null;
    this.body.lastRoof = [...p];
    this.line.clear();
    for (const l of this.burstLines) l.clear();
  }

  private input(): Input {
    const k = this.keys, t = this.touch, e = this.edges;
    const has = (c: string) => (k.has(c) ? 1 : 0);
    const stick = this.settings.stickSensitivity;
    const clamp = (v: number) => Math.max(-1, Math.min(1, v));
    return {
      moveX: clamp(has("KeyD") + has("ArrowRight") - has("KeyA") - has("ArrowLeft") + t.x * stick),
      moveY: clamp(has("KeyW") + has("ArrowUp") - has("KeyS") - has("ArrowDown") + t.y * stick),
      yaw: this.yaw,
      pitch: this.pitch,
      sprint: k.has("ShiftLeft") || k.has("ShiftRight") || t.held.has("sprint"),
      jump: e.has("Space") || e.has("touch:jump"),
      swingL: this.settings.swingToggle ? this.latch.l : this.mouse.l || k.has("KeyQ"),
      swingR: this.settings.swingToggle ? this.latch.r : this.mouse.r || k.has("KeyR") || t.held.has("swing"),
      assist: this.settings.swingMode !== "advanced",
      zip: e.has("KeyF") || e.has("touch:zip"),
      wall: e.has("KeyE") || e.has("touch:interact"),
    };
  }

  private actions() {
    const e = this.edges, t = this.timers, b = this.body;
    this.combat();
    if (e.has("Space") || e.has("touch:jump")) this.latch.l = this.latch.r = false;
    if ((e.has("KeyT") || e.has("touch:trick")) && b.mode !== "ground" && t.trick <= 0) t.trick = 0.75;
    if (e.has("KeyE") || e.has("touch:interact")) t.interact = 0.4;
    // both lines forward: a short pull in the view direction
    if ((e.has("KeyG") || (e.has("touch:zip") && this.touch.held.has("sprint"))) && t.burst <= 0) {
      const dir = forwardOf(this.yaw, this.pitch);
      const eye = this.eye();
      const hit = raycast(this.city, [eye.x, eye.y, eye.z], dir, 120);
      if (hit) {
        t.burst = 1.2;
        t.castL = t.castR = 0.35;
        for (let i = 0; i < 3; i++) b.vel[i] += dir[i] * 18;
        if (b.mode === "ground") { b.pos[1] += 0.3; b.vel[1] += 7; b.mode = "air"; }
        const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
        this.burstLines.forEach((l, i) => l.fire(new THREE.Vector3(...hit.point).addScaledVector(right, i ? 0.6 : -0.6), eye));
        this.audio.shoot();
        this.audio.attach();
      } else this.events.notice("noAnchor");
    }
  }

  // ------------------------------------------------------------------ combat
  private combat() {
    const e = this.edges, t = this.timers, b = this.body;
    if ((e.has("KeyC") || e.has("touch:dodge")) && t.dodge <= 0) {
      t.dodge = 0.8;
      this.sendAction("dodge");
      const i = this.input();
      const mx = i.moveX, my = i.moveX || i.moveY ? i.moveY : -1;
      const dx = -Math.sin(this.yaw) * my + Math.cos(this.yaw) * mx, dz = -Math.cos(this.yaw) * my - Math.sin(this.yaw) * mx;
      const l = Math.hypot(dx, dz) || 1;
      b.vel[0] += (dx / l) * 17;
      b.vel[2] += (dz / l) * 17;
      if (b.mode === "ground") { b.vel[1] = 4.5; b.pos[1] += 0.05; b.mode = "air"; }
      this.audio.whoosh();
    }
    if ((e.has("KeyV") || e.has("touch:punch")) && t.punch <= 0 && t.heavy <= 0) this.strike("light");
    if ((e.has("KeyB") || e.has("touch:heavy")) && t.heavy <= 0 && t.punch <= 0) this.strike("heavy");
    if ((e.has("KeyX") || e.has("touch:web")) && t.web <= 0) {
      t.web = 0.9;
      t.castR = 0.28;
      const target = this.pickTarget(32, true);
      const eye = this.eye();
      const at = target ? this.chest(target) : eye.clone().add(new THREE.Vector3(...forwardOf(this.yaw, this.pitch)).multiplyScalar(14));
      this.burstLines[0].fire(at, eye);
      this.audio.shoot();
      if (target) this.pending = { kind: "web", id: target.i, at: this.time + 0.14, until: this.time + 0.3 };
      else this.events.notice("noTarget");
    }
  }

  /** startup → active (hit sent) → recovery, with a short assisted lunge or aerial dive. */
  private strike(kind: "light" | "heavy") {
    const t = this.timers, b = this.body;
    const airborne = b.mode !== "ground" && b.pos[1] > 0.9;
    const target = this.pickTarget(airborne ? 16 : 6.5);
    let action: ActionKind = kind;
    if (kind === "light") { t.punch = 0.3; this.punchHand = this.punchHand ? 0 : 1; }
    else t.heavy = 0.62;
    let startup = kind === "light" ? 0.08 : 0.3, window = 0.18;
    this.audio.whoosh();
    if (target) {
      const to = this.chest(target).sub(new THREE.Vector3(b.pos[0], b.pos[1] + 1, b.pos[2]));
      const flat = Math.hypot(to.x, to.z) || 1;
      if (airborne && b.pos[1] < 14) {
        action = "aerial";
        to.y += 0.7; // arrive above the suspect, not at their feet
        to.normalize().multiplyScalar(24);
        b.vel = [to.x, to.y, to.z];
        b.mode = "air";
        b.anchor = null;
        window = 0.7;
      } else if (flat > 2) {
        const v = Math.min(13, (flat - 1.4) * 6);
        b.vel[0] = (to.x / flat) * v;
        b.vel[2] = (to.z / flat) * v;
      }
      this.pending = { kind: action, id: target.i, at: this.time + startup, until: this.time + startup + window };
    } else {
      const eye = this.eye();
      const hit = raycast(this.city, [eye.x, eye.y, eye.z], forwardOf(this.yaw, this.pitch), 2.2);
      if (hit) { this.effects.burst(new THREE.Vector3(...hit.point), 18, 2); this.audio.punch(); }
    }
  }

  private updatePending() {
    const p = this.pending;
    if (!p || this.time < p.at) return;
    const actor = this.actors.actors.get(p.id);
    if (!actor) { this.pending = null; return; }
    if (p.kind === "aerial" && this.time < p.until) {
      const d = Math.hypot(actor.view.x - this.body.pos[0], actor.view.z - this.body.pos[2]);
      if (d > 3.5) return;
    }
    this.sendAction(p.kind, p.id);
    if (p.kind === "aerial") { this.body.vel[0] *= 0.2; this.body.vel[2] *= 0.2; this.timers.shake = 0.3; }
    this.pending = null;
  }

  private sendState(now = performance.now()) {
    const b = this.body;
    this.netAt = now;
    this.net.send({
      t: "state",
      p: [...b.pos], v: [...b.vel], yaw: this.yaw, pitch: this.pitch,
      st: this.moveState, anchor: b.mode === "swing" || b.mode === "zip" ? b.anchor : null, hand: b.hand,
    });
  }

  private sendAction(kind: ActionKind, id?: number) {
    if (this.net.state.room) {
      this.sendState();
      this.net.send({ t: "act", kind, target: id });
    } else if (this.director) {
      this.director.act({ id: "local", pos: [...this.body.pos] }, kind, id);
      this.processFx(this.director.drain());
      this.actors.apply(this.director.view());
    }
  }

  private chest(v: EntView) {
    return new THREE.Vector3(v.x, v.k === "getaway" ? 0.9 : 1.2, v.z);
  }

  /** Nearest suspect in front of the camera; aimed actions use a tighter cone. */
  private pickTarget(range: number, aimed = false): EntView | null {
    let best: EntView | null = null, score = Infinity;
    const forward = new THREE.Vector3(...forwardOf(this.yaw, this.pitch));
    const eye = this.eye();
    const cone = aimed ? (this.settings.swingMode === "advanced" ? 0.14 : 0.45) : 0.85;
    for (const actor of this.actors.actors.values()) {
      const v = actor.view;
      // a suspect behind the wheel is hidden, but the car itself can be webbed
      if (!isThreat(v) || (v.k === "criminal" && v.s === "drive") || (v.k === "getaway" && !aimed)) continue;
      const to = this.chest(v).sub(eye);
      const d = to.length();
      if (d > range) continue;
      const flat = new THREE.Vector3(to.x, 0, to.z).normalize();
      const angle = aimed ? forward.angleTo(to) : new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).angleTo(flat);
      if (angle > cone && !(d < 3 && !aimed)) continue;
      const s = d * 0.6 + angle * 9;
      if (s < score) { score = s; best = v; }
    }
    return best;
  }

  private addXp(n: number) {
    this.xp += n;
    globalThis.localStorage?.setItem("skythread.xp", String(this.xp));
    this.events.notice("reward", `+${n} XP`);
  }

  private processFx(list: CityFx[]) {
    const me = this.net.state.room ? this.net.state.id : "local";
    for (const f of list) {
      if (f.kind === "hit") {
        this.actors.hit(f.target, this.time);
        const actor = this.actors.actors.get(f.target);
        if (actor) this.effects.burst(this.chest(actor.view), f.strength === "light" ? 7 : 18, 1.6);
        if (f.by === me) {
          if (f.strength !== "web") this.audio.impact(f.strength !== "light");
          else this.audio.attach();
          this.timers.shake = Math.max(this.timers.shake, f.strength === "light" ? 0.14 : 0.3);
          if (f.strength === "counter") this.events.notice("counter");
        } else {
          const remote = this.remotes.get(f.by);
          if (remote && f.strength !== "web") remote.body.action = { anim: f.strength === "light" ? "punchR" : "kick", until: this.time + 0.36, length: 0.36 };
          if (actor && actor.root.position.distanceTo(this.camera.position) < 25) this.audio.impact(false);
        }
      } else if (f.kind === "hurt" && f.to === me) {
        this.composure = f.composure;
        this.timers.shake = 0.4;
        this.timers.flash = 0.45;
        this.audio.hurt();
        const from = this.actors.actors.get(f.from);
        if (from) {
          const dx = this.body.pos[0] - from.view.x, dz = this.body.pos[2] - from.view.z, d = Math.hypot(dx, dz) || 1;
          const push = f.composure <= 0 ? 14 : 4;
          this.body.vel[0] += (dx / d) * push;
          this.body.vel[2] += (dz / d) * push;
        }
      } else if (f.kind === "dodged" && f.to === me) this.events.notice("dodged");
      else if (f.kind === "report") { this.events.notice(`report_${f.type}`); this.audio.notify(); }
      else if (f.kind === "secured") { this.events.notice("secured"); this.audio.collect(); }
      else if (f.kind === "failed") this.events.notice("failed");
      else if (f.kind === "reward" && f.to === me && !this.net.state.room) this.addXp(f.xp);
    }
  }

  // ------------------------------------------------------------------ living city
  private updateCity(dt: number, now: number) {
    const inRoom = !!this.net.state.room;
    if (inRoom !== this.wasRoom) {
      this.wasRoom = inRoom;
      this.director = null;
      this.actors.clear();
    }
    const b = this.body;
    if (!inRoom && this.playing && !this.paused) {
      this.director ??= new CityDirector(1 + (Math.floor(now) % 99991));
      this.cityAcc += dt;
      let stepped = false;
      while (this.cityAcc >= 0.1) {
        this.director.step(0.1, [{ id: "local", pos: [...b.pos] }]);
        this.cityAcc -= 0.1;
        stepped = true;
      }
      if (stepped) {
        this.actors.apply(this.director.view());
        this.composure = this.director.composure("local");
        this.processFx(this.director.drain());
      }
    }
    this.updatePending();

    const g = this.settings.graphics;
    this.crowd.group.visible = this.playing;
    const obstacles: Obstacle[] = [];
    if (this.playing) {
      this.crowd.update(dt, this.time, b, this.camera.position, g.npcs, this.actors.state);
      if (b.pos[1] < 2.5) obstacles.push({ x: b.pos[0], z: b.pos[2], r: 0.6 });
      for (const c of this.crowd.list) if (c.y === 0 && c.activity === "walk") obstacles.push({ x: c.x, z: c.z, r: 0.3 });
      for (const a of this.actors.actors.values()) obstacles.push({ x: a.view.x, z: a.view.z, r: a.vehicle ? 2.4 : 0.4, siren: a.view.k === "copcar" });
    }
    this.traffic.update(dt, this.time, this.camera.position, g.viewDistance, g.effects, obstacles);
    if (this.playing) {
      for (const car of this.traffic.near(b.pos[0], b.pos[2])) collideCar(b, car);
      for (const a of this.actors.actors.values()) if (a.vehicle && a.view.v < 6) {
        const alongX = Math.abs(Math.sin(a.view.h)) > 0.7;
        collideBox(b, a.view.x, a.view.z, alongX ? 2.45 : 1.02, alongX ? 1.02 : 2.45, 1.8);
      }
    }
    this.actors.update(dt, this.time, this.camera.position, this.target);
    this.audio.siren(this.playing ? this.actors.sirenNear : 0, this.time);
    if (this.playing) this.audio.crowd(this.crowd.list.filter((c) => Math.hypot(c.x - b.pos[0], c.z - b.pos[2]) < 16 && b.pos[1] < 8).length, this.time);
  }

  /** Aim marker for the next line and the health tag over the current suspect. */
  private updateOverlays(now: number) {
    const b = this.body;
    const active = this.playing && !this.paused;
    if (active && now - this.previewAt > 80) {
      this.previewAt = now;
      const assist = this.settings.swingMode !== "advanced";
      this.anchorPreview = findAnchor(this.city, b.pos, this.yaw, this.pitch, 1, assist) ?? (assist ? findAnchor(this.city, b.pos, this.yaw, this.pitch, 0, assist) : null);
      this.target = this.pickTarget(32)?.i ?? null;
    }
    const w = this.host.clientWidth, h = this.host.clientHeight;
    const place = (el: HTMLElement, at: THREE.Vector3 | null) => {
      const v = at?.project(this.camera);
      if (!v || v.z > 1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05) { el.style.display = "none"; return false; }
      el.style.display = "block";
      el.style.transform = `translate(-50%, -50%) translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px)`;
      return true;
    };
    place(this.marker, active && this.anchorPreview && b.mode !== "swing" ? new THREE.Vector3(...this.anchorPreview) : null);
    const actor = active && this.target !== null ? this.actors.actors.get(this.target) : undefined;
    if (place(this.tag, actor ? new THREE.Vector3(actor.root.position.x, actor.vehicle ? 2.1 : 2.3, actor.root.position.z) : null) && actor) {
      const bar = this.tag.querySelector("b")!;
      bar.style.width = `${Math.round(actor.view.hp * 100)}%`;
      this.tag.querySelector("span")!.textContent = `${Math.round(Math.hypot(actor.view.x - b.pos[0], actor.view.z - b.pos[2]))} m`;
    }
    this.flash.style.opacity = String(Math.min(1, this.timers.flash * 2.2));
  }

  private eye() {
    return new THREE.Vector3(this.body.pos[0], this.body.pos[1] + EYE - this.dip, this.body.pos[2]);
  }

  private handleEvents() {
    const b = this.body;
    for (const ev of b.events.splice(0)) {
      if (ev.type === "attach") {
        this.line.fire(new THREE.Vector3(...ev.point), this.eye());
        this.audio.shoot();
        this.audio.attach();
        if (ev.hand === 0) this.timers.castL = 0.2;
        else this.timers.castR = 0.2;
      } else if (ev.type === "zip") {
        this.line.fire(new THREE.Vector3(...ev.point), this.eye());
        this.audio.shoot();
        this.timers.castL = this.timers.castR = 0.25;
      } else if (ev.type === "release") {
        this.timers.released = 0.28;
        this.audio.release();
      } else if (ev.type === "noanchor") this.events.notice("noAnchor");
      else if (ev.type === "jump") this.audio.jump();
      else if (ev.type === "land") {
        this.audio.land(ev.speed);
        this.timers.landing = Math.min(0.45, 0.12 + ev.speed * 0.008);
        this.dip = Math.min(0.5, ev.speed * 0.014);
        this.timers.shake = Math.min(0.5, ev.speed / 80);
        if (ev.speed > 8) this.effects.burst(new THREE.Vector3(...b.pos), Math.min(60, ev.speed * 1.6), 3);
      } else if (ev.type === "respawn") this.events.notice("respawned");
    }
  }

  private collect() {
    const [x, y, z] = this.body.pos;
    this.city.glimmers.forEach((g, i) => {
      if (!this.collected.has(i) && Math.hypot(g[0] - x, g[1] - y - 1, g[2] - z) < 2.6) {
        this.collected.add(i);
        this.audio.collect();
        this.events.notice("glimmer");
      }
    });
  }

  private frame(now: number) {
    const g = this.settings.graphics;
    if (g.fpsLimit && now - this.last < 1000 / g.fpsLimit - 1.5) return;
    const raw = (now - this.last) / 1000;
    // a first rAF timestamp can predate construction, so never step backwards
    const dt = Math.max(0, Math.min(0.05, raw));
    this.last = now;
    this.time += dt;
    this.frameMs += (raw * 1000 - this.frameMs) * 0.05;
    if (g.dynamicRes && now - this.resAt > 2000 && this.time > 4) {
      this.resAt = now;
      const target = g.fpsLimit === 30 ? 33.4 : 16.7;
      const next = this.frameMs > target * 1.35 ? Math.max(0.55, this.resScale - 0.1) : this.frameMs < target * 1.1 ? Math.min(1, this.resScale + 0.05) : this.resScale;
      if (next !== this.resScale) { this.resScale = next; this.resize(); }
    }

    const s = this.settings;
    this.hour = !this.playing ? 17.35 : s.timeOfDay === "cycle" ? (this.hour + dt / 25) % 24 : HOURS[s.timeOfDay];
    const rain = s.rain ? 1 : 0;

    // fixed-step simulation; the local menu pauses only this player's input
    const t = this.timers;
    if (this.playing) {
      if (!this.paused) this.actions();
      this.acc += dt;
      let first = true;
      while (this.acc >= 1 / 120) {
        const input = this.input();
        if (!first) input.jump = input.zip = input.wall = false;
        step(this.city, this.body, input, 1 / 120);
        this.acc -= 1 / 120;
        first = false;
      }
      if (!first) this.edges.clear();
      this.handleEvents();
      this.collect();
    }
    this.updateCity(dt, now);
    for (const key of Object.keys(t) as (keyof typeof t)[]) t[key] = Math.max(0, t[key] - dt);
    this.dip *= Math.exp(-6 * dt);

    const b = this.body;
    const speed = Math.hypot(...b.vel);
    const input = this.input();
    this.moveState = t.trick > 0 ? "trick" : t.punch > 0 || t.heavy > 0 ? "punch" : t.landing > 0 ? "land" : moveStateOf(b, input);

    if (this.playing) this.updatePlayCamera(dt, speed);
    else this.updateMenuCamera(dt);
    this.camera.updateMatrixWorld();

    this.updateHands(dt, speed);
    this.updateRemotes(dt);
    this.hero.animate(dt, "menu", this.time, 0);

    const env = this.sky.update(this.hour, rain, this.time, this.camera.position, this.renderer);
    if (env) {
      this.scene.environment = this.handScene.environment = env;
      this.scene.environmentIntensity = 0.75;
      this.handScene.environmentIntensity = 0.55;
    }
    this.view.uniforms.uNight.value = this.sky.night;
    this.view.uniforms.uWet.value = rain;
    this.view.update(this.time, this.camera.position, g.viewDistance, g.viewDistance * 0.42, this.collected);
    this.updateOverlays(now);
    this.effects.update(dt, this.time, this.camera, this.tmpV.set(...b.vel).multiplyScalar(this.playing ? 1 : 0), g.effects, rain);
    this.audio.update(dt, this.playing ? speed : 0, b.pos[1], rain, this.playing);

    this.render();

    if (this.playing && this.net.state.room && now - this.netAt > (this.net.state.mode === "ws" ? 66 : 90)) this.sendState(now);
    if (now - this.hudAt > 90) {
      this.hudAt = now;
      this.events.hud({
        speed: Math.round(speed * 3.6),
        altitude: Math.round(Math.max(0, b.pos[1])),
        glimmers: this.collected.size,
        total: this.city.glimmers.length,
        x: b.pos[0], z: b.pos[2], yaw: this.yaw,
        canSwing: this.playing && (b.mode === "swing" || !!this.anchorPreview),
        swinging: b.mode === "swing",
        composure: Math.round(this.composure),
        xp: this.xp,
        events: (this.actors.state?.events ?? []).filter((e) => e.phase !== "closed").map((e) => ({
          id: e.id, type: e.type, phase: e.phase, x: e.x, z: e.z, police: e.police,
          dist: Math.round(Math.hypot(e.x - b.pos[0], e.z - b.pos[2])),
          bearing: Math.atan2(Math.sin(Math.atan2(-(e.x - b.pos[0]), -(e.z - b.pos[2])) - this.yaw), Math.cos(Math.atan2(-(e.x - b.pos[0]), -(e.z - b.pos[2])) - this.yaw)),
        })),
        combat: [...this.actors.actors.values()].some((a) => isThreat(a.view) && Math.hypot(a.view.x - b.pos[0], a.view.z - b.pos[2]) < 35),
        warning: [...this.actors.actors.values()].some((a) => a.view.s === "windup" && Math.hypot(a.view.x - b.pos[0], a.view.z - b.pos[2]) < 5),
        locked: this.locked,
        fps: Math.round(1000 / this.frameMs),
        others: this.net.state.players.filter((p) => p.id !== this.net.state.id).map((p) => ({ id: p.id, x: p.p[0], z: p.p[2], name: p.name })),
      });
    }
  }

  private updatePlayCamera(dt: number, speed: number) {
    const b = this.body, t = this.timers;
    if (b.mode === "ground" && speed > 1) {
      const before = Math.floor(this.bob / Math.PI);
      this.bob += dt * Math.min(15, 3 + speed * 0.85);
      if (Math.floor(this.bob / Math.PI) !== before) this.audio.step();
    }
    this.camera.position.copy(this.eye());
    if (b.mode === "ground") this.camera.position.y += Math.abs(Math.sin(this.bob)) * Math.min(0.07, speed * 0.005);
    // a small spring: the view trails sudden velocity changes and settles smoothly
    const vel = new THREE.Vector3(...b.vel);
    const change = vel.clone().sub(this.prevVel);
    this.prevVel.copy(vel);
    if (change.length() < 40) this.lag.addScaledVector(change, -0.012);
    this.lag.multiplyScalar(Math.exp(-7 * dt)).clampLength(0, 0.32);
    this.camera.position.add(this.lag);
    const shake = t.shake * this.settings.cameraShake;
    if (shake > 0) {
      this.camera.position.x += Math.sin(this.time * 47) * shake * 0.08;
      this.camera.position.y += Math.cos(this.time * 59) * shake * 0.08;
    }
    const side = b.vel[0] * Math.cos(this.yaw) - b.vel[2] * Math.sin(this.yaw);
    const targetRoll = b.mode === "swing" ? -side * 0.0035 : b.mode === "wall" && b.wallRun ? 0.08 : 0;
    this.roll += (targetRoll - this.roll) * Math.min(1, dt * 4);
    const flip = t.trick > 0 ? (1 - t.trick / 0.75) : 0;
    const flipAngle = flip > 0 ? -Math.PI * 2 * flip * flip * (3 - 2 * flip) : 0;
    this.camera.rotation.set(this.pitch + flipAngle, this.yaw, this.roll, "YXZ");
    const fov = this.settings.fov + Math.min(18, Math.max(0, speed - 16) * 0.38);
    this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 5);
    this.camera.updateProjectionMatrix();
  }

  private updateMenuCamera(dt: number) {
    const y = this.hero.group.position.y;
    const a = Math.sin(this.time * 0.07) * 0.14;
    // hero on the right third, skyline on the left
    const cam = new THREE.Vector3(this.perch.x + 1.2 + a, y + 1.05 + Math.sin(this.time * 0.11) * 0.08, this.perch.z + 2.75);
    this.camera.position.lerp(cam, Math.min(1, dt * 3));
    if (this.camera.position.distanceTo(cam) > 30) this.camera.position.copy(cam);
    this.camera.lookAt(this.perch.x - 1.1, y + 0.62, this.perch.z - 1.1);
    this.camera.fov = this.camera.aspect < 1.1 ? 66 : 46;
    this.camera.updateProjectionMatrix();
  }

  private updateHands(dt: number, speed: number) {
    const b = this.body, t = this.timers;
    this.arms.group.visible = this.playing;
    let anchorDir: THREE.Vector3 | null = null;
    const inv = this.camera.quaternion.clone().invert();
    if (b.anchor) anchorDir = new THREE.Vector3(...b.anchor).sub(this.camera.position).applyQuaternion(inv).normalize();

    let wall: ArmsState["wall"] = null;
    if (b.mode === "wall" || b.mode === "ceil") {
      // palms land on the real surface plane, alternating as the body moves
      const n = new THREE.Vector3(...(b.mode === "ceil" ? ([0, -1, 0] as Vec3T) : b.normal));
      const up = b.mode === "ceil" ? new THREE.Vector3(...forwardOf(this.yaw, 0)) : new THREE.Vector3(0, 1, 0);
      const right = new THREE.Vector3().crossVectors(up, n).normalize();
      const travel = b.pos[1] + b.pos[0] * Math.abs(n.z) + b.pos[2] * Math.abs(n.x);
      wall = [-1, 1].map((side) => {
        const phase = Math.sin(travel * 2.4 + (side > 0 ? Math.PI : 0));
        const base = new THREE.Vector3(b.pos[0], b.pos[1] + 1.55, b.pos[2]);
        if (b.mode === "ceil") base.y = b.pos[1] + 1.8;
        else base.addScaledVector(n, -0.4);
        const lift = Math.max(0, Math.cos(travel * 2.4 + (side > 0 ? Math.PI : 0))) * Math.min(1, speed / 3);
        const pos = base.addScaledVector(right, side * 0.27).addScaledVector(up, phase * 0.14).addScaledVector(n, 0.022 + lift * 0.05);
        return {
          pos: pos.sub(this.camera.position).applyQuaternion(inv),
          dir: up.clone().addScaledVector(right, side * 0.12).normalize().applyQuaternion(inv),
          up: n.clone().applyQuaternion(inv),
        };
      });
    }
    this.lookVel.x *= Math.exp(-8 * dt);
    this.lookVel.y *= Math.exp(-8 * dt);
    this.arms.update(dt, {
      state: this.moveState === "punch" || this.moveState === "trick" || this.moveState === "land" ? moveStateOf(b, this.input()) : this.moveState,
      time: this.time, speed, bob: this.bob,
      swingHand: b.hand, anchorDir,
      castL: t.castL, castR: t.castR, punch: t.punch, punchHand: this.punchHand,
      trick: t.trick, interact: t.interact, landing: t.landing, released: t.released,
      wall, lookVel: this.lookVel, heavy: t.heavy,
      ready: [...this.actors.actors.values()].some((a) => isThreat(a.view) && a.view.s !== "acting" && Math.hypot(a.view.x - b.pos[0], a.view.z - b.pos[2]) < 6),
    }, this.camera.aspect);

    // hand lighting follows the world sun in view space
    this.handSun.position.copy(this.sky.sunDir).applyQuaternion(inv);
    this.handSun.position.y = Math.abs(this.handSun.position.y) * 0.5 + 0.5;
    this.handSun.color.copy(this.sky.sun.color);
    this.handSun.intensity = 0.5 + this.sky.sun.intensity * 0.55;
    this.handHemi.intensity = 0.55 + (1 - this.sky.night) * 0.7;

    // line starts at the wrist emitter: map hand-camera space into the world camera
    const toWorld = (arm: typeof this.arms.left) => {
      this.arms.group.updateMatrixWorld(true);
      arm.emitter.getWorldPosition(this.emitterW);
      const depth = -this.emitterW.z;
      this.emitterW.project(this.handCamera);
      const h = Math.tan((this.camera.fov * Math.PI) / 360) * depth;
      return this.emitterW.set(this.emitterW.x * h * this.camera.aspect, this.emitterW.y * h, -depth).applyMatrix4(this.camera.matrixWorld);
    };
    const active = this.playing && (b.mode === "swing" || b.mode === "zip");
    this.line.update(dt, active ? toWorld(b.hand === 0 ? this.arms.left : this.arms.right).clone() : null, active);
    this.burstLines.forEach((l, i) => {
      const on = this.playing && t.burst > 0.85;
      l.update(dt, on ? toWorld(i ? this.arms.right : this.arms.left).clone() : null, on);
    });
  }

  private label(name: string) {
    const c = document.createElement("canvas");
    c.width = 256; c.height = 64;
    const x = c.getContext("2d")!;
    x.font = "600 32px system-ui";
    x.textAlign = "center";
    x.lineWidth = 6;
    x.strokeStyle = "#000a";
    x.strokeText(name, 128, 42);
    x.fillStyle = "#fff";
    x.fillText(name, 128, 42);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, sizeAttenuation: false }));
    sprite.scale.set(0.18, 0.045, 1);
    sprite.position.y = 2.25;
    return sprite;
  }

  private updateRemotes(dt: number) {
    const st = this.net.state;
    const ids = new Set(st.players.filter((p) => p.id !== st.id).map((p) => p.id));
    for (const [id, r] of this.remotes) {
      if (ids.has(id)) continue;
      this.scene.remove(r.body.group, r.line.mesh);
      r.line.update(10, null, false);
      this.remotes.delete(id);
    }
    for (const info of st.players) {
      if (info.id === st.id) continue;
      let r = this.remotes.get(info.id);
      if (!r) {
        const body = new HeroBody(info.suit);
        const label = this.label(info.name);
        body.group.add(label);
        this.scene.add(body.group);
        r = { body, label, line: new WebLine(this.scene), anchored: false, last: new THREE.Vector3(...info.p), suit: info.suit, speed: 0 };
        this.remotes.set(info.id, r);
      }
      const s = this.net.sample(info.id) ?? info;
      if (r.suit !== info.suit && SUIT_IDS.includes(info.suit)) { r.suit = info.suit; r.body.setSuit(info.suit); }
      const g = r.body.group;
      const pos = new THREE.Vector3(...s.p);
      if (g.position.distanceTo(pos) > 25) g.position.copy(pos);
      else g.position.lerp(pos, Math.min(1, dt * 18));
      r.speed += (Math.hypot(...s.v) - r.speed) * Math.min(1, dt * 8);
      g.rotation.y = s.yaw;
      r.body.animate(dt, s.st, this.time, r.speed, s.hand);
      r.label.material.opacity = info.away ? 0.4 : 1;
      if (s.anchor) {
        if (!r.anchored) { r.line.fire(new THREE.Vector3(...s.anchor), this.camera.position); r.anchored = true; }
        r.line.update(dt, pos.clone().add(new THREE.Vector3(0, 2, 0)), true);
      } else {
        r.anchored = false;
        r.line.update(dt, null, false);
      }
    }
  }

  private render() {
    if (this.composer) {
      this.composer.render();
      return;
    }
    this.renderer.setRenderTarget(null);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.renderer.clearDepth();
    this.renderer.render(this.handScene, this.handCamera);
  }

  /** Test hooks used by the QA scripts (enabled with ?qa=1). */
  debug = {
    pose: (p: PoseName | null) => { this.arms.override = p; },
    place: (x: number, y: number, z: number, yaw: number, pitch: number) => {
      this.teleport([x, y, z]);
      this.yaw = yaw;
      this.pitch = pitch;
    },
    state: () => ({ pos: this.body.pos, vel: this.body.vel, mode: this.body.mode, anchor: this.body.anchor, move: this.moveState, players: this.net.state.players.length, room: this.net.state.room }),
    hold: (code: string, down: boolean) => {
      if (down) { this.keys.add(code); this.edges.add(code); }
      else this.keys.delete(code);
    },
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    this.net.close();
    this.audio.dispose();
    for (const fn of this.cleanup) fn();
    this.sky.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    for (const el of [this.marker, this.tag, this.flash]) el.remove();
  }
}
