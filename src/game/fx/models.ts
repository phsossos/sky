/**
 * Original aliens, war machine and spacecraft, built from lathed, extruded and swept geometry.
 * Each joint's parts are merged per material, and a prototype is built once then cloned, so
 * instances share geometry and materials.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { AlienKind } from "@/shared/rpg/types";

type V = [number, number, number];
const std = (color: number, metalness: number, roughness: number, emissive = 0, intensity = 1) =>
  new THREE.MeshStandardMaterial({ color, metalness, roughness, emissive, emissiveIntensity: intensity });

export const MAT = {
  chitin: std(0x3b2b52, 0.45, 0.38),
  hide: std(0x5d6b72, 0.15, 0.7),
  plate: std(0x252a36, 0.8, 0.32),
  bone: std(0xb9ab8e, 0.2, 0.5),
  gold: std(0xc08a35, 0.9, 0.28),
  copper: std(0xa85a38, 0.85, 0.3),
  indigo: std(0x222a5e, 0.7, 0.3),
  hull: std(0x2c3040, 0.85, 0.36),
  steel: std(0x8c939d, 0.9, 0.3),
  olive: std(0x4a5040, 0.6, 0.5),
  magenta: std(0x30041e, 0.1, 0.4, 0xff2f9a, 2.6),
  teal: std(0x022624, 0.1, 0.4, 0x2ff5d8, 2.4),
  amber: std(0x2a1602, 0.1, 0.4, 0xffa021, 2.6),
} satisfies Record<string, THREE.MeshStandardMaterial>;
type Mat = keyof typeof MAT;

// ---------------------------------------------------------------- geometry kit
/** A surface of revolution from [radius, y] pairs. */
export const lathe = (profile: [number, number][], seg = 14) => new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg);
/** A muscle / strut hanging from a joint down -Y. */
export const limb = (len: number, r0: number, r1: number, bulge = 1.3) =>
  lathe([[0, 0.02], [r0 * 0.8, 0], [r0 * bulge, -len * 0.28], [r0 * 0.75, -len * 0.62], [r1, -len * 0.95], [r1 * 0.6, -len], [0, -len - 0.01]], 10);
/** A curved, tapering horn or claw along a path. */
export function horn(points: V[], r: number, seg = 12) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const g = new THREE.TubeGeometry(curve, seg, r, 7, false);
  const pos = g.getAttribute("position");
  const c = new THREE.Vector3();
  for (let i = 0; i <= seg; i++) {
    curve.getPointAt(i / seg, c);
    const k = 1 - (i / seg) * 0.92;
    for (let j = 0; j <= 7; j++) {
      const v = i * 8 + j;
      pos.setXYZ(v, c.x + (pos.getX(v) - c.x) * k, c.y + (pos.getY(v) - c.y) * k, c.z + (pos.getZ(v) - c.z) * k);
    }
  }
  g.computeVertexNormals();
  return g;
}
/** A bevelled armour plate cut from an outline. */
export function slab(outline: [number, number][], depth: number, bevel = depth * 0.35) {
  const s = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2 }).translate(0, 0, -depth / 2);
}
/** A faceted shell: an icosphere pushed into an organic carapace. */
export function shell(rx: number, ry: number, rz: number, ridge = 0.12) {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + ridge * (Math.sin(y * 9) * 0.6 + (Math.abs(x) < 0.12 ? 1 : 0));
    p.setXYZ(i, x * rx * k, y * ry, z * rz * k);
  }
  g.computeVertexNormals();
  return g;
}

export class Joint {
  readonly g = new THREE.Group();
  private parts = new Map<Mat, THREE.BufferGeometry[]>();
  constructor(name: string, parent: Joint | null, at: V = [0, 0, 0]) {
    this.g.name = name;
    this.g.position.set(...at);
    parent?.g.add(this.g);
    if (parent) parent.children.push(this);
  }
  private children: Joint[] = [];
  add(geo: THREE.BufferGeometry, mat: Mat, at: V = [0, 0, 0], rot: V = [0, 0, 0], scale: V = [1, 1, 1]) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(...scale));
    const g = (geo.index ? geo.toNonIndexed() : geo.clone()).applyMatrix4(m);
    if (scale[0] * scale[1] * scale[2] < 0) g.computeVertexNormals();
    let list = this.parts.get(mat);
    if (!list) this.parts.set(mat, (list = []));
    list.push(g);
    return this;
  }
  build() {
    for (const [mat, list] of this.parts) {
      const mesh = new THREE.Mesh(mergeGeometries(list)!, MAT[mat]);
      mesh.castShadow = true;
      this.g.add(mesh);
    }
    for (const c of this.children) c.build();
    return this.g;
  }
}

