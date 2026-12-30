/** Vehicles (real-world dimensions, metres) and lane-following traffic with signals and braking. */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { greenAxis, line, SIGNAL_SECONDS } from "@/shared/nav";
import { BLOCKS, HALF, PITCH, rng } from "./cityData";

export const VEHICLES = {
  sedan: { length: 4.8, width: 1.94, height: 1.52, wheel: 0.37, base: 1.48 },
  suv: { length: 4.95, width: 2.06, height: 1.88, wheel: 0.44, base: 1.55 },
  van: { length: 5.5, width: 2.12, height: 2.38, wheel: 0.4, base: 1.75 },
  taxi: { length: 4.8, width: 1.94, height: 1.72, wheel: 0.37, base: 1.48 },
  police: { length: 4.95, width: 2.06, height: 2.02, wheel: 0.44, base: 1.55 },
  ambulance: { length: 6.2, width: 2.3, height: 2.82, wheel: 0.45, base: 2.05 },
  bus: { length: 10.6, width: 2.55, height: 3.15, wheel: 0.52, base: 3.2 },
} as const;
export type VehicleType = keyof typeof VEHICLES;
const TYPES = Object.keys(VEHICLES) as VehicleType[];
export const LANES = [1.65, 4.85];

const paint = (g: THREE.BufferGeometry, color: number) => {
  const geo = g.index ? g.toNonIndexed() : g;
  geo.deleteAttribute("uv");
  const c = new THREE.Color(color);
  const n = geo.getAttribute("position").count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute("color", new THREE.BufferAttribute(a, 3));
  geo.clearGroups();
  return geo;
};
const box = (color: number, w: number, h: number, d: number, x: number, y: number, z = 0) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);
const slab = (color: number, pts: [number, number][], width: number, bevel = 0.07) =>
  paint(
    new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))), {
      depth: width - bevel * 2, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 1,
    }).translate(0, 0, -(width - bevel * 2) / 2),
    color,
  );

const WHITE = 0xffffff, GLASS = 0x141d26, TRIM = 0x15161a, CHROME = 0x9aa2ab;

