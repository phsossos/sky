/** Renders the authoritative incident entities (local or from the server) with interpolation. */
import * as THREE from "three";
import type { CityState, EntState, EntView } from "@/shared/incidents";
import type { Anim } from "../character/animator";
import { civilianLook, CRIMINAL_LOOKS, POLICE_LOOKS } from "../character/human";
import { makeVehicle } from "../world/traffic";
import { PersonPool, type Person } from "./person";

interface Actor {
  view: EntView;
  person: Person | null;
  vehicle: ReturnType<typeof makeVehicle> | null;
  root: THREE.Object3D;
  extra: THREE.Object3D | null;
  mark: THREE.Sprite | null;
  hitAt: number;
  since: number;
  state: EntState;
}

const ANIM: Record<EntState, Anim> = {
  idle: "idle", walk: "walk", acting: "steal", alert: "react", flee: "flee", fight: "guard", windup: "windup",
  attack: "punchR", stagger: "stagger", webbed: "webbed", surrender: "surrender", down: "down", captured: "arrested",
  arrest: "arrest", drive: "sit", parked: "idle",
};
const VICTIMS = Array.from({ length: 12 }, (_, i) => civilianLook(i + 20));

function sprite(text: string, color: string) {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  g.font = "bold 52px sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineWidth = 8;
  g.strokeStyle = "#10141a";
  g.strokeText(text, 32, 34);
  g.fillStyle = color;
  g.fillText(text, 32, 34);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true }));
  s.scale.set(0.26, 0.26, 1);
  s.visible = false;
  return s;
}

/** Elastic-thread restraint wrapped around a suspect. */
function cocoon() {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 260; i++) {
    const t = i / 260, a = t * Math.PI * 16;
    const y = 0.35 + t * 1.05 + Math.sin(a * 2.3) * 0.05;
    const r = 0.21 + Math.sin(t * Math.PI) * 0.08;
    pts.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r * 0.85));
  }
  return new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 520, 0.008, 4),
    new THREE.MeshStandardMaterial({ color: 0xf2f4f8, roughness: 0.35, emissive: 0x30363c }),
  );
}