// ---------------------------------------------------------------- humanoid aliens
interface Build {
  height: number; bulk: number; skin: Mat; armor: Mat; glow: Mat;
}

/** Shared skeleton; each species then adds its own silhouette. */
function humanoid({ height, bulk, skin, armor, glow }: Build) {
  const h = height, w = bulk;
  const root = new Joint("root", null);
  const hips = new Joint("hips", root, [0, h * 0.48, 0]);
  hips.add(lathe([[0, -0.08 * h], [0.08 * h * w, -0.04 * h], [0.085 * h * w, 0.02 * h], [0.06 * h * w, 0.07 * h], [0, 0.08 * h]]), skin);
  const torso = new Joint("torso", hips, [0, 0.06 * h, 0]);
  torso.add(lathe([[0, 0], [0.055 * h * w, 0.01 * h], [0.075 * h * w, 0.1 * h], [0.13 * h * w, 0.21 * h], [0.1 * h * w, 0.28 * h], [0, 0.3 * h]]), skin, [0, 0, 0], [0, 0, 0], [1, 1, 0.72]);
  torso.add(shell(0.12 * h * w, 0.085 * h, 0.075 * h), armor, [0, 0.2 * h, 0.025 * h]);
  torso.add(slab([[-0.025 * h, 0.03 * h], [0.025 * h, 0.03 * h], [0, -0.04 * h]], 0.01 * h), glow, [0, 0.19 * h, 0.108 * h]);
  for (let i = 0; i < 4; i++) torso.add(shell(0.045 * h * w, 0.022 * h, 0.035 * h), armor, [0, 0.04 * h + i * 0.055 * h, -0.07 * h * (0.6 + i * 0.15)]);
  const head = new Joint("head", torso, [0, 0.32 * h, 0.02 * h]);
  for (const s of [-1, 1]) {
    const side = s < 0 ? "R" : "L";
    const arm = new Joint("arm" + side, torso, [s * 0.14 * h * w, 0.24 * h, 0]);
    arm.add(limb(0.21 * h, 0.03 * h * w, 0.022 * h * w), skin);
    arm.add(shell(0.055 * h * w, 0.045 * h, 0.06 * h * w), armor, [s * 0.01 * h, 0.005 * h, 0]);
    const fore = new Joint("fore" + side, arm, [0, -0.21 * h, 0]);
    fore.add(limb(0.2 * h, 0.028 * h * w, 0.017 * h * w, 1.45), skin);
    fore.add(lathe([[0.03 * h * w, -0.14 * h], [0.042 * h * w, -0.11 * h], [0.038 * h * w, -0.04 * h], [0.028 * h * w, -0.02 * h]], 10), armor);
    for (const k of [-1, 0, 1]) fore.add(horn([[k * 0.014 * h, -0.2 * h, 0], [k * 0.022 * h, -0.235 * h, 0.012 * h], [k * 0.018 * h, -0.262 * h, 0.035 * h]], 0.009 * h), "bone");
    const leg = new Joint("leg" + side, hips, [s * 0.065 * h * w, -0.02 * h, 0]);
    leg.add(limb(0.24 * h, 0.045 * h * w, 0.026 * h * w), skin);
    leg.add(shell(0.035 * h * w, 0.07 * h, 0.03 * h * w), armor, [0, -0.09 * h, 0.035 * h * w]);
    const shin = new Joint("shin" + side, leg, [0, -0.24 * h, 0]);
    shin.add(limb(0.23 * h, 0.032 * h * w, 0.018 * h * w, 1.35), skin);
    shin.add(shell(0.028 * h * w, 0.08 * h, 0.024 * h * w), armor, [0, -0.11 * h, 0.028 * h]);
    shin.add(slab([[-0.04 * h, 0], [0.04 * h, 0], [0.025 * h, 0.1 * h], [0, 0.13 * h], [-0.025 * h, 0.1 * h]], 0.025 * h), armor, [0, -0.225 * h, -0.02 * h], [Math.PI / 2, 0, 0]);
  }
  return { root, joint: (n: string) => find(root, n), hips, torso, head };
}
const find = (j: Joint, n: string): Joint => {
  const all = (x: Joint): Joint[] => [x, ...(x as unknown as { children: Joint[] }).children.flatMap(all)];
  return all(j).find((x) => x.g.name === n)!;
};