/** Body (white = paintable), head/tail lamps, and where the brake lamps and wheels go. */
function build(type: VehicleType) {
  const { length: L, width: W, height: H, wheel, base } = VEHICLES[type];
  const h = L / 2;
  const body: THREE.BufferGeometry[] = [];
  const low = 0.3;
  const belt = type === "bus" ? 1.25 : type === "van" || type === "ambulance" ? 1.2 : type === "suv" || type === "police" ? 1.08 : 0.92;
  const roof = type === "taxi" ? H - 0.2 : type === "police" ? H - 0.14 : H;
  const nose = type === "bus" ? 0.05 : type === "van" ? 0.35 : type === "ambulance" ? 0.5 : 0.25;
  body.push(slab(WHITE, [[-h, low + 0.08], [-h + 0.12, low], [h - 0.12, low], [h, low + 0.15], [h - 0.03, belt - 0.2], [h - nose, belt - 0.06], [-h + 0.08, belt], [-h, belt - 0.14]], W, 0.09));
  // glazing and roof
  const [rear, rearTop, frontTop, front] =
    type === "sedan" || type === "taxi" ? [-h + 0.75, -h + 1.45, h - 2.3, h - 1.35]
    : type === "suv" || type === "police" ? [-h + 0.12, -h + 0.4, h - 2.05, h - 1.35]
    : type === "bus" ? [-h + 0.08, -h + 0.14, h - 0.22, h - 0.06]
    : [h - 2.35, h - 2.3, h - 1.3, h - 0.55];
  body.push(slab(GLASS, [[rear, belt - 0.02], [front, belt - 0.02], [frontTop, roof - 0.1], [rearTop, roof - 0.1]], W - 0.16, 0.05));
  body.push(slab(WHITE, [[rearTop - 0.04, roof - 0.13], [frontTop + 0.05, roof - 0.13], [frontTop - 0.08, roof], [rearTop + 0.1, roof]], W - 0.14, 0.05));
  const pillars = type === "bus" ? 6 : type === "van" || type === "ambulance" ? 1 : 2;
  for (let i = 1; i <= pillars; i++) {
    const x = rearTop + ((frontTop - rearTop) * i) / (pillars + 1);
    body.push(box(WHITE, type === "bus" ? 0.12 : 0.09, roof - belt, W - 0.13, x, (roof + belt) / 2 - 0.04));
  }
  // cargo boxes
  if (type === "van") body.push(slab(WHITE, [[-h, belt - 0.05], [h - 2.3, belt - 0.05], [h - 2.3, H], [-h + 0.1, H]], W - 0.02, 0.08));
  if (type === "ambulance") {
    body.push(slab(WHITE, [[-h, belt - 0.05], [h - 2.4, belt - 0.05], [h - 2.4, H - 0.12], [-h + 0.08, H - 0.12]], W, 0.1));
    body.push(box(0xc4202c, L - 2.5, 0.24, W + 0.02, -1.22, 1.5), box(0x1f5fbf, 0.56, 0.14, W + 0.03, -1.6, 2.1), box(0x1f5fbf, 0.14, 0.56, W + 0.03, -1.6, 2.1));
    for (const z of [-1, 1]) body.push(paint(new THREE.BoxGeometry(0.56, 0.14, 0.012).rotateZ(Math.PI / 4).translate(-1.6, 2.1, z * (W / 2 + 0.02)), 0x1f5fbf), paint(new THREE.BoxGeometry(0.56, 0.14, 0.012).rotateZ(-Math.PI / 4).translate(-1.6, 2.1, z * (W / 2 + 0.02)), 0x1f5fbf));
  }
  if (type === "bus") body.push(box(0xd8a61e, L - 0.3, 0.2, W + 0.01, 0, 0.95), box(TRIM, 0.08, 0.3, W - 0.7, h - 0.05, H - 0.38));
  if (type === "taxi") body.push(box(0xffe9a0, 0.34, 0.2, 0.75, -0.25, roof + 0.1), box(TRIM, L * 0.62, 0.09, W + 0.012, 0, 0.66));
  if (type === "police") {
    body.push(box(0x10131c, 1.9, 0.6, W + 0.015, -0.15, 0.76), box(0x222630, 0.36, 0.06, 1.45, -0.2, roof + 0.03));
    body.push(box(0xd9b84a, 0.34, 0.3, W + 0.025, -0.1, 0.78));
  }
  // bumpers, grille, mirrors, plates, door lines and wheel wells
  body.push(box(TRIM, 0.2, 0.26, W - 0.06, h - 0.05, low + 0.12), box(TRIM, 0.2, 0.26, W - 0.06, -h + 0.05, low + 0.12));
  body.push(box(CHROME, 0.05, 0.16, W * 0.42, h + 0.035, belt - 0.34), box(0xe8e8e0, 0.03, 0.13, 0.4, -h - 0.015, belt - 0.3));
  for (const z of [-1, 1]) {
    body.push(box(TRIM, 0.16, 0.14, 0.24, front - 0.05, belt + 0.1, z * (W / 2 + 0.07)));
    body.push(box(CHROME, 0.16, 0.035, 0.02, -0.15, belt - 0.14, z * (W / 2 + 0.005)));
    body.push(box(TRIM, 0.014, belt - low - 0.2, 0.012, 0.35, (belt + low) / 2, z * (W / 2 + 0.002)));
    for (const x of [-base, base]) body.push(paint(new THREE.CircleGeometry(wheel + 0.08, 10, 0, Math.PI).rotateY(z < 0 ? Math.PI : 0).translate(x, wheel, z * (W / 2 + 0.008)), 0x050506));
  }
  const lamps = [-1, 1].flatMap((z) => [
    box(0xfff4d6, 0.05, 0.13, 0.36, h + 0.012, belt - 0.26, z * (W / 2 - 0.32)),
    box(0x8a0d10, 0.05, 0.14, 0.3, -h - 0.012, belt - 0.14, z * (W / 2 - 0.25)),
  ]);
  const brake = mergeGeometries([-1, 1].map((z) => box(0xff2a22, 0.05, 0.15, 0.31, -h - 0.028, belt - 0.14, z * (W / 2 - 0.25))))!;
  return { body: mergeGeometries(body)!, lamps: mergeGeometries(lamps)!, brake };
}

const cache = new Map<VehicleType, ReturnType<typeof build>>();
const parts = (t: VehicleType) => cache.get(t) ?? cache.set(t, build(t)).get(t)!;

let wheelGeometry: THREE.BufferGeometry | null = null;
/** Unit-radius wheel, axle along z. */
const wheelGeo = () =>
  (wheelGeometry ??= mergeGeometries([
    paint(new THREE.CylinderGeometry(1, 1, 0.68, 14).rotateX(Math.PI / 2), 0x0b0b0c),
    paint(new THREE.CylinderGeometry(0.6, 0.6, 0.72, 10).rotateX(Math.PI / 2), 0x8d949c),
    box(0x2a2d32, 1.05, 0.2, 0.74, 0, 0), box(0x2a2d32, 0.2, 1.05, 0.74, 0, 0),
  ])!);

