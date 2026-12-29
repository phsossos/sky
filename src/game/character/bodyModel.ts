/** Full-body hero: one skinned surface (1.8 m) plus the detailed hand meshes. Faces -Z, feet at y=0. */
import * as THREE from "three";
import type { MoveState, SuitId } from "@/shared/protocol";
import { toBufferGeometry } from "./armRig";
import { buildHandGeometry, type V3 } from "./handGeometry";
import { applySuit, createSuitMaterial, type SuitUniforms } from "./suitMaterial";
import { capsuleDist, packWeights, smin, smoothWeights, surfaceNets, type Capsule } from "./surfaceNets";

const B = ["hips", "spine", "chest", "head", "armL", "foreL", "armR", "foreR", "thighL", "shinL", "thighR", "shinR"] as const;
type BoneName = (typeof B)[number];
const PARENT = [-1, 0, 1, 2, 2, 4, 2, 6, 0, 8, 0, 10];
const JOINTS: V3[] = [
  [0, 0.98, 0], [0, 1.08, 0], [0, 1.26, 0], [0, 1.57, 0],
  [-0.2, 1.46, 0], [-0.31, 1.18, 0.01], [0.2, 1.46, 0], [0.31, 1.18, 0.01],
  [-0.098, 0.94, 0], [-0.13, 0.51, -0.005], [0.098, 0.94, 0], [0.13, 0.51, -0.005],
];
const WRIST: V3[] = [[-0.39, 0.92, -0.02], [0.39, 0.92, -0.02]];

interface Part { bone: number; part: number; caps: Capsule[] }
const cap = (a: V3, b: V3, ra: number, rb: number, flat?: number): Capsule => ({ a, b, ra, rb, flat });

function parts(): Part[] {
  const mid = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const out: Part[] = [
    { bone: 0, part: 0, caps: [cap([-0.065, 0.97, 0.01], [0.065, 0.97, 0.01], 0.095, 0.095), cap([0, 0.93, 0], [0, 1.08, 0], 0.11, 0.108)] },
    { bone: 1, part: 0, caps: [cap([0, 1.06, -0.004], [0, 1.27, -0.004], 0.108, 0.125)] },
    {
      bone: 2, part: 0, caps: [
        cap([0, 1.24, 0], [0, 1.42, 0.005], 0.128, 0.138),
        cap([-0.075, 1.4, -0.045], [-0.02, 1.37, -0.06], 0.075, 0.07), cap([0.075, 1.4, -0.045], [0.02, 1.37, -0.06], 0.075, 0.07),
        cap([-0.19, 1.465, 0.005], [0.19, 1.465, 0.005], 0.068, 0.068),
        cap([-0.1, 1.51, 0.015], [0.1, 1.51, 0.015], 0.05, 0.05),
      ],
    },
    {
      bone: 3, part: 1, caps: [
        cap([0, 1.5, 0.008], [0, 1.62, -0.002], 0.056, 0.058),
        cap([0, 1.7, -0.002], [0, 1.72, 0.006], 0.09, 0.096),
        cap([0, 1.645, -0.026], [0, 1.69, -0.016], 0.06, 0.08),
      ],
    },
  ];
  for (const s of [0, 1]) {
    const side = s ? 1 : -1;
    const sh = JOINTS[s ? 6 : 4], el = JOINTS[s ? 7 : 5], wr = WRIST[s];
    out.push(
      { bone: s ? 6 : 4, part: 2, caps: [cap(sh, sh, 0.072, 0.072), cap(sh, mid(sh, el, 0.45), 0.058, 0.057), cap(mid(sh, el, 0.45), el, 0.057, 0.041)] },
      { bone: s ? 7 : 5, part: 2, caps: [cap(el, mid(el, wr, 0.25), 0.042, 0.045), cap(mid(el, wr, 0.25), mid(el, wr, 0.55), 0.045, 0.03)] },
    );
    const hip = JOINTS[s ? 10 : 8], kn = JOINTS[s ? 11 : 9];
    const ankle: V3 = [side * 0.155, 0.09, 0.02];
    out.push(
      { bone: s ? 10 : 8, part: 3, caps: [cap(hip, mid(hip, kn, 0.4), 0.092, 0.08), cap(mid(hip, kn, 0.4), kn, 0.08, 0.053)] },
      {
        bone: s ? 11 : 9, part: 3, caps: [
          cap(kn, mid(kn, ankle, 0.3), 0.053, 0.063), cap(mid(kn, ankle, 0.3), ankle, 0.063, 0.038),
          cap([ankle[0], 0.05, 0.03], [side * 0.165, 0.035, -0.14], 0.05, 0.034, 1.2),
        ],
      },
    );
  }
  return out;
}

let cached: THREE.BufferGeometry | null = null;

