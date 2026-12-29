/**
 * Anatomical hand + forearm, built as a single continuous surface.
 * Bind space (metres): wrist at origin, fingers toward -Z, back of hand +Y, right-hand thumb toward -X.
 * Pure data (no three.js) so it can be unit tested.
 */
import { capsuleDist, packWeights, smin, smoothWeights, surfaceNets, type Capsule } from "./surfaceNets";

export type V3 = [number, number, number];
export const FOREARM_LEN = 0.27;

export interface BoneDef {
  name: string;
  parent: number;
  pos: V3; // bind position in hand space
}

export const FINGERS = ["thumb", "index", "middle", "ring", "pinky"] as const;

interface FingerDef {
  base: V3;
  dir: V3;
  len: [number, number, number];
  rad: [number, number, number, number];
}

const norm = (v: V3): V3 => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const splay = (deg: number): V3 => norm([Math.sin((deg * Math.PI) / 180), 0, -Math.cos((deg * Math.PI) / 180)]);

const RIGHT_FINGERS: FingerDef[] = [
  { base: [-0.024, -0.008, -0.026], dir: norm([-0.6, -0.14, -0.74]), len: [0.044, 0.033, 0.027], rad: [0.0165, 0.0125, 0.0108, 0.0088] },
  { base: [-0.0315, 0.001, -0.09], dir: splay(-10), len: [0.04, 0.025, 0.022], rad: [0.0103, 0.0095, 0.0089, 0.008] },
  { base: [-0.0085, 0.002, -0.095], dir: splay(-2), len: [0.045, 0.029, 0.023], rad: [0.0104, 0.0097, 0.0091, 0.0081] },
  { base: [0.0142, 0.001, -0.091], dir: splay(7), len: [0.042, 0.027, 0.023], rad: [0.01, 0.0093, 0.0087, 0.0078] },
  { base: [0.036, -0.001, -0.081], dir: splay(16), len: [0.033, 0.022, 0.021], rad: [0.0095, 0.0086, 0.008, 0.0072] },
];

const add = (a: V3, d: V3, s: number): V3 => [a[0] + d[0] * s, a[1] + d[1] * s, a[2] + d[2] * s];
const mx = (v: V3, side: number): V3 => [v[0] * side, v[1], v[2]];

export interface FingerInfo {
  dir: V3;
  joints: V3[]; // base, 2 knuckles, tip
}

export function fingerLayout(side: 1 | -1): FingerInfo[] {
  return RIGHT_FINGERS.map((f) => {
    const j1 = add(f.base, f.dir, f.len[0]);
    const j2 = add(j1, f.dir, f.len[1]);
    const tip = add(j2, f.dir, f.len[2]);
    return { dir: mx(f.dir, side), joints: [f.base, j1, j2, tip].map((p) => mx(p, side)) };
  });
}

/** 0 forearm(elbow) 1 twistA 2 twistB 3 hand, then 3 bones per finger. */
export function handBones(side: 1 | -1): BoneDef[] {
  const bones: BoneDef[] = [
    { name: "forearm", parent: -1, pos: [0, 0, FOREARM_LEN] },
    { name: "twistA", parent: 0, pos: [0, 0, 0.17] },
    { name: "twistB", parent: 1, pos: [0, 0, 0.075] },
    { name: "hand", parent: 2, pos: [0, 0, 0] },
  ];
  fingerLayout(side).forEach((f, i) => {
    for (let s = 0; s < 3; s++)
      bones.push({ name: `${FINGERS[i]}${s}`, parent: s === 0 ? 3 : bones.length - 1, pos: f.joints[s] });
  });
  return bones;
}