const bodyMat = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.4 });
const lampMat = () => new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
const wheelMat = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3 });

/** A standalone vehicle for incident scenes (police cruiser, getaway car). */
export function makeVehicle(type: VehicleType, color = 0xf2f4f7) {
  const g = new THREE.Group();
  const p = parts(type);
  const mat = bodyMat();
  mat.color.set(color);
  const body = new THREE.Mesh(p.body, mat);
  body.castShadow = body.receiveShadow = true;
  g.add(body, new THREE.Mesh(p.lamps, lampMat()));
  const { width, wheel, base } = VEHICLES[type];
  const wm = wheelMat();
  const wheels: THREE.Mesh[] = [];
  for (const x of [-base, base]) for (const z of [-1, 1]) {
    const w = new THREE.Mesh(wheelGeo(), wm);
    w.scale.setScalar(wheel);
    w.position.set(x, wheel, z * (width / 2 - 0.12));
    wheels.push(w);
    g.add(w);
  }
  const beacons: THREE.MeshBasicMaterial[] = [];
  if (type === "police") for (const [z, c] of [[-0.45, 0xff2030], [0.45, 0x2060ff]]) {
    const m = new THREE.MeshBasicMaterial({ color: c, toneMapped: false });
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.14, 0.52), m);
    b.position.set(-0.2, VEHICLES.police.height - 0.01, z);
    beacons.push(m);
    g.add(b);
  }
  let spin = 0;
  return {
    group: g,
    update(dt: number, speed: number, time: number, siren: boolean) {
      spin -= (speed * dt) / wheel;
      for (const w of wheels) w.rotation.z = spin;
      beacons.forEach((m, i) => {
        const on = siren && Math.floor(time * 5) % 2 === i;
        m.color.setHex(i === 0 ? 0xff2030 : 0x2060ff).multiplyScalar(on ? 2.4 : 0.28);
      });
    },
  };
}

export interface Car {
  type: VehicleType;
  axis: 0 | 1;
  dir: 1 | -1;
  line: number;
  lane: number;
  t: number;
  speed: number;
  cruise: number;
  color: number;
  braking: boolean;
  /** lateral offset while giving way to an emergency vehicle */
  shift: number;
}

export interface Obstacle {
  x: number;
  z: number;
  /** half extent used for stopping distance */
  r: number;
  /** an emergency vehicle: nearby cars pull aside instead of queueing */
  siren?: boolean;
}

export const carPosition = (c: Car) => {
  const off = line(c.line) + (c.axis === 0 ? c.dir : -c.dir) * (LANES[c.lane] + c.shift);
  return c.axis === 0 ? { x: c.t, z: off } : { x: off, z: c.t };
};

const SPAN = HALF * 2;
const ahead = (from: number, to: number, dir: number) => ((((to - from) * dir) % SPAN) + SPAN) % SPAN;

/** Pure traffic simulation so behaviour is testable without a renderer. */
export class TrafficSim {
  readonly cars: Car[] = [];
  private lanes: Car[][] = [];

  constructor(density = 1, seed = 99) {
    const r = rng(seed);
    const colors = [0xd8d8d8, 0x23262c, 0x8a1c1c, 0x1f3f6e, 0x6b7077, 0x2f6b55, 0xe9e6df, 0x9c5a2a];
    for (let l = 1; l < BLOCKS; l++) for (const axis of [0, 1] as const) for (const dir of [1, -1] as const) for (let lane = 0; lane < 2; lane++) {
      const count = Math.max(0, Math.round((9 + r() * 6) * density));
      const list: Car[] = [];
      for (let i = 0; i < count; i++) {
        const k = r();
        let type: VehicleType = k < 0.34 ? "sedan" : k < 0.55 ? "suv" : k < 0.7 ? "taxi" : k < 0.84 ? "van" : k < 0.9 ? "police" : k < 0.94 ? "ambulance" : "bus";
        if (type === "bus" && lane === 0) type = "van";
        const color = type === "taxi" ? 0xf2b705 : type === "police" || type === "ambulance" ? 0xf2f4f7 : type === "bus" ? 0x2a7f86 : colors[Math.floor(r() * colors.length)];
        const cruise = 7.5 + r() * 4.5;
        list.push({ type, axis, dir, line: l, lane, t: -HALF + ((i + 0.15 + r() * 0.5) * SPAN) / count, speed: cruise, cruise, color, braking: false, shift: 0 });
      }
      this.lanes.push(list);
      this.cars.push(...list);
    }
  }

