/**
 * Procedural humanoid animation. A pose is a list of limb directions in character space
 * (+Z forward, +Y up, x = outward), so any two poses blend without joint flips.
 */
import * as THREE from "three";
import { CLIPS, isClip, span, type BodyPose, type ClipName } from "./actions";
import { BONE, variantInfo } from "./human";

export type Anim =
  | "idle" | "walk" | "run" | "talk" | "phone" | "sit" | "wave" | "react" | "look" | "flee" | "steal"
  | "guard" | "windup" | "punchL" | "punchR" | "kick" | "dodge" | "stagger" | "down" | "surrender" | "webbed" | "arrested" | "arrest"
  | "swing" | "wall" | "jump" | "fall" | "zip" | "trick" | "perch" | ClipName;

export interface AnimParams {
  /** metres travelled, drives gait cycles */
  dist?: number;
  speed?: number;
  /** 0..1 progress through a one-shot attack */
  progress?: number;
  hand?: 0 | 1;
  lookYaw?: number;
  lookPitch?: number;
  seed?: number;
}

const ROOT_Y = 0, ROOT_X = 1, ROOT_YAW = 2, ROOT_Z = 3, SP_X = 4, SP_Y = 5, SP_Z = 6, HEAD_X = 7, HEAD_Y = 8;
const UAL = 9, FAL = 12, UAR = 15, FAR = 18, THL = 21, SHL = 24, THR = 27, SHR = 30, CURL_L = 33, CURL_R = 34, SIZE = 35;

const set = (p: Float32Array, at: number, x: number, y: number, z: number) => { p[at] = x; p[at + 1] = y; p[at + 2] = z; };
const pitch = (p: Float32Array, at: number, a: number, out: number) => set(p, at, out, -Math.cos(a), Math.sin(a));

const bodyA = new Float32Array(SIZE), bodyB = new Float32Array(SIZE);

/** A relaxed standing pose overridden by whatever the key specifies. */
function keyPose(p: Float32Array, k: BodyPose) {
  p.fill(0);
  set(p, UAL, ...(k.ual ?? [0.17, -1, 0.02])); set(p, UAR, ...(k.uar ?? [0.17, -1, 0.02]));
  set(p, FAL, ...(k.fal ?? [0.07, -1, 0.2])); set(p, FAR, ...(k.far ?? [0.07, -1, 0.2]));
  set(p, THL, ...(k.thl ?? [0.035, -1, 0])); set(p, THR, ...(k.thr ?? [0.035, -1, 0]));
  set(p, SHL, ...(k.shl ?? [0.02, -1, -0.02])); set(p, SHR, ...(k.shr ?? [0.02, -1, -0.02]));
  set(p, SP_X, ...(k.sp ?? [0, 0, 0]));
  p[ROOT_Y] = k.y ?? 0; p[ROOT_X] = k.lean ?? 0; p[ROOT_YAW] = k.yaw ?? 0; p[ROOT_Z] = k.tilt ?? 0;
  p[HEAD_X] = k.head?.[0] ?? 0; p[HEAD_Y] = k.head?.[1] ?? 0;
  p[CURL_L] = p[CURL_R] = k.curl ?? 0.35;
}