export function buildBodyGeometry(cell = 0.0105) {
  if (cached) return cached;
  const list = parts();
  const dist = (p: Part, x: number, y: number, z: number) => {
    let d = 1;
    for (const c of p.caps) d = smin(d, capsuleDist(c, x, y, z), 0.035);
    return d;
  };
  const sdf = (x: number, y: number, z: number) => {
    // torso first, then each limb blends with the torso only (never limb to limb)
    let core = 1;
    for (let i = 0; i < 4; i++) core = smin(core, dist(list[i], x, y, z), 0.04);
    let d = core;
    for (let i = 4; i < list.length; i += 2) {
      const limb = smin(dist(list[i], x, y, z), dist(list[i + 1], x, y, z), 0.018);
      d = Math.min(d, smin(core, limb, 0.022));
    }
    return d;
  };
  const mesh = surfaceNets(sdf, [-0.48, -0.03, -0.22], [0.48, 1.84, 0.18], cell);
  const n = mesh.positions.length / 3;
  const weights = new Float32Array(n * B.length);
  const region = new Float32Array(n * 2);
  const d = new Array<number>(list.length);
  for (let v = 0; v < n; v++) {
    const x = mesh.positions[v * 3], y = mesh.positions[v * 3 + 1], z = mesh.positions[v * 3 + 2];
    let min = Infinity, best = 0;
    for (let i = 0; i < list.length; i++) {
      d[i] = dist(list[i], x, y, z);
      if (d[i] < min) { min = d[i]; best = i; }
    }
    for (let i = 0; i < list.length; i++) {
      const w = Math.max(0, 1 - (d[i] - min) / 0.045);
      weights[v * B.length + list[i].bone] += w * w * w;
    }
    region[v * 2] = list[best].part;
    region[v * 2 + 1] = y;
  }
  const packed = packWeights(smoothWeights(mesh.indices, weights, B.length, 6), B.length);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(mesh.positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(mesh.normals, 3));
  geo.setAttribute("patternPos", new THREE.BufferAttribute(mesh.positions.slice(), 3));
  geo.setAttribute("patternNormal", new THREE.BufferAttribute(mesh.normals.slice(), 3));
  geo.setAttribute("region", new THREE.BufferAttribute(region, 2));
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(packed.skinIndex, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(packed.skinWeight, 4));
  geo.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  cached = geo;
  return geo;
}

type PoseMap = Partial<Record<BoneName, V3>> & { lift?: number; tilt?: number };

// Euler rotations from the bind pose: +x swings a limb forward (toward -Z), z raises it sideways.
function poseFor(state: MoveState | "menu", t: number, phase: number): PoseMap {
  const s = Math.sin(phase), c = Math.cos(phase);
  switch (state) {
    case "walk":
    case "sprint": {
      const a = state === "sprint" ? 1 : 0.55;
      return {
        thighL: [s * 0.8 * a, 0, 0], thighR: [-s * 0.8 * a, 0, 0],
        shinL: [-(0.4 + 0.7 * Math.max(0, c)) * a, 0, 0], shinR: [-(0.4 + 0.7 * Math.max(0, -c)) * a, 0, 0],
        armL: [-s * 0.8 * a, 0, -0.1], armR: [s * 0.8 * a, 0, 0.1],
        foreL: [0.9 * a, 0, 0], foreR: [0.9 * a, 0, 0],
        chest: [-0.2 * a, s * 0.1, 0], head: [0.15 * a, 0, 0],
      };
    }
    case "jump":
    case "fall":
      return {
        thighL: [0.7, 0, -0.15], shinL: [-1.2, 0, 0], thighR: [0.15, 0, 0.15], shinR: [-0.5, 0, 0],
        armL: [0.3, 0, -1.1], armR: [0.3, 0, 1.1], foreL: [0.5, 0, 0], foreR: [0.5, 0, 0], tilt: state === "fall" ? -0.35 : 0,
      };
    case "swing":
      return {
        armR: [2.85, 0, 0.1], foreR: [0.1, 0, 0], armL: [-0.5, 0, -0.7], foreL: [0.7, 0, 0],
        thighL: [1.0 + s * 0.05, 0, -0.1], shinL: [-1.5, 0, 0], thighR: [-0.25, 0, 0.1], shinR: [-0.6, 0, 0],
        head: [0.25, 0, 0], tilt: -0.3,
      };
    case "zip":
      return { armL: [1.7, 0, 0.1], armR: [1.7, 0, -0.1], thighL: [-0.2, 0, 0], thighR: [0.2, 0, 0], shinL: [-0.8, 0, 0], shinR: [-0.4, 0, 0], tilt: -0.9 };
    case "wall":
    case "wallrun":
      return {
        armL: [2.3 + s * 0.4, 0, -0.5], armR: [2.3 - s * 0.4, 0, 0.5], foreL: [0.4, 0, 0], foreR: [0.4, 0, 0],
        thighL: [1.2 - s * 0.35, 0, -0.55], thighR: [1.2 + s * 0.35, 0, 0.55], shinL: [-1.9, 0, 0], shinR: [-1.9, 0, 0], head: [0.3, 0, 0],
      };
    case "punch":
      return { armR: [1.55, 0, 0.05], armL: [0.6, 0, -0.3], foreL: [2.0, 0, 0], chest: [0, 0.35, 0] };
    case "trick":
      return { thighL: [1.8, 0, 0], thighR: [1.8, 0, 0], shinL: [-2.2, 0, 0], shinR: [-2.2, 0, 0], armL: [1.2, 0, -0.4], armR: [1.2, 0, 0.4], tilt: t * 9 };
    case "perch":
    case "menu":
      return {
        lift: -0.64,
        thighL: [2.15, 0, -0.6], shinL: [-2.55, 0, 0.22], thighR: [2.0, 0, 0.55], shinR: [-2.45, 0, -0.18],
        hips: [-0.15, 0, 0], spine: [-0.45, 0, 0], chest: [-0.32 + Math.sin(t * 1.4) * 0.025, 0, 0], head: [0.75, 0.25 + Math.sin(t * 0.35) * 0.3, 0],
        armL: [1.15, 0, 0.12], foreL: [0.2, 0, 0], armR: [0.55, 0, 0.55], foreR: [1.3, 0, 0],
      };
    default:
      return { armL: [0.02, 0, -0.02 + Math.sin(t * 1.5) * 0.012], armR: [0.02, 0, 0.02 - Math.sin(t * 1.5) * 0.012], foreL: [0.15, 0, 0], foreR: [0.15, 0, 0], chest: [Math.sin(t * 1.5) * 0.012, 0, 0] };
  }
}