  step(dt: number, time: number, obstacles: Obstacle[] = []) {
    const sirens = obstacles.filter((o) => o.siren);
    const green = greenAxis(time);
    // a short all-red clears the box before cross traffic moves
    const open = time % SIGNAL_SECONDS > 1.8;
    for (const list of this.lanes) {
      // only obstacles in this lane's corridor matter
      const first = list[0];
      if (!first) continue;
      const lanePos = carPosition(first);
      const inLane = obstacles.filter((o) => !o.siren && Math.abs(first.axis === 0 ? o.z - lanePos.z : o.x - lanePos.x) < 1.55);
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        const len = VEHICLES[c.type].length;
        // inner lane eases toward the centre line, outer lane toward the kerb
        const p = sirens.length || c.shift ? carPosition(c) : null;
        const yielding = p && sirens.some((o) => (c.axis === 0 ? Math.abs(o.z - p.z) < 5.5 && Math.abs(o.x - p.x) < 30 : Math.abs(o.x - p.x) < 5.5 && Math.abs(o.z - p.z) < 30));
        if (p) {
          const want = yielding ? (c.lane === 0 ? -1.05 : 1.15) : 0;
          c.shift += Math.max(-1.6 * dt, Math.min(1.6 * dt, want - c.shift));
        }
        let gap = 1e9;
        if (list.length > 1) {
          const lead = list[(i + (c.dir > 0 ? 1 : list.length - 1)) % list.length];
          gap = ahead(c.t, lead.t, c.dir) - (len + VEHICLES[lead.type].length) / 2 - 2.2;
        }
        // stop line 11.5 m short of each intersection centre
        if (!(green === c.axis && open)) {
          const u = (((c.t + HALF) % PITCH) + PITCH) % PITCH;
          const toLine = (c.dir > 0 ? PITCH - u : u) - 11.5 - len / 2;
          if (toLine > -0.6) gap = Math.min(gap, toLine);
        }
        if (inLane.length) {
          const p = carPosition(c);
          for (const o of inLane) {
            const along = ((c.axis === 0 ? o.x - p.x : o.z - p.z) * c.dir) - len / 2 - o.r - 1;
            if (along > -1.2 && along < 30) gap = Math.min(gap, along);
          }
        }
        const limit = Math.min(c.cruise, Math.sqrt(2 * 6 * Math.max(0, gap)));
        const next = limit < c.speed ? Math.max(limit, c.speed - 14 * dt) : Math.min(limit, c.speed + 3 * dt);
        c.braking = next < c.speed - 0.5 * dt || next < 0.3;
        c.speed = next;
        const advance = Math.max(0, Math.min(c.speed * dt, gap + 0.5));
        c.t += advance * c.dir;
      }
      // wrap after the whole lane moved so ring order is preserved
      for (const c of list) {
        if (c.t > HALF) c.t -= SPAN;
        if (c.t < -HALF) c.t += SPAN;
      }
      list.sort((a, b) => a.t - b.t);
    }
  }
}

const CAP = 150;
export class TrafficView {
  readonly group = new THREE.Group();
  sim: TrafficSim;
  private meshes: Record<string, { body: THREE.InstancedMesh; lamps: THREE.InstancedMesh; brake: THREE.InstancedMesh }> = {};
  private wheels = new THREE.InstancedMesh(wheelGeo(), wheelMat(), CAP * TYPES.length * 2);
  private tmp = new THREE.Object3D();
  private wheelTmp = new THREE.Object3D();
  private m = new THREE.Matrix4();
  private color = new THREE.Color();
  private spin = 0;
  private visible: Car[] = [];

  constructor() {
    this.sim = new TrafficSim();
    const bm = bodyMat(), lm = lampMat();
    for (const t of TYPES) {
      const p = parts(t);
      const make = (g: THREE.BufferGeometry, m: THREE.Material) => {
        const mesh = new THREE.InstancedMesh(g, m, CAP);
        mesh.frustumCulled = false;
        mesh.count = 0;
        this.group.add(mesh);
        return mesh;
      };
      this.meshes[t] = { body: make(p.body, bm), lamps: make(p.lamps, lm), brake: make(p.brake, lm) };
      this.meshes[t].body.setColorAt(0, this.color.set(0xffffff));
      this.meshes[t].body.receiveShadow = true;
    }
    this.wheels.frustumCulled = false;
    this.group.add(this.wheels);
  }