export function buildPose(p: Float32Array, anim: Anim, t: number, o: AnimParams) {
  if (isClip(anim)) {
    const [a, z, k] = span(CLIPS[anim].body, o.progress ?? 0);
    keyPose(bodyA, a);
    keyPose(bodyB, z);
    for (let i = 0; i < SIZE; i++) p[i] = bodyA[i] + (bodyB[i] - bodyA[i]) * k;
    return p;
  }
  p.fill(0);
  const seed = o.seed ?? 0;
  const breathe = Math.sin(t * 1.6 + seed);
  set(p, UAL, 0.17, -1, 0.02); set(p, UAR, 0.17, -1, 0.02);
  set(p, FAL, 0.07, -1, 0.2); set(p, FAR, 0.07, -1, 0.2);
  set(p, THL, 0.035, -1, 0); set(p, THR, 0.035, -1, 0);
  set(p, SHL, 0.02, -1, -0.02); set(p, SHR, 0.02, -1, -0.02);
  p[SP_X] = breathe * 0.012;
  p[CURL_L] = p[CURL_R] = 0.35;
  p[HEAD_Y] = o.lookYaw ?? Math.sin(t * 0.37 + seed * 3) * 0.25;
  p[HEAD_X] = o.lookPitch ?? 0;
  const phase = (o.dist ?? 0) * 3.6;
  const s = Math.sin(phase), c = Math.cos(phase);
  const both = (at: number, other: number, x: number, y: number, z: number) => { set(p, at, x, y, z); set(p, other, x, y, z); };
  const guard = () => {
    set(p, UAL, 0.32, -0.8, 0.42); set(p, FAL, -0.32, 0.75, 0.55);
    set(p, UAR, 0.34, -0.85, 0.3); set(p, FAR, -0.34, 0.8, 0.45);
    set(p, THL, 0.14, -0.95, 0.3); set(p, SHL, 0.06, -0.97, -0.18);
    set(p, THR, 0.16, -0.98, -0.12); set(p, SHR, 0.06, -0.93, -0.36);
    p[ROOT_Y] = -0.07; p[SP_X] += 0.12; p[CURL_L] = p[CURL_R] = 1.45; p[HEAD_Y] = o.lookYaw ?? 0;
  };
  switch (anim) {
    case "idle":
    case "look":
      if (anim === "idle") { p[ROOT_Z] = Math.sin(t * 0.45 + seed) * 0.012; }
      break;
    case "walk": {
      const amp = Math.min(0.55, 0.25 + (o.speed ?? 1.4) * 0.15);
      pitch(p, THL, s * amp, 0.03); pitch(p, SHL, s * amp - (Math.max(0, c) * 0.95 + 0.06), 0.02);
      pitch(p, THR, -s * amp, 0.03); pitch(p, SHR, -s * amp - (Math.max(0, -c) * 0.95 + 0.06), 0.02);
      pitch(p, UAL, -s * amp * 0.7, 0.14); pitch(p, FAL, -s * amp * 0.7 + 0.25 + Math.max(0, -s) * 0.25, 0.08);
      pitch(p, UAR, s * amp * 0.7, 0.14); pitch(p, FAR, s * amp * 0.7 + 0.25 + Math.max(0, s) * 0.25, 0.08);
      p[ROOT_Y] = Math.abs(c) * 0.028 - 0.03;
      p[SP_Y] = s * 0.08; p[ROOT_YAW] = -s * 0.05; p[ROOT_X] = 0.03;
      break;
    }
    case "run":
    case "flee": {
      const amp = 0.9;
      pitch(p, THL, s * amp + 0.15, 0.04); pitch(p, SHL, s * amp + 0.15 - (Math.max(0, c) * 1.7 + 0.35), 0.02);
      pitch(p, THR, -s * amp + 0.15, 0.04); pitch(p, SHR, -s * amp + 0.15 - (Math.max(0, -c) * 1.7 + 0.35), 0.02);
      pitch(p, UAL, -s * 0.85, 0.16); pitch(p, FAL, -s * 0.85 + 1.5, -0.04);
      pitch(p, UAR, s * 0.85, 0.16); pitch(p, FAR, s * 0.85 + 1.5, -0.04);
      p[ROOT_Y] = Math.abs(c) * 0.07 - 0.07;
      p[ROOT_X] = 0.14; p[SP_X] = 0.1; p[SP_Y] = s * 0.14; p[CURL_L] = p[CURL_R] = 1.1;
      if (anim === "flee") p[HEAD_Y] = Math.sin(t * 2.3 + seed) > 0.55 ? 1.1 : 0;
      else p[HEAD_Y] = o.lookYaw ?? 0;
      break;
    }
    case "talk": {
      const g = Math.sin(t * 2.3 + seed), h = Math.sin(t * 1.7 + seed * 2);
      set(p, UAR, 0.22, -0.9, 0.24 + g * 0.08); set(p, FAR, 0.1 + h * 0.2, -0.05 + g * 0.3, 1);
      if (h > 0.2) { set(p, UAL, 0.22, -0.92, 0.18); set(p, FAL, 0.05, -0.25, 1); }
      p[HEAD_X] = Math.sin(t * 3.1 + seed) * 0.07; p[CURL_L] = p[CURL_R] = 0.15;
      break;
    }
    case "phone":
      if (seed % 2 < 1) {
        set(p, UAR, 0.34, -0.82, 0.28); set(p, FAR, -0.55, 0.82, 0.12); p[HEAD_Y] = -0.2; p[CURL_R] = 0.9;
      } else {
        set(p, UAR, 0.14, -0.94, 0.28); set(p, FAR, -0.42, 0.12, 0.9); p[HEAD_X] = 0.42; p[HEAD_Y] = -0.12; p[CURL_R] = 0.8;
      }
      break;
    case "sit":
      p[ROOT_Y] = -0.44; p[SP_X] = -0.05 + breathe * 0.01;
      both(THL, THR, 0.09, -0.1, 1); both(SHL, SHR, 0.03, -1, 0.06);
      both(UAL, UAR, 0.16, -0.95, 0.18); both(FAL, FAR, -0.16, -0.35, 0.95);
      break;
    case "wave":
      set(p, UAR, 0.95, 0.25, 0.18); set(p, FAR, 0.1 + Math.sin(t * 9) * 0.45, 1, 0.05); p[CURL_R] = 0.05;
      break;
    case "react":
      set(p, UAL, 0.5, -0.75, 0.35); set(p, FAL, -0.05, 0.55, 0.85);
      set(p, UAR, 0.55, -0.7, 0.3); set(p, FAR, -0.05, 0.6, 0.8);
      p[SP_X] = -0.12; p[CURL_L] = p[CURL_R] = 0.1;
      set(p, THR, 0.08, -1, -0.18);
      break;
    case "steal":
      p[ROOT_Y] = -0.1; p[SP_X] = 0.35; p[SP_Y] = 0.2;
      set(p, UAR, 0.1, -0.55, 0.8); set(p, FAR, -0.1, -0.2 + Math.sin(t * 7) * 0.12, 1);
      set(p, THL, 0.08, -0.96, 0.28); set(p, SHL, 0.04, -0.95, -0.3);
      p[HEAD_Y] = Math.sin(t * 2.6) * 0.9;
      break;
    case "guard":
      guard();
      p[ROOT_Y] += Math.sin(t * 5 + seed) * 0.012;
      break;
    case "windup":
      guard();
      set(p, UAR, 0.6, -0.15, -0.72); set(p, FAR, -0.12, 0.62, 0.75);
      p[SP_Y] = -0.6; p[SP_X] = -0.02;
      break;
    case "punchL":
    case "punchR": {
      guard();
      const k = Math.sin(Math.PI * Math.min(1, (o.progress ?? 0.5) * 1.15));
      const left = anim === "punchL";
      const u = left ? UAL : UAR, f = left ? FAL : FAR;
      p[u] += (0.02 - p[u]) * k; p[u + 1] += (-0.1 - p[u + 1]) * k; p[u + 2] += (1 - p[u + 2]) * k;
      p[f] += (-0.14 - p[f]) * k; p[f + 1] += (0.06 - p[f + 1]) * k; p[f + 2] += (1 - p[f + 2]) * k;
      p[SP_Y] = (left ? -0.55 : 0.55) * k; p[SP_X] = 0.12 + 0.12 * k;
      break;
    }
    case "kick": {
      guard();
      const k = Math.sin(Math.PI * Math.min(1, (o.progress ?? 0.5) * 1.1));
      set(p, THR, 0.08, -1 + k * 0.95, -0.1 + k * 1.1);
      set(p, SHR, 0.03, -1 + k * 1.05, -0.4 + k * 1.35);
      set(p, THL, 0.08, -1, 0.02); set(p, SHL, 0.04, -1, -0.05);
      p[SP_X] = -0.3 * k; p[ROOT_X] = -0.18 * k; p[SP_Y] = -0.3 * k; p[ROOT_Y] = -0.02;
      set(p, UAL, 0.75, -0.5, 0.3);
      break;
    }
    case "stagger":
      p[SP_X] = -0.38 + Math.sin(t * 11) * 0.04; p[ROOT_X] = -0.12; p[HEAD_X] = -0.25; p[ROOT_Z] = Math.sin(t * 6) * 0.08;
      set(p, UAL, 0.8, -0.55, -0.15); set(p, UAR, 0.75, -0.62, 0.1);
      set(p, FAL, 0.55, -0.4, 0.6); set(p, FAR, 0.4, -0.3, 0.75);
      set(p, THL, 0.1, -0.97, 0.25); set(p, SHL, 0.05, -1, -0.1); set(p, THR, 0.12, -0.95, -0.25); set(p, SHR, 0.05, -0.9, -0.45);
      p[CURL_L] = p[CURL_R] = 0.2;
      break;
    case "down":
      p[ROOT_Y] = -0.82; p[ROOT_X] = -0.3; p[SP_X] = 0.55 + breathe * 0.02; p[HEAD_X] = 0.45; p[HEAD_Y] = Math.sin(t * 1.3) * 0.25;
      set(p, THL, 0.28, -0.1, 1); set(p, SHL, 0.05, -0.35, 0.95); set(p, THR, 0.2, 0.3, 0.92); set(p, SHR, 0.05, -1, 0.2);
      both(UAL, UAR, 0.4, -0.92, 0.1); both(FAL, FAR, -0.1, -0.55, 0.82);
      break;
    case "surrender":
      p[ROOT_Y] = -0.46; p[HEAD_X] = 0.25; p[HEAD_Y] = 0;
      both(THL, THR, 0.12, -1, 0.14); both(SHL, SHR, 0.04, -0.08, -1);
      both(UAL, UAR, 0.92, 0.2, 0.08); both(FAL, FAR, 0.02, 1, 0.1);
      p[CURL_L] = p[CURL_R] = 0.05;
      break;
    case "webbed": {
      const w = Math.sin(t * 7 + seed) * 0.08;
      p[SP_Z] = w; p[HEAD_Y] = w * 4; p[SP_X] = 0.12;
      both(UAL, UAR, 0.07, -1, 0.02); both(FAL, FAR, -0.14, -0.9, 0.3);
      both(THL, THR, -0.02, -1, 0.02); both(SHL, SHR, -0.02, -1, -0.06);
      break;
    }
    case "arrested":
      p[HEAD_X] = 0.4; p[HEAD_Y] = 0;
      both(UAL, UAR, 0.14, -0.95, -0.28); both(FAL, FAR, -0.6, -0.62, -0.42);
      break;
    case "arrest":
      p[SP_X] = 0.2;
      set(p, UAL, 0.18, -0.55, 0.8); set(p, FAL, -0.22, -0.05, 1);
      set(p, UAR, 0.18, -0.55, 0.8); set(p, FAR, -0.22, -0.1, 1);
      set(p, THL, 0.08, -0.96, 0.25); set(p, SHL, 0.04, -0.98, -0.18);
      break;
    case "swing": {
      const left = o.hand === 0;
      set(p, left ? UAL : UAR, 0.16, 0.96, 0.24); set(p, left ? FAL : FAR, -0.02, 1, 0.22);
      set(p, left ? UAR : UAL, 0.66, -0.52, -0.42); set(p, left ? FAR : FAL, 0.45, -0.75, 0.1);
      set(p, THL, 0.1, -0.82, 0.55); set(p, SHL, 0.04, -0.75, -0.55);
      set(p, THR, 0.08, -0.98, -0.12); set(p, SHR, 0.03, -0.82, -0.55);
      p[left ? CURL_L : CURL_R] = 1.5; p[ROOT_X] = -Math.min(0.55, (o.speed ?? 0) * 0.012); p[HEAD_X] = 0;
      break;
    }
    case "wall": {
      const k = Math.sin((o.dist ?? 0) * 4);
      set(p, UAL, 0.55, 0.55 + k * 0.25, 0.62); set(p, FAL, -0.08, 0.8 + k * 0.2, 0.6);
      set(p, UAR, 0.55, 0.55 - k * 0.25, 0.62); set(p, FAR, -0.08, 0.8 - k * 0.2, 0.6);
      set(p, THL, 0.62, -0.55 - k * 0.2, 0.56); set(p, SHL, 0.05, -0.92, -0.38);
      set(p, THR, 0.62, -0.55 + k * 0.2, 0.56); set(p, SHR, 0.05, -0.92, -0.38);
      p[ROOT_X] = 0.12; p[HEAD_X] = -0.35; p[CURL_L] = p[CURL_R] = 0.1;
      break;
    }
    case "jump":
      set(p, UAL, 0.45, 0.55, 0.5); set(p, FAL, 0.05, 0.85, 0.5); set(p, UAR, 0.6, -0.5, -0.4); set(p, FAR, 0.4, -0.7, 0.3);
      set(p, THL, 0.08, -0.4, 0.92); set(p, SHL, 0.04, -0.95, -0.2); set(p, THR, 0.05, -1, -0.15); set(p, SHR, 0.03, -0.9, -0.42);
      break;
    case "fall":
      set(p, UAL, 0.93, 0.1 + Math.sin(t * 6) * 0.08, 0.18); set(p, FAL, 0.65, 0.45, 0.55);
      set(p, UAR, 0.93, 0.1 - Math.sin(t * 6) * 0.08, 0.18); set(p, FAR, 0.65, 0.45, 0.55);
      set(p, THL, 0.2, -0.9, 0.35); set(p, SHL, 0.06, -0.85, -0.5); set(p, THR, 0.2, -0.96, -0.06); set(p, SHR, 0.06, -0.8, -0.58);
      p[ROOT_X] = 0.18; p[CURL_L] = p[CURL_R] = 0.15;
      break;
    case "perch":
      p[ROOT_Y] = -0.56;
      p[SP_X] = 0.42 + breathe * 0.015; p[HEAD_X] = -0.3;
      p[HEAD_Y] = Math.sin(t * 0.31) * 0.6;
      set(p, THL, 0.5, -0.06, 0.86); set(p, SHL, 0.02, -0.92, -0.4);
      set(p, THR, 0.44, -0.3, 0.84); set(p, SHR, 0.04, -0.88, -0.48);
      set(p, UAL, 0.28, -0.78, 0.56); set(p, FAL, -0.3, -0.7, 0.65);
      set(p, UAR, 0.42, -0.9, 0.12); set(p, FAR, 0.05, -0.85, 0.52);
      break;
    case "zip":
      p[ROOT_X] = 0.55; p[HEAD_X] = -0.5;
      both(UAL, UAR, 0.14, 0.6, 0.8); both(FAL, FAR, -0.05, 0.62, 0.78);
      set(p, THL, 0.1, -0.85, -0.5); set(p, SHL, 0.04, -0.4, -0.92); set(p, THR, 0.08, -0.95, 0.1); set(p, SHR, 0.03, -0.55, -0.84);
      p[CURL_L] = p[CURL_R] = 1.3;
      break;
    case "trick":
      p[ROOT_X] = (o.progress ?? 0) * Math.PI * 2;
      both(THL, THR, 0.12, 0.05, 1); both(SHL, SHR, 0.05, -1, -0.15);
      both(UAL, UAR, 0.3, -0.55, 0.75); both(FAL, FAR, -0.3, -0.35, 0.9);
      p[SP_X] = 0.45;
      break;
  }
  return p;
}