function scout() {
  const r = humanoid({ height: 1.75, bulk: 0.78, skin: "hide", armor: "chitin", glow: "teal" });
  r.head.add(shell(0.09, 0.11, 0.14), "hide", [0, 0.05, 0.02]);
  r.head.add(horn([[0, 0.12, 0.02], [0, 0.26, -0.12], [0, 0.24, -0.38]], 0.06), "chitin");
  for (const s of [-1, 1]) r.head.add(shell(0.028, 0.018, 0.035), "teal", [s * 0.05, 0.07, 0.13], [0, s * 0.4, s * 0.25]);
  for (const s of ["L", "R"]) r.joint("fore" + s).add(slab([[0, 0], [0.04, -0.12], [0, -0.45], [-0.012, -0.14]], 0.012), "bone", [0, -0.16, -0.04], [0, Math.PI / 2, 0]);
  return r.root.build();
}

function infantry() {
  const r = humanoid({ height: 2.05, bulk: 1, skin: "chitin", armor: "plate", glow: "magenta" });
  r.head.add(lathe([[0, -0.05], [0.09, -0.02], [0.13, 0.08], [0.11, 0.19], [0.05, 0.25], [0, 0.26]]), "plate");
  r.head.add(slab([[-0.09, 0], [0.09, 0], [0.04, -0.035], [-0.04, -0.035]], 0.02), "magenta", [0, 0.12, 0.125]);
  for (const s of [-1, 1]) r.head.add(horn([[s * 0.1, 0.12, 0], [s * 0.19, 0.22, -0.04], [s * 0.17, 0.36, -0.02]], 0.035), "bone");
  const cannon = r.joint("foreR");
  cannon.add(lathe([[0, -0.52], [0.05, -0.52], [0.085, -0.48], [0.07, -0.4], [0.105, -0.3], [0.1, -0.12], [0.06, -0.08]]), "plate");
  cannon.add(new THREE.TorusGeometry(0.075, 0.016, 8, 20), "magenta", [0, -0.47, 0], [Math.PI / 2, 0, 0]);
  return r.root.build();
}

function heavy() {
  const r = humanoid({ height: 2.8, bulk: 1.55, skin: "hide", armor: "plate", glow: "amber" });
  r.head.add(shell(0.17, 0.13, 0.17), "plate", [0, -0.02, 0.1]);
  r.head.add(slab([[-0.12, 0], [0.12, 0], [0.08, -0.04], [-0.08, -0.04]], 0.03), "amber", [0, 0.01, 0.27]);
  r.torso.add(shell(0.6, 0.34, 0.42, 0.2), "chitin", [0, 0.68, -0.14]);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) r.torso.add(horn([[s * (0.35 + i * 0.09), 0.86, -0.15], [s * (0.45 + i * 0.12), 1.12, -0.22], [s * (0.44 + i * 0.13), 1.32, -0.12]], 0.07), "bone");
    const f = r.joint("fore" + (s < 0 ? "R" : "L"));
    f.add(shell(0.22, 0.26, 0.24, 0.25), "plate", [0, -0.56, 0.02]);
    for (const k of [-1, 0, 1]) f.add(horn([[k * 0.11, -0.66, 0.16], [k * 0.13, -0.7, 0.27], [k * 0.12, -0.8, 0.3]], 0.045), "amber");
  }
  return r.root.build();
}