const PALM: Capsule[] = [
  // metacarpal fan
  { a: [-0.012, 0, -0.006], b: [-0.029, 0.001, -0.086], ra: 0.019, rb: 0.0122, flat: 1.32 },
  { a: [-0.004, 0, -0.006], b: [-0.008, 0.002, -0.09], ra: 0.02, rb: 0.0122, flat: 1.36 },
  { a: [0.006, 0, -0.006], b: [0.013, 0.001, -0.086], ra: 0.02, rb: 0.0118, flat: 1.36 },
  { a: [0.014, -0.001, -0.008], b: [0.032, -0.001, -0.077], ra: 0.019, rb: 0.011, flat: 1.28 },
  // thenar (thumb) pad and web, hypothenar pad
  { a: [-0.017, -0.007, -0.012], b: [-0.042, -0.012, -0.05], ra: 0.019, rb: 0.0145 },
  { a: [-0.037, -0.008, -0.043], b: [-0.031, -0.001, -0.078], ra: 0.0095, rb: 0.007, flat: 1.4 },
  { a: [0.022, -0.006, -0.012], b: [0.033, -0.004, -0.06], ra: 0.015, rb: 0.01 },
  // knuckles
  ...([[-0.0305, -0.089], [-0.0085, -0.094], [0.0137, -0.09], [0.0345, -0.08]] as const).map(
    ([x, z]): Capsule => ({ a: [x, 0.0062, z + 0.001], b: [x, 0.0058, z - 0.004], ra: 0.0066, rb: 0.0058 }),
  ),
];

const ARM: Capsule[] = [
  { a: [0, 0, -0.012], b: [0, 0, 0.035], ra: 0.0285, rb: 0.0265, flat: 1.38 }, // wrist
  { a: [0, 0, 0.02], b: [0, 0, 0.115], ra: 0.0262, rb: 0.036, flat: 1.28 },
  { a: [0, 0, 0.11], b: [0, -0.001, 0.2], ra: 0.036, rb: 0.0445, flat: 1.12 },
  { a: [0, -0.001, 0.2], b: [0, 0, 0.29], ra: 0.0445, rb: 0.039 },
  { a: [-0.012, -0.004, 0.15], b: [-0.008, -0.002, 0.245], ra: 0.033, rb: 0.033 }, // flexor belly
  { a: [0, 0, 0.29], b: [0, 0.006, 0.37], ra: 0.039, rb: 0.043 }, // upper-arm stub
  { a: [-0.019, 0.011, 0.012], b: [-0.019, 0.011, 0.016], ra: 0.006, rb: 0.006 }, // wrist bones
  { a: [0.021, 0.01, 0.014], b: [0.021, 0.01, 0.018], ra: 0.0062, rb: 0.0062 },
];

/** Right-hand distance field; the left hand is its exact mirror. */
function fingerCapsules(): Capsule[][] {
  return fingerLayout(1).map((f, i) => {
    const r = RIGHT_FINGERS[i].rad;
    const out: Capsule[] = [];
    for (let s = 0; s < 3; s++) {
      // slight waist between joints gives visible knuckles
      const a = f.joints[s], b = f.joints[s + 1];
      const mid: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      const rm = ((r[s] + r[s + 1]) / 2) * 0.93;
      out.push({ a, b: mid, ra: r[s], rb: rm, flat: 1.06 }, { a: mid, b, ra: rm, rb: s === 2 ? r[3] : r[s + 1] * 1.015, flat: 1.06 });
    }
    return out;
  });
}

export function buildSDF() {
  const fingers = fingerCapsules();
  const chain = (caps: Capsule[], x: number, y: number, z: number, k: number) => {
    let d = 1;
    for (const c of caps) d = k > 0 ? smin(d, capsuleDist(c, x, y, z), k) : Math.min(d, capsuleDist(c, x, y, z));
    return d;
  };
  const sdf = (x: number, y: number, z: number) => {
    let base = 1;
    if (z < 0.07) base = chain(PALM, x, y, z, 0.009);
    if (z > -0.05) base = smin(base, chain(ARM, x, y, z, 0.026), 0.018);
    // each finger blends with the palm only, never with a neighbouring finger
    let d = base;
    if (z < 0.01)
      for (let i = 0; i < 5; i++) d = Math.min(d, smin(base, chain(fingers[i], x, y, z, 0.0025), i === 0 ? 0.013 : 0.0062));
    return d;
  };
  return { sdf, fingers, palmDist: (x: number, y: number, z: number) => chain(PALM, x, y, z, 0.009) };
}