const basis = (dir: THREE.Vector3, pole: THREE.Vector3, out: THREE.Quaternion) => {
  const x = bx.copy(dir).normalize();
  const y = by.copy(pole).addScaledVector(x, -pole.dot(x));
  if (y.lengthSq() < 1e-6) y.set(0, 1, 0).addScaledVector(x, -x.y);
  y.normalize();
  return out.setFromRotationMatrix(bm.makeBasis(x, y, bz.crossVectors(x, y)));
};
const bx = new THREE.Vector3(), by = new THREE.Vector3(), bz = new THREE.Vector3(), bm = new THREE.Matrix4();

/** Curl axis for every finger bone, derived from the hand's own bind geometry. */
export function handFrame(variant: number, side: "l" | "r") {
  const h = variantInfo(variant).heads;
  const v = (n: string) => new THREE.Vector3(...(h[BONE[`${n}_${side}`]] as unknown as [number, number, number]));
  const wrist = v("hand");
  const dir = v("middle_01").sub(wrist).normalize();
  const dorsal = new THREE.Vector3().crossVectors(v("index_01").sub(wrist), v("pinky_01").sub(wrist)).normalize();
  const sign = side === "l" ? 1 : -1;
  if (dorsal.x * sign + dorsal.y < 0) dorsal.negate();
  const palm = dorsal.clone().negate();
  const fingers = ["thumb", "index", "middle", "ring", "pinky"].map((name) => {
    const d = v(`${name}_02`).sub(v(`${name}_01`)).normalize();
    const toward = name === "thumb" ? palm.clone().add(v("pinky_01").sub(v("thumb_02")).normalize()).normalize() : palm;
    return { name, axis: new THREE.Vector3().crossVectors(d, toward).normalize() };
  });
  return { dir, dorsal, fingers };
}