function commander() {
  const r = humanoid({ height: 2.55, bulk: 1.05, skin: "chitin", armor: "gold", glow: "teal" });
  r.head.add(shell(0.12, 0.17, 0.14), "chitin", [0, 0.08, 0]);
  for (let i = -2; i <= 2; i++) r.head.add(horn([[i * 0.05, 0.2, -0.02], [i * 0.13, 0.42 - Math.abs(i) * 0.04, -0.1], [i * 0.16, 0.62 - Math.abs(i) * 0.09, -0.04]], 0.035), "gold");
  for (const s of [-1, 1]) r.head.add(shell(0.035, 0.02, 0.03), "teal", [s * 0.055, 0.09, 0.135]);
  for (let i = -2; i <= 2; i++) r.torso.add(slab([[-0.07, 0], [0.07, 0], [0.02, -1.1 - (2 - Math.abs(i)) * 0.15], [-0.02, -1.1]], 0.02), i % 2 ? "chitin" : "plate", [i * 0.14, 0.6, -0.24 - Math.abs(i) * 0.02], [0.18, 0, i * 0.06]);
  const staff = r.joint("foreL");
  staff.add(lathe([[0, -1.3], [0.025, -1.27], [0.022, 0.9], [0.05, 0.95]]), "plate", [0, -0.5, 0.08]);
  staff.add(new THREE.IcosahedronGeometry(0.11, 1), "teal", [0, 0.62, 0.08]);
  for (const s of [-1, 1]) staff.add(horn([[s * 0.03, 0.42, 0.08], [s * 0.2, 0.62, 0.08], [s * 0.05, 0.85, 0.08]], 0.035), "gold");
  return r.root.build();
}

export function overlord() {
  const r = humanoid({ height: 3.9, bulk: 1.3, skin: "chitin", armor: "plate", glow: "magenta" });
  r.head.add(shell(0.2, 0.27, 0.22), "plate", [0, 0.13, 0]);
  r.head.add(slab([[-0.16, 0.02], [-0.03, -0.02], [0, -0.14], [0.03, -0.02], [0.16, 0.02], [0.02, 0.045], [-0.02, 0.045]], 0.03), "magenta", [0, 0.16, 0.225]);
  for (const s of [-1, 1]) {
    r.head.add(horn([[s * 0.15, 0.25, 0], [s * 0.45, 0.45, -0.05], [s * 0.5, 0.85, 0.02], [s * 0.34, 1.05, 0.16]], 0.1, 18), "gold");
    r.head.add(horn([[s * 0.07, 0.34, -0.02], [s * 0.13, 0.62, -0.12], [s * 0.1, 0.82, -0.05]], 0.06), "gold");
    // shoulder pylons with energy crystals
    r.torso.add(shell(0.36, 0.22, 0.38, 0.2), "gold", [s * 0.66, 0.98, 0]);
    r.torso.add(horn([[s * 0.72, 1.08, -0.05], [s * 0.98, 1.5, -0.15], [s * 0.9, 1.95, -0.05]], 0.13), "plate");
    r.torso.add(new THREE.OctahedronGeometry(0.16), "magenta", [s * 0.88, 1.98, -0.05], [0, 0, s * 0.3], [0.7, 1.8, 0.7]);
    for (let i = 0; i < 3; i++) r.hips.add(slab([[-0.14, 0], [0.14, 0], [0.08, -0.7 + i * 0.08], [0, -0.85 + i * 0.08], [-0.08, -0.7 + i * 0.08]], 0.05), "gold", [s * (0.18 + i * 0.16), 0.08, 0.3 - i * 0.22], [-0.16, s * i * 0.6, 0]);
  }
  r.torso.add(new THREE.IcosahedronGeometry(0.19, 1), "magenta", [0, 0.82, 0.42]);
  r.torso.add(new THREE.TorusGeometry(0.27, 0.055, 8, 6), "gold", [0, 0.82, 0.4]);
  for (let i = -2; i <= 2; i++) r.torso.add(slab([[-0.14, 0], [0.14, 0], [0.04, -2.3 + Math.abs(i) * 0.2], [-0.04, -2.2 + Math.abs(i) * 0.2]], 0.03), "indigo", [i * 0.27, 1.02, -0.46 - Math.abs(i) * 0.02], [0.16, 0, i * 0.07]);
  return r.root.build();
}