export class CityActors {
  readonly group = new THREE.Group();
  readonly actors = new Map<number, Actor>();
  private pool = new PersonPool(this.group);
  private ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.68, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff5a3c, transparent: true, opacity: 0.85, depthWrite: false }));
  state: CityState | null = null;
  sirenNear = 0;

  constructor() {
    this.ring.visible = false;
    this.group.add(this.ring);
  }

  apply(state: CityState) {
    this.state = state;
    const seen = new Set<number>();
    for (const v of state.ents) {
      seen.add(v.i);
      const a = this.actors.get(v.i);
      if (a) a.view = v;
      else this.actors.set(v.i, this.build(v));
    }
    for (const [id, a] of this.actors) if (!seen.has(id)) this.remove(id, a);
  }

  private build(v: EntView): Actor {
    let person: Person | null = null, vehicle: Actor["vehicle"] = null, root: THREE.Object3D;
    if (v.k === "copcar" || v.k === "getaway") {
      vehicle = makeVehicle(v.k === "copcar" ? "police" : "sedan", v.k === "copcar" ? 0xf2f4f7 : [0x6b1f24, 0x2b2f38, 0x3c5a3a][v.l % 3]);
      const holder = new THREE.Group();
      // vehicle geometry faces +x, entity headings face +z
      vehicle.group.rotation.y = -Math.PI / 2;
      holder.add(vehicle.group);
      root = holder;
      this.group.add(root);
    } else {
      const look = v.k === "criminal" ? CRIMINAL_LOOKS[v.l % CRIMINAL_LOOKS.length] : v.k === "police" ? POLICE_LOOKS[v.l % POLICE_LOOKS.length] : VICTIMS[v.l % VICTIMS.length];
      person = this.pool.acquire(look);
      root = person.group;
      root.scale.setScalar((look.scale ?? 1) * (v.heavy ? 1.08 : 1));
    }
    root.position.set(v.x, 0, v.z);
    root.rotation.y = v.h;
    return { view: v, person, vehicle, root, extra: null, mark: null, hitAt: -9, since: 0, state: v.s };
  }

  private remove(id: number, a: Actor) {
    if (a.extra) a.root.remove(a.extra);
    if (a.mark) a.root.remove(a.mark);
    if (a.person) this.pool.release(a.person);
    else this.group.remove(a.root);
    this.actors.delete(id);
  }

  clear() {
    for (const [id, a] of this.actors) this.remove(id, a);
    this.state = null;
  }

  hit(id: number, time: number) {
    const a = this.actors.get(id);
    if (a) a.hitAt = time;
  }

  update(dt: number, time: number, camera: THREE.Vector3, target: number | null) {
    this.sirenNear = 0;
    this.ring.visible = false;
    for (const a of this.actors.values()) {
      const v = a.view;
      if (a.state !== v.s) { a.state = v.s; a.since = time; }
      const gx = v.x - a.root.position.x, gz = v.z - a.root.position.z;
      const gap = Math.hypot(gx, gz);
      // smooth between snapshots; snap across large corrections
      const k = gap > 8 ? 1 : 1 - Math.exp(-12 * dt);
      a.root.position.x += gx * k;
      a.root.position.z += gz * k;
      a.root.rotation.y += Math.atan2(Math.sin(v.h - a.root.rotation.y), Math.cos(v.h - a.root.rotation.y)) * Math.min(1, dt * 10);
      const camD = Math.hypot(a.root.position.x - camera.x, camera.y, a.root.position.z - camera.z);
      if (a.vehicle) {
        const siren = v.k === "copcar" && v.s !== "walk";
        a.vehicle.update(dt, v.v, time, siren);
        if (siren) this.sirenNear = Math.max(this.sirenNear, Math.max(0, 1 - camD / 220));
        continue;
      }
      const person = a.person!;
      person.group.visible = v.s !== "drive" && camD < 220;
      person.dist += v.v * dt;
      let anim: Anim = v.k === "victim" ? (v.s === "alert" ? "wave" : "phone") : ANIM[v.s];
      if (v.k === "police" && v.s === "walk") anim = v.v > 3.5 ? "run" : v.v > 0.2 ? "walk" : "idle";
      if (v.k === "police" && v.s === "fight") anim = "arrest";
      if (v.s === "stagger" && time - a.hitAt > 0.5 && time - a.since > 0.8) anim = "guard";
      const progress = v.s === "attack" ? Math.min(1, (time - a.since) / 0.35) : 0;
      person.animate(dt, anim, time, { speed: v.v, seed: v.i % 10, progress, lookYaw: v.s === "fight" || v.s === "windup" ? 0 : undefined }, camD, 1.3);
      if (v.s === "webbed" || v.s === "captured") {
        if (!a.extra && v.s === "webbed") { a.extra = cocoon(); a.root.add(a.extra); }
      } else if (a.extra) { a.root.remove(a.extra); a.extra = null; }
      const symbol = v.s === "windup" ? "!" : v.s === "webbed" || v.s === "surrender" || v.s === "down" ? "✓" : v.k === "victim" && v.s === "alert" ? "?" : "";
      if (symbol && !a.mark) {
        a.mark = sprite(symbol, symbol === "!" ? "#ff4632" : symbol === "✓" ? "#7dffa0" : "#ffd24a");
        a.mark.position.y = 2.12;
        a.root.add(a.mark);
      }
      if (a.mark) {
        a.mark.visible = !!symbol;
        if (symbol && a.mark.userData.symbol !== symbol) {
          if (a.mark.userData.symbol) { a.root.remove(a.mark); a.mark = null; continue; }
          a.mark.userData.symbol = symbol;
        }
      }
      if (v.i === target) {
        this.ring.visible = true;
        this.ring.position.set(a.root.position.x, 0.06, a.root.position.z);
      }
    }
  }
}