export class HeroBody {
  readonly group = new THREE.Group();
  readonly uniforms: SuitUniforms[] = [];
  private tiltGroup = new THREE.Group();
  private bones: THREE.Bone[] = [];
  private phase = 0;
  private e = new THREE.Euler();
  private q = new THREE.Quaternion();
  private lift = 0;

  constructor(suit: SuitId) {
    const { material, uniforms } = createSuitMaterial(suit, true);
    this.uniforms.push(uniforms);
    for (let i = 0; i < B.length; i++) {
      const bone = new THREE.Bone();
      bone.name = B[i];
      const p = PARENT[i] >= 0 ? JOINTS[PARENT[i]] : [0, 0, 0];
      bone.position.set(JOINTS[i][0] - p[0], JOINTS[i][1] - p[1], JOINTS[i][2] - p[2]);
      if (PARENT[i] >= 0) this.bones[PARENT[i]].add(bone);
      this.bones.push(bone);
    }
    const mesh = new THREE.SkinnedMesh(buildBodyGeometry(), material);
    mesh.add(this.bones[0]);
    mesh.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton(this.bones));
    mesh.castShadow = true;
    mesh.frustumCulled = false;

    for (const s of [0, 1]) {
      const side: 1 | -1 = s ? 1 : -1;
      const handSuit = createSuitMaterial(suit);
      this.uniforms.push(handSuit.uniforms);
      const geo = toBufferGeometry(buildHandGeometry(side, 0.0042));
      geo.deleteAttribute("skinIndex");
      geo.deleteAttribute("skinWeight");
      const hand = new THREE.Mesh(geo, handSuit.material);
      hand.castShadow = true;
      const elbow = new THREE.Vector3(...JOINTS[s ? 7 : 5]);
      const wrist = new THREE.Vector3(...WRIST[s]);
      const dir = wrist.clone().sub(elbow);
      const len = dir.length();
      dir.normalize();
      // fingers along the forearm, palm facing the thigh
      const z = dir.clone().negate();
      const y = new THREE.Vector3(side, 0, 0).addScaledVector(z, -side * z.x).normalize();
      const x = new THREE.Vector3().crossVectors(y, z);
      hand.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
      hand.position.copy(dir).multiplyScalar(len);
      // trim the hand mesh's upper forearm; the body supplies it
      const idx = geo.getIndex()!, pos = geo.getAttribute("position");
      const keep: number[] = [];
      for (let i = 0; i < idx.count; i += 3) if (pos.getZ(idx.getX(i)) < 0.15) keep.push(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2));
      geo.setIndex(keep);
      this.bones[s ? 7 : 5].add(hand);
    }
    this.tiltGroup.position.y = 1;
    const inner = new THREE.Group();
    inner.position.y = -1;
    inner.add(mesh);
    this.tiltGroup.add(inner);
    this.group.add(this.tiltGroup);
  }

  setSuit(id: SuitId) {
    for (const u of this.uniforms) applySuit(u, id);
  }

  animate(dt: number, state: MoveState | "menu", t: number, speed: number) {
    this.phase += dt * Math.min(14, 3 + speed * 0.75);
    const pose = poseFor(state, t, this.phase);
    const k = 1 - Math.exp(-12 * dt);
    this.bones.forEach((bone, i) => {
      const r = pose[B[i]] ?? [0, 0, 0];
      this.q.setFromEuler(this.e.set(r[0], r[1], r[2]));
      bone.quaternion.slerp(this.q, k);
    });
    this.lift += ((pose.lift ?? 0) - this.lift) * k;
    this.tiltGroup.position.y = 1 + this.lift;
    const tilt = pose.tilt ?? 0;
    this.tiltGroup.rotation.x = state === "trick" ? tilt : this.tiltGroup.rotation.x + (tilt - Math.atan2(Math.sin(this.tiltGroup.rotation.x), Math.cos(this.tiltGroup.rotation.x))) * k;
  }
}