export function drone() {
  const root = new Joint("root", null);
  const body = new Joint("torso", root);
  body.add(lathe([[0, -0.34], [0.16, -0.28], [0.34, -0.06], [0.36, 0.05], [0.22, 0.2], [0, 0.26]], 18), "plate");
  body.add(new THREE.SphereGeometry(0.14, 16, 12), "magenta", [0, -0.02, 0.29]);
  body.add(new THREE.TorusGeometry(0.19, 0.035, 8, 24), "chitin", [0, -0.02, 0.32]);
  const ring = new Joint("ring", body);
  ring.add(new THREE.TorusGeometry(0.62, 0.035, 8, 40), "chitin", [0, 0, 0], [Math.PI / 2, 0, 0]);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    ring.add(slab([[0, 0.05], [0.45, 0.02], [0.62, -0.28], [0.3, -0.08], [0, -0.06]], 0.035), "plate", [Math.cos(a) * 0.55, 0, Math.sin(a) * 0.55], [0, -a, 0]);
    ring.add(new THREE.SphereGeometry(0.05, 8, 8), "teal", [Math.cos(a) * 0.62, 0, Math.sin(a) * 0.62]);
  }
  return root.build();
}

const BUILDERS: Record<AlienKind | "overlord", () => THREE.Group> = { scout, infantry, heavy, drone, commander, overlord };
const protos = new Map<string, THREE.Group>();
export function alienModel(kind: AlienKind | "overlord") {
  let p = protos.get(kind);
  if (!p) protos.set(kind, (p = BUILDERS[kind]()));
  return p.clone(true);
}

export interface Rig {
  group: THREE.Group;
  j: Record<string, THREE.Object3D>;
}
export function rigOf(group: THREE.Group): Rig {
  const j: Record<string, THREE.Object3D> = {};
  group.traverse((o) => { if (o.name) j[o.name] = o; });
  return { group, j };
}

/** Poses an alien for its AI state. `k` damps toward the target so transitions never snap. */
export function animateAlien(rig: Rig, state: string, t: number, stateT: number, moved: number, dt: number, attack = "") {
  const { j } = rig;
  const k = 1 - Math.exp(-14 * dt);
  const to = (name: string, x: number, y = 0, z = 0) => {
    const o = j[name];
    if (!o) return;
    o.rotation.x += (x - o.rotation.x) * k;
    o.rotation.y += (y - o.rotation.y) * k;
    o.rotation.z += (z - o.rotation.z) * k;
  };
  if (j.ring) {
    j.ring.rotation.y += dt * (state === "windup" ? 14 : state === "webbed" || state === "down" ? 0.3 : 4);
    to("torso", state === "windup" ? 0.35 : state === "stagger" ? -0.6 : Math.sin(t * 2) * 0.08, 0, state === "down" ? 1.4 : Math.sin(t * 3) * 0.06);
    return;
  }
  const s = Math.sin(moved * 3), walking = state === "move";
  let legL = walking ? s * 0.6 : 0, legR = walking ? -s * 0.6 : 0;
  let shinL = walking ? Math.max(0, -Math.cos(moved * 3)) * 0.9 + 0.1 : 0.12, shinR = walking ? Math.max(0, Math.cos(moved * 3)) * 0.9 + 0.1 : 0.12;
  let armL: V = [walking ? -s * 0.45 : Math.sin(t * 1.5) * 0.05, 0, 0.2], armR: V = [walking ? s * 0.45 : -Math.sin(t * 1.5) * 0.05, 0, -0.2];
  let foreL = -0.35, foreR = -0.35, torso: V = [walking ? 0.14 : 0.04 + Math.sin(t * 1.8) * 0.02, walking ? s * 0.1 : 0, 0], head = 0;
  const raise = state === "windup" || state === "telegraph";
  const strike = state === "attack";
  if (raise) {
    // anticipation: what rises tells which attack is coming
    if (attack === "lance" || attack === "orbs") { armR = [-1.5, 0.2, -0.25]; armL = [-0.6, 0, 0.5]; torso = [-0.05, -0.45, 0]; foreR = -0.2; }
    else if (attack === "summon" || attack === "nova") { armL = [-0.3, 0, 2.4]; armR = [-0.3, 0, -2.4]; torso = [-0.3, 0, 0]; head = -0.4; foreL = foreR = -0.6; }
    else { armL = [-2.7, 0, 0.35]; armR = [-2.7, 0, -0.35]; torso = [-0.28, 0, 0]; foreL = foreR = -0.7; legL = -0.3; shinL = 0.5; }
  } else if (strike) {
    if (attack === "lance" || attack === "orbs") { armR = [-1.57, 0, -0.1]; torso = [0.2, 0.35, 0]; foreR = 0; }
    else if (attack === "nova") { armL = [0.3, 0, 1.2]; armR = [0.3, 0, -1.2]; torso = [0.5, 0, 0]; legL = -0.7; shinL = 1.2; legR = 0.3; shinR = 0.9; }
    else { armL = [-0.75, 0, 0.15]; armR = [-0.75, 0, -0.15]; torso = [0.6, 0, 0]; foreL = foreR = -0.1; legL = -0.55; shinL = 0.8; }
  } else if (state === "stagger" || state === "phasing") {
    torso = [-0.42, Math.sin(t * 9) * 0.12, 0]; head = -0.35; armL = [0.2, 0, 1]; armR = [0.2, 0, -0.8];
  } else if (state === "webbed") {
    armL = [0, 0, 0.05]; armR = [0, 0, -0.05]; torso = [0.2, Math.sin(t * 8) * 0.18, Math.sin(t * 6) * 0.07]; foreL = foreR = -0.1;
  } else if (state === "vulnerable" || state === "recover") {
    const deep = state === "vulnerable" ? 1 : 0.4;
    torso = [0.55 * deep, 0, 0]; head = 0.35 * deep; legL = -0.9 * deep; shinL = 1.4 * deep; armL = [-0.5 * deep, 0, 0.3]; armR = [-0.3 * deep, 0, -0.3];
  } else if (state === "intro") {
    const roar = Math.min(1, Math.max(0, stateT - 1.5));
    armL = [-0.4, 0, 1.6 * roar]; armR = [-0.4, 0, -1.6 * roar]; torso = [-0.25 * roar, 0, 0]; head = -0.35 * roar;
  }
  to("legL", legL); to("legR", legR); to("shinL", shinL); to("shinR", shinR);
  to("armL", ...armL); to("armR", ...armR); to("foreL", foreL); to("foreR", foreR);
  to("torso", ...torso); to("head", head);
  const fallen = state === "down" || state === "defeated" ? Math.min(1, stateT / 0.8) : 0;
  const hips = j.hips;
  if (hips) {
    hips.userData.rest ??= hips.position.y;
    hips.position.y = hips.userData.rest * (1 - fallen * 0.75) + (walking ? Math.abs(Math.cos(moved * 3)) * 0.05 : 0);
    hips.rotation.x += (-fallen * 1.45 - hips.rotation.x) * k;
  }
}