  update(dt: number, time: number, cam: THREE.Vector3, viewDistance: number, density: number, obstacles: Obstacle[]) {
    this.sim.step(dt, time, obstacles);
    const range = Math.min(viewDistance * 0.55, 420) * (0.55 + 0.45 * density);
    const counts: Record<string, number> = {}, brakes: Record<string, number> = {};
    let wheels = 0;
    this.spin -= dt * 24;
    this.visible.length = 0;
    this.sim.cars.forEach((c, i) => {
      // density thins the rendered set only; the simulation stays identical
      if (((i * 37) % 100) / 100 >= 0.25 + density * 0.75) return;
      const p = carPosition(c);
      if (Math.abs(p.x - cam.x) > range || Math.abs(p.z - cam.z) > range) return;
      // the streets under the central park are lawn: nothing drives (or collides) there
      if (Math.abs(p.x) < 168 && p.z > -708 && p.z < -282) return;
      const set = this.meshes[c.type];
      const n = counts[c.type] ?? 0;
      if (n >= CAP) return;
      this.visible.push(c);
      this.tmp.position.set(p.x, 0, p.z);
      this.tmp.rotation.set(0, c.axis === 0 ? (c.dir > 0 ? 0 : Math.PI) : c.dir > 0 ? -Math.PI / 2 : Math.PI / 2, 0);
      this.tmp.updateMatrix();
      set.body.setMatrixAt(n, this.tmp.matrix);
      set.body.setColorAt(n, this.color.set(c.color));
      set.lamps.setMatrixAt(n, this.tmp.matrix);
      counts[c.type] = n + 1;
      if (c.braking) {
        const b = brakes[c.type] ?? 0;
        set.brake.setMatrixAt(b, this.tmp.matrix);
        brakes[c.type] = b + 1;
      }
      if (Math.abs(p.x - cam.x) < 160 && Math.abs(p.z - cam.z) < 160) {
        const { width, wheel, base } = VEHICLES[c.type];
        for (const x of [-base, base]) for (const z of [-1, 1]) {
          this.wheelTmp.position.set(x, wheel, z * (width / 2 - 0.12));
          this.wheelTmp.rotation.set(0, 0, c.speed > 0.2 ? this.spin : 0);
          this.wheelTmp.scale.setScalar(wheel);
          this.wheelTmp.updateMatrix();
          this.wheels.setMatrixAt(wheels++, this.m.multiplyMatrices(this.tmp.matrix, this.wheelTmp.matrix));
        }
      }
    });
    for (const t of TYPES) {
      const set = this.meshes[t];
      set.body.count = set.lamps.count = counts[t] ?? 0;
      set.brake.count = brakes[t] ?? 0;
      for (const mesh of [set.body, set.lamps, set.brake]) mesh.instanceMatrix.needsUpdate = true;
      if (set.body.instanceColor) set.body.instanceColor.needsUpdate = true;
    }
    this.wheels.count = wheels;
    this.wheels.instanceMatrix.needsUpdate = true;
  }

  near(x: number, z: number, radius = 9) {
    return this.visible.filter((c) => {
      const p = carPosition(c);
      return Math.abs(p.x - x) < radius && Math.abs(p.z - z) < radius;
    });
  }
}

export interface Pushable {
  pos: [number, number, number];
  vel: [number, number, number];
  mode: string;
}

/** Solid vehicles without launch physics: stand on the roof, or be nudged gently aside. */
export function collideBox(b: Pushable, x: number, z: number, halfX: number, halfZ: number, height: number, vx = 0, vz = 0) {
  const hx = halfX + 0.4, hz = halfZ + 0.4;
  const dx = b.pos[0] - x, dz = b.pos[2] - z;
  if (Math.abs(dx) >= hx || Math.abs(dz) >= hz || b.pos[1] >= height) return false;
  if (b.pos[1] > height - 0.55 || b.mode === "swing") {
    b.pos[1] = height;
    if (b.vel[1] < 0) b.vel[1] = 0;
    if (b.mode === "air") b.mode = "ground";
    return true;
  }
  if (hx - Math.abs(dx) < hz - Math.abs(dz)) {
    b.pos[0] = x + Math.sign(dx || 1) * hx;
    if ((b.vel[0] - vx) * Math.sign(dx || 1) < 0) b.vel[0] = vx;
  } else {
    b.pos[2] = z + Math.sign(dz || 1) * hz;
    if ((b.vel[2] - vz) * Math.sign(dz || 1) < 0) b.vel[2] = vz;
  }
  return true;
}

export function collideCar(b: Pushable, c: Car) {
  const v = VEHICLES[c.type];
  const p = carPosition(c);
  const x = c.axis === 0;
  return collideBox(b, p.x, p.z, (x ? v.length : v.width) / 2, (x ? v.width : v.length) / 2, v.height, x ? c.speed * c.dir : 0, x ? 0 : c.speed * c.dir);
}