export interface HandGeometry {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  skinIndex: Uint16Array;
  skinWeight: Float32Array;
  /** right-hand bind position and normal, used by the suit shader for both hands */
  patternPos: Float32Array;
  patternNormal: Float32Array;
  /** x: region (0 arm/palm, 1..5 finger), y: distance along finger or forearm */
  region: Float32Array;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function armWeights(z: number): [number, number][] {
  const keys: [number, number][] = [[-0.022, 3], [0.04, 2], [0.14, 1], [0.235, 0]];
  if (z <= keys[0][0]) return [[3, 1]];
  for (let i = 1; i < keys.length; i++) {
    if (z <= keys[i][0]) {
      const t = smooth(keys[i - 1][0], keys[i][0], z);
      return [[keys[i - 1][1], 1 - t], [keys[i][1], t]];
    }
  }
  return [[0, 1]];
}

const cache = new Map<string, HandGeometry>();

export function buildHandGeometry(side: 1 | -1, cell = 0.0024): HandGeometry {
  const key = `${side}:${cell}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const { sdf, fingers, palmDist } = buildSDF();
  const mesh = surfaceNets(sdf, [-0.125, -0.062, -0.215], [0.095, 0.064, 0.42], cell);
  const n = mesh.positions.length / 3;
  const BONES = 19;
  const weights = new Float32Array(n * BONES);
  const region = new Float32Array(n * 2);
  const layout = fingerLayout(1);

  for (let v = 0; v < n; v++) {
    const x = mesh.positions[v * 3], y = mesh.positions[v * 3 + 1], z = mesh.positions[v * 3 + 2];
    let best = -1, bestD = Infinity;
    for (let i = 0; i < 5; i++) {
      let d = Infinity;
      for (const c of fingers[i]) d = Math.min(d, capsuleDist(c, x, y, z));
      if (d < bestD) { bestD = d; best = i; }
    }
    const f = layout[best];
    const s = (x - f.joints[0][0]) * f.dir[0] + (y - f.joints[0][1]) * f.dir[1] + (z - f.joints[0][2]) * f.dir[2];
    const thumb = best === 0;
    const inFinger = smooth(thumb ? 0.011 : 0.006, 0.001, bestD - Math.min(palmDist(x, y, z), bestD));
    const onto = inFinger * smooth(thumb ? -0.016 : -0.009, thumb ? 0.012 : 0.008, s);
    for (const [b, w] of armWeights(z)) weights[v * BONES + b] += w * (1 - onto);
    if (onto > 0) {
      const l = RIGHT_FINGERS[best].len;
      const j1 = smooth(l[0] - 0.0075, l[0] + 0.0075, s);
      const j2 = smooth(l[0] + l[1] - 0.0065, l[0] + l[1] + 0.0065, s);
      const b0 = 4 + best * 3;
      weights[v * BONES + b0] += onto * (1 - j1);
      weights[v * BONES + b0 + 1] += onto * j1 * (1 - j2);
      weights[v * BONES + b0 + 2] += onto * j1 * j2;
    }
    const isFinger = bestD < 0.004 && s > 0.004;
    region[v * 2] = isFinger ? best + 1 : 0;
    region[v * 2 + 1] = isFinger ? s : z;
  }

  const packed = packWeights(smoothWeights(mesh.indices, weights, BONES, 3), BONES);
  const positions = mesh.positions.slice();
  const normals = mesh.normals.slice();
  const indices = mesh.indices.slice();
  if (side === -1) {
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] *= -1;
      normals[i] *= -1;
    }
    for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
  }
  const out: HandGeometry = {
    positions, normals, indices, ...packed, region,
    patternPos: mesh.positions, patternNormal: mesh.normals,
  };
  cache.set(key, out);
  return out;
}