// ---------------------------------------------------------------- autonomous war machine
export function siegeModel() {
  const root = new Joint("root", null);
  const body = new Joint("torso", root, [0, 3, 0]);
  body.add(shell(1.7, 0.85, 2.2, 0.16), "olive");
  body.add(slab([[-1.5, 0], [1.5, 0], [1.1, 0.7], [-1.1, 0.7]], 0.5), "plate", [0, 0.1, 1.7], [-0.25, 0, 0]);
  // exposed coolant vents: the weak side
  for (let i = 0; i < 4; i++) body.add(slab([[-0.14, -0.45], [0.14, -0.45], [0.14, 0.45], [-0.14, 0.45]], 0.12), "amber", [-0.75 + i * 0.5, 0.05, -2.18], [0.1, 0, 0]);
  const turret = new Joint("head", body, [0, 0.95, 0.3]);
  turret.add(lathe([[0, 0], [0.85, 0.02], [0.75, 0.45], [0.35, 0.65], [0, 0.7]], 8), "plate");
  turret.add(slab([[-0.5, -0.06], [0.5, -0.06], [0.45, 0.08], [-0.45, 0.08]], 0.05), "magenta", [0, 0.3, 0.74]);
  for (const s of [-1, 1]) {
    turret.add(lathe([[0.1, 0], [0.16, 0.2], [0.13, 1.6], [0.19, 1.7], [0.18, 2], [0.09, 2]], 12), "steel", [s * 0.62, 0.3, 0.3], [Math.PI / 2, 0, 0]);
    turret.add(lathe([[0, 0], [0.24, 0.05], [0.24, 0.9], [0, 1.1]], 8), "olive", [s * 0.95, 0.4, -0.5], [-0.5, 0, 0]);
  }
  const names = ["armL", "armR", "legL", "legR"];
  [[1.5, 1.5], [-1.5, 1.5], [1.5, -1.5], [-1.5, -1.5]].forEach(([x, z], i) => {
    const hip = new Joint(names[i], body, [x, -0.2, z]);
    const out = Math.sign(x);
    hip.add(shell(0.42, 0.42, 0.42), "plate");
    hip.add(limb(2, 0.26, 0.17), "olive", [0, 0, 0], [0, 0, out * 0.9]);
    const knee = new Joint("knee" + i, hip, [out * 1.57, -1.24, 0]);
    knee.add(shell(0.27, 0.27, 0.27), "steel");
    knee.add(limb(1.7, 0.2, 0.09), "steel");
    knee.add(slab([[-0.45, 0], [0.45, 0], [0.25, 0.3], [-0.25, 0.3]], 0.5), "plate", [0, -1.76, 0]);
  });
  return root.build();
}