export class HumanAnimator {
  private cur = new Float32Array(SIZE);
  private tgt = new Float32Array(SIZE);
  private first = true;
  private restPelvis: THREE.Vector3;
  private rest: Record<string, THREE.Quaternion> = {};
  private hands: ReturnType<typeof handFrame>[];
  private v = new THREE.Vector3();
  private pole = new THREE.Vector3();
  private e = new THREE.Euler();
  private qa = new THREE.Quaternion();
  private qb = new THREE.Quaternion();

  constructor(private bones: THREE.Bone[], variant: number) {
    this.restPelvis = bones[BONE.pelvis].position.clone();
    const h = variantInfo(variant).heads;
    for (const [bone, child] of [["upperarm", "lowerarm"], ["lowerarm", "hand"], ["thigh", "calf"], ["calf", "foot"]])
      for (const side of ["l", "r"]) {
        const a = h[BONE[`${bone}_${side}`]], b = h[BONE[`${child}_${side}`]];
        const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        const pole = new THREE.Vector3(0, 0, bone === "thigh" || bone === "calf" ? 1 : -1);
        this.rest[`${bone}_${side}`] = basis(dir, pole, new THREE.Quaternion()).invert();
      }
    this.hands = [handFrame(variant, "l"), handFrame(variant, "r")];
  }