export function animateSiege(rig: Rig, state: string, attack: string, t: number, stateT: number, moved: number, dt: number) {
  const { j } = rig;
  const k = 1 - Math.exp(-8 * dt);
  const walking = state === "move";
  ["armL", "armR", "legL", "legR"].forEach((n, i) => {
    const phase = moved * 2.2 + (i === 0 || i === 3 ? 0 : Math.PI);
    j[n].rotation.x += ((walking ? Math.sin(phase) * 0.28 : 0) - j[n].rotation.x) * k;
    const lift = walking ? Math.max(0, Math.cos(phase)) * 0.25 : 0;
    j["knee" + i].rotation.z += ((i % 2 ? -lift : lift) - j["knee" + i].rotation.z) * k;
  });
  const stomp = attack === "stomp" || attack === "overheat";
  const height = state === "telegraph" && stomp ? 3.8 : state === "attack" && stomp ? 2.4 : state === "vulnerable" || state === "defeated" ? 1.6 : 3 + Math.sin(t * 2) * 0.05;
  j.torso.position.y += (height - j.torso.position.y) * k;
  const pitch = state === "telegraph" && attack === "mortar" ? -0.3 : state === "vulnerable" ? 0.18 : state === "defeated" ? Math.min(0.5, stateT * 0.3) : 0;
  j.torso.rotation.x += (pitch - j.torso.rotation.x) * k;
  j.head.rotation.y += ((state === "telegraph" && attack === "beam" ? Math.sin(stateT * 3) * 0.3 : 0) - j.head.rotation.y) * k;
}

// ---------------------------------------------------------------- spacecraft
export function mothership() {
  const root = new Joint("root", null);
  root.add(lathe([[0, -20], [14, -19], [20, -13], [58, -9], [96, -2], [98, 1], [70, 7], [40, 12], [30, 22], [12, 27], [0, 28]], 48), "hull");
  root.add(lathe([[0, -34], [3, -31], [9, -21], [14, -19]], 24), "plate");
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    const at = (r: number, y: number): V => [c * r, y, s * r];
    root.add(horn([at(72, 0), at(118, -6), at(128, -30), at(108, -52)], 7.5, 24), "plate");
    root.add(shell(3, 4, 3), "magenta", at(108, -53));
    root.add(slab([[0, 0], [30, 0], [22, 9], [6, 16]], 2.4), "hull", at(34, 9), [0, -a, 0]);
    for (let n = 0; n < 4; n++) root.add(new THREE.BoxGeometry(3.4, 0.7, 1.1), "teal", at(52 + n * 11, -9.6 + n * 1.75), [0, -a, 0]);
  }
  root.add(new THREE.TorusGeometry(46, 1.5, 8, 72), "magenta", [0, -10.5, 0], [Math.PI / 2, 0, 0]);
  root.add(new THREE.TorusGeometry(19, 2, 10, 48), "magenta", [0, -17, 0], [Math.PI / 2, 0, 0]);
  root.add(new THREE.TorusGeometry(95, 0.9, 6, 96), "teal", [0, 1.2, 0], [Math.PI / 2, 0, 0]);
  return root.build();
}

export function attackCraft() {
  const root = new Joint("root", null);
  const wing: [number, number][] = [[0, 5], [1.2, 1.6], [6.5, -1.2], [7, -3.6], [3, -2], [1, -3.2], [0, -2.4], [-1, -3.2], [-3, -2], [-7, -3.6], [-6.5, -1.2], [-1.2, 1.6]];
  root.add(slab(wing, 0.35), "hull", [0, 0, 0], [Math.PI / 2, 0, 0]);
  root.add(shell(0.9, 0.7, 3.2), "plate", [0, 0.25, 0.6]);
  root.add(shell(0.4, 0.28, 0.9), "teal", [0, 0.82, 1.6]);
  for (const s of [-1, 1]) {
    root.add(lathe([[0.2, -1.4], [0.6, -1], [0.55, 0.8], [0, 1.5]], 12), "plate", [s * 2, 0, -1.4], [Math.PI / 2, 0, 0]);
    root.add(new THREE.CircleGeometry(0.42, 16), "magenta", [s * 2, 0, -2.82], [0, Math.PI, 0]);
    root.add(horn([[s * 6.6, 0, -2.6], [s * 7.6, 0.8, -3], [s * 7.2, 1.8, -4.2]], 0.3), "chitin");
  }
  return root.build();
}

/** Troop lander with folding legs (joints leg0..leg2) and a ramp. */
export function landingCraft() {
  const root = new Joint("root", null);
  const body = new Joint("torso", root, [0, 3.2, 0]);
  body.add(lathe([[0, -1.4], [1.8, -1.2], [3, -0.2], [2.7, 1], [1.5, 2.3], [0.4, 2.8], [0, 2.85]], 24), "hull");
  body.add(new THREE.TorusGeometry(2.95, 0.14, 8, 48), "magenta", [0, -0.1, 0], [Math.PI / 2, 0, 0]);
  body.add(new THREE.CircleGeometry(1.2, 24), "teal", [0, -1.43, 0], [Math.PI / 2, 0, 0]);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    body.add(horn([[Math.cos(a) * 1.4, 2, Math.sin(a) * 1.4], [Math.cos(a) * 3.4, 2.6, Math.sin(a) * 3.4], [Math.cos(a) * 3.8, 0.8, Math.sin(a) * 3.8]], 0.3), "plate");
    const leg = new Joint("leg" + i, body, [Math.cos(a) * 2.3, -0.5, Math.sin(a) * 2.3]);
    leg.add(limb(2.9, 0.2, 0.09), "steel");
    leg.add(lathe([[0, -0.1], [0.55, -0.06], [0.4, 0.1], [0, 0.14]], 10), "plate", [0, -2.9, 0]);
    leg.g.userData.angle = a;
  }
  const ramp = new Joint("ramp", body, [0, -1, 2.3]);
  ramp.add(slab([[-0.8, 0], [0.8, 0], [0.7, 2.3], [-0.7, 2.3]], 0.14), "plate");
  return root.build();
}

/** The Sky Reaver's windskiff: a split delta board with twin turbines. */
export function windskiff() {
  const root = new Joint("root", null);
  const half: [number, number][] = [[0.14, 1.9], [0.55, 0.7], [1.9, -0.5], [2.05, -1.35], [1.25, -0.9], [0.45, -1.25], [0.14, -0.7]];
  for (const s of [-1, 1]) {
    root.add(slab(half.map(([x, y]) => [x * s, y]), 0.09), "indigo", [s * 0.03, 0, 0], [Math.PI / 2, 0, 0]);
    root.add(horn([[s * 0.2, 0.05, 1.7], [s * 0.34, 0.14, 2.3], [s * 0.22, 0.3, 2.75]], 0.075), "copper");
    root.add(lathe([[0.1, -0.75], [0.3, -0.55], [0.34, 0.25], [0.24, 0.55], [0.17, 0.6]], 16), "copper", [s * 0.72, -0.12, -0.55], [Math.PI / 2, 0, 0]);
    root.add(new THREE.TorusGeometry(0.22, 0.045, 8, 24), "amber", [s * 0.72, -0.12, -1.32]);
    root.add(new THREE.CircleGeometry(0.18, 16), "amber", [s * 0.72, -0.12, -1.3], [0, Math.PI, 0]);
    root.add(slab([[0, 0], [0.55, 0], [0.62, 0.55], [0.4, 0.5]], 0.04), "copper", [s * 1.6, 0.05, -0.55], [0, Math.PI / 2, 0]);
  }
  root.add(shell(0.24, 0.13, 1.25), "plate", [0, -0.05, 0]);
  root.add(shell(0.09, 0.05, 0.3), "teal", [0, 0.06, 1.15]);
  return root.build();
}