  private limb(upper: string, lower: string, p: Float32Array, u: number, f: number, sign: number, arm: boolean) {
    const b = this.bones;
    if (arm) this.pole.set(0.22 * sign, -0.45, -0.86);
    else this.pole.set(0.08 * sign, 0, 1);
    const qu = basis(this.v.set(p[u] * sign, p[u + 1], p[u + 2]), this.pole, this.qa).multiply(this.rest[upper]);
    b[BONE[upper]].quaternion.copy(qu);
    const ql = basis(this.v.set(p[f] * sign, p[f + 1], p[f + 2]), this.pole, this.qb).multiply(this.rest[lower]);
    b[BONE[lower]].quaternion.copy(qu).invert().multiply(ql);
    return ql;
  }

  /** Blend toward `anim` and write bone transforms. */
  update(dt: number, anim: Anim, t: number, o: AnimParams = {}, rate = 10) {
    buildPose(this.tgt, anim, t, o);
    const attack = anim === "punchL" || anim === "punchR" || anim === "kick";
    // clips carry their own easing, so they are followed tightly; the spin must not be low-passed
    const clip = isClip(anim);
    const k = this.first || anim === "trick" || anim === "tempest" || anim === "dash2" ? 1 : 1 - Math.exp(-(clip ? 24 : attack ? 30 : anim === "walk" || anim === "run" ? 16 : rate) * dt);
    this.first = false;
    const c = this.cur;
    for (let i = 0; i < SIZE; i++) c[i] += (this.tgt[i] - c[i]) * k;
    const b = this.bones;
    const pelvis = b[BONE.pelvis];
    pelvis.position.copy(this.restPelvis);
    pelvis.position.y += c[ROOT_Y];
    pelvis.quaternion.setFromEuler(this.e.set(c[ROOT_X], c[ROOT_YAW], c[ROOT_Z], "YXZ"));
    for (const s of ["spine_01", "spine_02", "spine_03"]) b[BONE[s]].quaternion.setFromEuler(this.e.set(c[SP_X] / 3, c[SP_Y] / 3, c[SP_Z] / 3, "YXZ"));
    b[BONE.neck_01].quaternion.setFromEuler(this.e.set(c[HEAD_X] * 0.4, c[HEAD_Y] * 0.4, 0, "YXZ"));
    b[BONE.head].quaternion.setFromEuler(this.e.set(c[HEAD_X] * 0.6, c[HEAD_Y] * 0.6, 0, "YXZ"));
    this.limb("upperarm_l", "lowerarm_l", c, UAL, FAL, 1, true);
    this.limb("upperarm_r", "lowerarm_r", c, UAR, FAR, -1, true);
    for (const [side, sign, th, sh] of [["l", 1, THL, SHL], ["r", -1, THR, SHR]] as const) {
      const shin = this.limb(`thigh_${side}`, `calf_${side}`, c, th, sh, sign, false);
      // keep soles roughly parallel to the ground
      b[BONE[`foot_${side}`]].quaternion.copy(shin).invert().slerp(this.qa.identity(), anim === "fall" || anim === "swing" || anim === "zip" ? 0.8 : 0.08);
    }
    this.hands.forEach((hand, i) => {
      const side = i === 0 ? "l" : "r", curl = c[i === 0 ? CURL_L : CURL_R];
      for (const f of hand.fingers) for (let j = 1; j <= 3; j++)
        b[BONE[`${f.name}_0${j}_${side}`]].quaternion.setFromAxisAngle(f.axis, f.name === "thumb" ? curl * (j === 1 ? 0.2 : 0.55) : curl * (j === 1 ? 0.8 : 1));
    });
  }
}
