/**
 * One shared human anatomy (MakeHuman CC0 mesh + game_engine rig) drives every person in the game:
 * the hero, remote players, first-person arms, civilians, police and suspects.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { HUMAN_BIN, HUMAN_META } from "./humanData";

export const BONE_NAMES: readonly string[] = HUMAN_META.bones;
export const PARENTS: readonly number[] = HUMAN_META.parents;
export const BONE = Object.fromEntries(HUMAN_META.bones.map((n, i) => [n, i])) as Record<string, number>;
export const VARIANT_NAMES = HUMAN_META.variants.map((v) => v.name);
export const variantInfo = (i: number) => HUMAN_META.variants[i];

interface Decoded {
  skinIndex: Uint8Array;
  skinWeight: Float32Array;
  lods: Uint16Array[];
  positions: Float32Array[];
  adjacency: number[][];
}
let cache: Decoded | null = null;

export function humanData(): Decoded {
  if (cache) return cache;
  const s = atob(HUMAN_BIN);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  const n = HUMAN_META.vertices;
  let o = 0;
  const take = (len: number) => bytes.slice(o, (o += len));
  const skinIndex = take(n * 4);
  const skinWeight = Float32Array.from(take(n * 4), (x) => x / 255);
  const lods = HUMAN_META.lods.map((len) => new Uint16Array(take(len * 2).buffer));
  const positions = HUMAN_META.variants.map(() => Float32Array.from(new Int16Array(take(n * 6).buffer), (x) => x / 1e4));
  const sets = Array.from({ length: n }, () => new Set<number>());
  const t = lods[0];
  for (let i = 0; i < t.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = t[i + k], b = t[i + ((k + 1) % 3)];
    sets[a].add(b);
    sets[b].add(a);
  }
  return (cache = { skinIndex, skinWeight, lods, positions, adjacency: sets.map((x) => [...x]) });
}

/** Bones have identity rotation in the bind pose, so bone-local axes are character axes. */
export function createRig(variant: number) {
  const heads = HUMAN_META.variants[variant].heads;
  const bones = BONE_NAMES.map((name) => {
    const b = new THREE.Bone();
    b.name = name;
    return b;
  });
  bones.forEach((b, i) => {
    const p = PARENTS[i] >= 0 ? heads[PARENTS[i]] : [0, 0, 0];
    b.position.set(heads[i][0] - p[0], heads[i][1] - p[1], heads[i][2] - p[2]);
    if (PARENTS[i] >= 0) bones[PARENTS[i]].add(b);
  });
  return bones;
}

export function skinned(geo: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], variant: number) {
  const bones = createRig(variant);
  const mesh = new THREE.SkinnedMesh(geo, material);
  mesh.add(bones[0]);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  return { mesh, bones };
}

// ---------------------------------------------------------------- per-vertex helpers
const ARM = /^(upperarm|lowerarm|hand|index|middle|ring|pinky|thumb)/;
const HAND = /^(hand|index|middle|ring|pinky|thumb)/;
export const weightOf = (v: number, test: (name: string) => boolean) => {
  const d = humanData();
  let w = 0;
  for (let k = 0; k < 4; k++) if (d.skinWeight[v * 4 + k] && test(BONE_NAMES[d.skinIndex[v * 4 + k]])) w += d.skinWeight[v * 4 + k];
  return w;
};

function smooth(pos: Float32Array, mask: (v: number) => number, iterations: number, shrink = false) {
  const { adjacency } = humanData();
  const n = pos.length / 3;
  const weights = Float32Array.from({ length: n }, (_, v) => mask(v));
  const active: number[] = [];
  weights.forEach((w, v) => w > 0 && active.push(v));
  const next = new Float32Array(active.length * 3);
  // alternating Taubin passes keep volume while removing anatomical micro-detail
  for (let it = 0; it < iterations * 2; it++) {
    const factor = it % 2 === 0 ? 0.62 : shrink ? 0.62 : -0.6;
    active.forEach((v, i) => {
      const nb = adjacency[v];
      for (let a = 0; a < 3; a++) {
        let s = 0;
        for (const u of nb) s += pos[u * 3 + a];
        next[i * 3 + a] = pos[v * 3 + a] + (s / nb.length - pos[v * 3 + a]) * factor * weights[v];
      }
    });
    active.forEach((v, i) => {
      for (let a = 0; a < 3; a++) pos[v * 3 + a] = next[i * 3 + a];
    });
  }
}

/** Fuse the toes into a rounded boot: push foot vertices out to a smooth envelope. */
function bootShell(pos: Float32Array, bind: Float32Array, variant: number, grow: number) {
  const heads = HUMAN_META.variants[variant].heads;
  const tails = HUMAN_META.variants[variant].tails;
  for (const side of ["l", "r"]) {
    const ankle = heads[BONE[`foot_${side}`]], ball = heads[BONE[`ball_${side}`]], tip = tails[BONE[`ball_${side}`]];
    const sign = side === "l" ? 1 : -1;
    const foot: number[] = [];
    let front = -1;
    for (let v = 0; v < bind.length / 3; v++) if (bind[v * 3] * sign > 0 && bind[v * 3 + 1] < 0.085) {
      foot.push(v);
      front = Math.max(front, bind[v * 3 + 2]);
    }
    const start = ankle[2] + 0.035;
    for (const v of foot) {
      const z = bind[v * 3 + 2];
      if (z < start) continue;
      const u = Math.min(1, (z - start) / (front - start));
      const along = Math.min(1, Math.max(0, (z - ankle[2]) / (ball[2] - ankle[2] || 1)));
      const cx = ankle[0] + (ball[0] - ankle[0]) * along + (z > ball[2] ? (tip[0] - ball[0]) * u * 0.5 : 0);
      const round = Math.sqrt(Math.max(0.12, 1 - Math.pow(Math.max(0, u - 0.55) / 0.47, 2)));
      const halfW = (0.052 + grow) * round, height = (0.088 - 0.042 * u + grow) * (0.5 + 0.5 * round);
      const dx = (bind[v * 3] - cx) / halfW, dy = (bind[v * 3 + 1] - height / 2) / (height / 2);
      const r = Math.pow(Math.abs(dx) ** 3 + Math.abs(dy) ** 3, 1 / 3) || 1;
      const blend = Math.min(1, (z - start) / 0.04);
      pos[v * 3] += (cx + (dx / r) * halfW - pos[v * 3]) * blend;
      pos[v * 3 + 1] += (Math.max(0.002, height / 2 + ((dy / r) * height) / 2) - pos[v * 3 + 1]) * blend;
      if (u > 0.85) pos[v * 3 + 2] = Math.min(pos[v * 3 + 2], front - (u - 0.85) * 0.05);
    }
  }
}

function normalsOf(pos: Float32Array) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(humanData().lods[0], 1));
  g.computeVertexNormals();
  return g.getAttribute("normal").array as Float32Array;
}

// ---------------------------------------------------------------- hero
export interface HeroGeometry {
  body: THREE.BufferGeometry;
  visor: THREE.BufferGeometry;
}
let hero: HeroGeometry | null = null;

/** Attributes used by the suit shader: bind position and (armness, along-arm, headness, side). */
export function heroGeometry(): HeroGeometry {
  if (hero) return hero;
  const d = humanData();
  const info = HUMAN_META.variants[0];
  const n = HUMAN_META.vertices;
  const bind = d.positions[0];
  const pos = bind.slice();
  const neckY = info.heads[BONE.neck_01][1];
  const headW = Float32Array.from({ length: n }, (_, v) => weightOf(v, (b) => b === "head" || b === "neck_01"));

  // athletic-wear modesty on chest and hips, and smooth boots without toes
  smooth(pos, (v) => {
    const y = bind[v * 3 + 1], x = Math.abs(bind[v * 3]);
    if (y > 0.82 && y < 1.02 && x < 0.13) return 0.9;
    if (y > 1.27 && y < 1.4 && x > 0.05 && x < 0.16 && bind[v * 3 + 2] > 0.06) return 0.8;
    return 0;
  }, 8);
  bootShell(pos, bind, 0, 0.006);
  smooth(pos, (v) => (bind[v * 3 + 1] < 0.1 ? 1 : 0), 4);

  const normal = normalsOf(pos);
  for (let v = 0; v < n; v++) {
    const y = bind[v * 3 + 1];
    let off = 0.0015;
    if (y < 0.09) off = 0.006;
    else if (y < 0.4) off = 0.004;
    
    for (let a = 0; a < 3; a++) pos[v * 3 + a] += normal[v * 3 + a] * off;
  }

  const zone = new Float32Array(n * 4);
  for (let v = 0; v < n; v++) {
    const side = bind[v * 3] > 0 ? "l" : "r";
    const s = info.heads[BONE[`upperarm_${side}`]], w = info.heads[BONE[`hand_${side}`]];
    const ax = [w[0] - s[0], w[1] - s[1], w[2] - s[2]];
    const len2 = ax[0] * ax[0] + ax[1] * ax[1] + ax[2] * ax[2];
    const t = ((bind[v * 3] - s[0]) * ax[0] + (bind[v * 3 + 1] - s[1]) * ax[1] + (bind[v * 3 + 2] - s[2]) * ax[2]) / len2;
    zone.set([weightOf(v, (b) => ARM.test(b)), t, headW[v], weightOf(v, (b) => HAND.test(b))], v * 4);
  }

  const make = (index: Uint16Array, position: Float32Array) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(position, 3));
    g.setAttribute("patternPos", new THREE.BufferAttribute(bind, 3));
    g.setAttribute("zone", new THREE.BufferAttribute(zone, 4));
    g.setAttribute("skinIndex", new THREE.BufferAttribute(new Uint16Array(d.skinIndex), 4));
    g.setAttribute("skinWeight", new THREE.BufferAttribute(d.skinWeight, 4));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    return g;
  };
  const all = d.lods[0];
  const below: number[] = [];
  for (let i = 0; i < all.length; i += 3) {
    const tri = [all[i], all[i + 1], all[i + 2]];
    if (!tri.some((v) => bind[v * 3 + 1] > neckY + 0.028 && headW[v] > 0.3 && bind[v * 3 + 2] > 0.03) && !tri.every((v) => bind[v * 3 + 1] > neckY + 0.045)) below.push(...tri);
  }
  const body = make(Uint16Array.from(below), pos);
  body.computeVertexNormals();
  const helmet = helmetShell(pos, bind, neckY);

  const visor = visorBand(helmet, info.eyeL[1]);
  const whole = mergeGeometries([body, helmet])!;
  helmet.dispose();
  return (hero = { body: whole, visor });
}

const HEAD_Z = 0.045;

/**
 * The helmet: a smooth shell fitted to the outer envelope of the skull and jaw. Facial cavities,
 * ears and lips are gone entirely rather than smoothed over.
 */
function helmetShell(pos: Float32Array, bind: Float32Array, neckY: number) {
  const src = humanData().lods[0];
  const tris: number[] = [];
  let top = 0;
  for (let i = 0; i < src.length; i += 3) if (bind[src[i] * 3 + 1] > neckY - 0.03 && Math.abs(bind[src[i] * 3]) < 0.13) {
    tris.push(src[i], src[i + 1], src[i + 2]);
    top = Math.max(top, pos[src[i] * 3 + 1]);
  }
  const probe = new THREE.BufferGeometry();
  probe.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  probe.setIndex(tris);
  const mesh = new THREE.Mesh(probe, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const ray = new THREE.Raycaster();
  const COLS = 56, ROWS = 30, y0 = neckY + 0.012, crown = top - 0.085;
  const ys = Array.from({ length: ROWS + 1 }, (_, r) => y0 + (top + 0.008 - y0) * (r < ROWS - 8 ? (r / ROWS) * 1.0 : (ROWS - 8) / ROWS + (8 / ROWS) * Math.sin((Math.PI / 2) * ((r - ROWS + 8) / 8))));
  let radius = ys.map((y) => Array.from({ length: COLS }, (_, c) => {
    const th = (c / COLS) * Math.PI * 2;
    const dir = new THREE.Vector3(Math.sin(th), 0, Math.cos(th));
    ray.set(new THREE.Vector3(dir.x * 0.4, Math.min(y, crown), HEAD_Z + dir.z * 0.4), dir.clone().negate());
    const hit = ray.intersectObject(mesh)[0];
    return hit ? 0.4 - hit.distance : 0.04;
  }));
  probe.dispose();
  for (let pass = 0; pass < 6; pass++) {
    radius = radius.map((row, r) => row.map((v, c) => {
      const around = (row[(c + 1) % COLS] + row[(c + COLS - 1) % COLS] + v * 2) / 4;
      if (r === 0 || r === ROWS) return around;
      return (around + (radius[r - 1][c] + radius[r + 1][c] + v * 2) / 4) / 2;
    }));
  }
  const P: number[] = [], I: number[] = [], Z: number[] = [], SI: number[] = [], SW: number[] = [];
  for (let r = 0; r <= ROWS; r++) {
    // close the crown with an elliptical dome
    const k = Math.max(0, (ys[r] - crown) / (top + 0.008 - crown));
    const dome = Math.sqrt(Math.max(0, 1 - k * k));
    for (let c = 0; c <= COLS; c++) {
      const th = (c / COLS) * Math.PI * 2;
      const rad = (radius[r][c % COLS] + (r > 1 ? 0.007 : 0.003)) * dome;
      P.push(Math.sin(th) * rad, ys[r], HEAD_Z + Math.cos(th) * rad);
      Z.push(0, 0, 1, 0);
      const w = Math.min(1, Math.max(0, (ys[r] - y0) / 0.07));
      SI.push(BONE.head, BONE.neck_01, 0, 0);
      SW.push(w, 1 - w, 0, 0);
      if (r < ROWS && c < COLS) {
        const k = r * (COLS + 1) + c;
        I.push(k, k + 1, k + COLS + 1, k + 1, k + COLS + 2, k + COLS + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("patternPos", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("zone", new THREE.Float32BufferAttribute(Z, 4));
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(SI, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(SW, 4));
  g.setIndex(I);
  g.computeVertexNormals();
  return g;
}

/** A wrap-around lens that follows the helmet, so its outline is real geometry. */
function visorBand(helmet: THREE.BufferGeometry, eyeY: number) {
  const mesh = new THREE.Mesh(helmet, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const ray = new THREE.Raycaster();
  const COLS = 36, ROWS = 5, SPAN = 1.15;
  const P: number[] = [], uv: number[] = [], index: number[] = [];
  for (let c = 0; c <= COLS; c++) {
    const s = (c / COLS) * 2 - 1, th = s * SPAN, a = Math.abs(s);
    const top = eyeY + 0.02 + a * a * 0.014 - Math.max(0, a - 0.75) * 0.03;
    const bottom = Math.min(top - 0.005, eyeY - 0.015 + a * a * 0.022 + (a < 0.16 ? 0.01 * (1 - a / 0.16) : 0));
    for (let r = 0; r <= ROWS; r++) {
      const y = bottom + ((top - bottom) * r) / ROWS;
      const dir = new THREE.Vector3(Math.sin(th), 0, Math.cos(th));
      ray.set(new THREE.Vector3(dir.x * 0.4, y, HEAD_Z + dir.z * 0.4), dir.clone().negate());
      const hit = ray.intersectObject(mesh)[0];
      const rad = (hit ? 0.4 - hit.distance : 0.09) + 0.003 + Math.sin((r / ROWS) * Math.PI) * 0.0025;
      P.push(dir.x * rad, y, HEAD_Z + dir.z * rad);
      uv.push(c / COLS, r / ROWS);
      if (c < COLS && r < ROWS) {
        const k = c * (ROWS + 1) + r;
        index.push(k, k + ROWS + 1, k + 1, k + 1, k + ROWS + 1, k + ROWS + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  const n = P.length / 3;
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("patternPos", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("zone", new THREE.Float32BufferAttribute(new Float32Array(n * 4), 4));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { si[i * 4] = BONE.head; sw[i * 4] = 1; }
  g.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
  g.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** First-person arm: the hero's own triangles belonging to one arm. */
export function heroArmGeometry(side: "l" | "r") {
  const full = heroGeometry().body;
  const index = full.index!.array;
  const belongs = (v: number) => weightOf(v, (b) => b.endsWith(`_${side}`) && ARM.test(b)) > 0.55;
  const keep: number[] = [];
  for (let i = 0; i < index.length; i += 3) if (belongs(index[i]) && belongs(index[i + 1]) && belongs(index[i + 2])) keep.push(index[i], index[i + 1], index[i + 2]);
  const g = new THREE.BufferGeometry();
  for (const name of ["position", "normal", "patternPos", "zone", "skinIndex", "skinWeight"]) g.setAttribute(name, full.getAttribute(name));
  g.setIndex(keep);
  return g;
}

// ---------------------------------------------------------------- dressed people
export interface Look {
  variant: number;
  skin: number;
  hair: number;
  hairStyle: "short" | "long" | "bun" | "bald" | "buzz";
  top: number;
  bottom: number;
  shoes: number;
  sleeves: "long" | "short";
  shorts?: boolean;
  jacket?: number;
  stripes?: number;
  hat?: { color: number; kind: "cap" | "beanie" | "police" };
  mask?: number;
  gloves?: number;
  bag?: number;
  belt?: number;
  badge?: boolean;
  scale?: number;
}

const enum R { skin, top, bottom, shoe, hair, hat, mask, glove, jacket, lip, belt }

const geoCache = new Map<string, THREE.BufferGeometry[]>();

export function lookGeometry(look: Look): THREE.BufferGeometry[] {
  const key = JSON.stringify(look);
  let hit = geoCache.get(key);
  if (hit) return hit;
  const d = humanData();
  const n = HUMAN_META.vertices;
  const info = HUMAN_META.variants[look.variant];
  const bind = d.positions[look.variant];
  const [ex, eyeY, eyeZ] = [Math.abs(info.eyeL[0]), info.eyeL[1], info.eyeL[2]];
  const y = (b: string) => info.heads[BONE[b]][1];
  const waist = y("pelvis") + 0.055;
  const female = info.name.includes("woman");

  const region = new Uint8Array(n);
  const offset = new Float32Array(n);
  // signed distances (metres): positive inside hair / face mask; interpolated, then cut per pixel
  const hairField = new Float32Array(n).fill(-1);
  const maskField = new Float32Array(n).fill(-1);
  const neckField = new Float32Array(n).fill(-1);
  const collar = y("neck_01") - 0.035;
  const hemVerts = new Set<number>();
  const bottomColor = new THREE.Color(look.bottom);
  for (let v = 0; v < n; v++) {
    const px = bind[v * 3], py = bind[v * 3 + 1], pz = bind[v * 3 + 2];
    const side = px > 0 ? "l" : "r";
    const hand = weightOf(v, (b) => HAND.test(b));
    const lower = weightOf(v, (b) => b.startsWith("lowerarm"));
    const upper = weightOf(v, (b) => b.startsWith("upperarm"));
    const head = weightOf(v, (b) => b === "head");
    const neck = weightOf(v, (b) => b === "neck_01");
    const foot = weightOf(v, (b) => b.startsWith("foot") || b.startsWith("ball"));
    let r: R = py < waist ? R.bottom : look.jacket !== undefined ? R.jacket : R.top;
    let off = r === R.jacket ? 0.017 : r === R.top ? 0.009 : 0.007;
    if (look.belt !== undefined && Math.abs(py - waist) < 0.025 && upper + lower + hand < 0.3) [r, off] = [R.belt, 0.015];
    if (look.shorts && py < y(`calf_${side}`) - 0.03) [r, off] = [R.skin, 0];
    if (foot > 0.5 || py < 0.085) [r, off] = [R.shoe, 0.013];
    if (hand + lower + upper > 0.5) {
      const s = info.heads[BONE[`upperarm_${side}`]], e = info.heads[BONE[`lowerarm_${side}`]];
      const alongUpper = Math.hypot(px - s[0], py - s[1], pz - s[2]) / Math.hypot(e[0] - s[0], e[1] - s[1], e[2] - s[2]);
      r = look.jacket !== undefined ? R.jacket : R.top;
      off = look.jacket !== undefined ? 0.014 : 0.007;
      if (look.sleeves === "short" && look.jacket === undefined && (lower > 0.4 || alongUpper > 0.6)) [r, off] = [R.skin, 0];
      if (hand > 0.5) [r, off] = look.gloves !== undefined ? [R.glove, 0.003] : [R.skin, 0];
    }
    if (py > collar - 0.07 && py < collar + 0.06 && Math.abs(px) < 0.11 && hand + lower + upper < 0.3) neckField[v] = py - collar - (pz < 0 ? 0.02 : 0) - Math.min(0.02, px * px * 4);
    if (head + neck > 0.5 && py < y("neck_01") + 0.015) {
      // the collar itself is cut per pixel from neckField
    } else if (head + neck > 0.5 || (py > y("neck_01") && Math.abs(px) < 0.09)) {
      [r, off] = [R.skin, 0];
      const depth = eyeZ - pz;
      const long = look.hairStyle === "long";
      // hairline height above the eyes, falling toward the nape
      const line = depth < 0.04 ? 0.05 : depth < 0.08 ? 0.05 - (depth - 0.04) * 0.7 : long ? -0.12 : 0.022 - (depth - 0.08) * 0.95;
      const ear = Math.abs(px) > 0.067 && py - eyeY < 0.035 && py - eyeY > -0.06 && depth < 0.13;
      if (look.hairStyle !== "bald" && !ear) {
        hairField[v] = py - eyeY - line;
        const full = look.hairStyle === "buzz" ? 0.004 : long ? 0.028 : look.hairStyle === "bun" ? 0.014 : 0.017;
        off = Math.max(0, Math.min(1, hairField[v] / 0.025 + 0.35)) * full;
      }
      if (look.hat && py - eyeY > (look.hat.kind === "beanie" ? 0.04 : 0.055) - Math.max(0, depth - 0.07) * 0.4) [r, off] = [R.hat, look.hat.kind === "police" ? 0.03 : 0.02];
      if (look.mask !== undefined) {
        maskField[v] = Math.min(eyeY - 0.028 - py, 0.09 - depth, py - y("neck_01") + 0.02);
        if (maskField[v] > -0.012) off = Math.max(off, 0.006);
      }
      if (r === R.skin && depth < 0.025 && Math.abs(px) < 0.026 && eyeY - py > 0.062 && eyeY - py < 0.08) r = R.lip;
      if (r === R.skin && depth < 0.02 && Math.abs(Math.abs(px) - ex) < 0.012 && py - eyeY > 0.019 && py - eyeY < 0.026) r = R.hair;
    }
    // the hem is cut per pixel too (shares the hair channel: the two never overlap)
    if (look.belt === undefined && hand + lower + upper < 0.3 && Math.abs(py - waist) < 0.07) {
      hairField[v] = waist - py;
      hemVerts.add(v);
    }
    region[v] = r;
    offset[v] = off;
  }

  const pos = bind.slice();
  bootShell(pos, bind, look.variant, 0);
  smooth(pos, (v) => (bind[v * 3 + 1] < 0.1 ? 1 : 0), 4);
  smooth(pos, (v) => (region[v] === R.bottom && bind[v * 3 + 1] > waist - 0.2 && Math.abs(bind[v * 3]) < 0.12 ? 0.9 : region[v] === R.top || region[v] === R.jacket ? (female ? 0.55 : 0.6) : 0), 7);
  // fabric bridges the chest: melt anatomical detail under tops
  smooth(pos, (v) => {
    if (region[v] !== R.top && region[v] !== R.jacket) return 0;
    const py = bind[v * 3 + 1], x = Math.abs(bind[v * 3]);
    return bind[v * 3 + 2] > 0.04 && x > 0.03 && x < 0.17 && py > y("spine_02") + 0.02 && py < collar - 0.08 ? 0.9 : 0;
  }, female ? 14 : 6, true);
  const normal = normalsOf(pos);
  for (let v = 0; v < n; v++) for (let a = 0; a < 3; a++) pos[v * 3 + a] += normal[v * 3 + a] * offset[v];
  const push = (v: number, a: string, b: string, minA: number, minB: number) => {
    const A = info.heads[BONE[a]], B = info.heads[BONE[b]];
    const ab = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
    const t = ((pos[v * 3] - A[0]) * ab[0] + (pos[v * 3 + 1] - A[1]) * ab[1] + (pos[v * 3 + 2] - A[2]) * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2);
    if (t < 0.02 || t > 1.05) return;
    const d = [0, 1, 2].map((k) => pos[v * 3 + k] - A[k] - ab[k] * t);
    const r = Math.hypot(d[0], d[1], d[2]);
    const want = minA + (minB - minA) * t;
    if (r > 1e-4 && r < want) for (let k = 0; k < 3; k++) pos[v * 3 + k] += d[k] * (want / r - 1);
  };
  for (let v = 0; v < n; v++) {
    const side = bind[v * 3] > 0 ? "l" : "r";
    const k = female ? 0.9 : 1;
    if (region[v] === R.bottom) {
      const thigh = weightOf(v, (b) => b.startsWith("thigh")), calf = weightOf(v, (b) => b.startsWith("calf"));
      if (thigh + calf > 0.6 && calf > thigh) push(v, `calf_${side}`, `foot_${side}`, 0.073 * k, 0.062 * k);
      else if (thigh + calf > 0.6) push(v, `thigh_${side}`, `calf_${side}`, 0.084 * k, 0.073 * k);
    } else if (region[v] === R.top || region[v] === R.jacket) {
      const extra = region[v] === R.jacket ? 0.008 : 0;
      if (weightOf(v, (b) => b.startsWith("lowerarm")) > 0.45) push(v, `lowerarm_${side}`, `hand_${side}`, 0.048 * k + extra, 0.033 * k + extra);
      else if (weightOf(v, (b) => b.startsWith("upperarm")) > 0.75) push(v, `upperarm_${side}`, `lowerarm_${side}`, 0.058 * k + extra, 0.047 * k + extra);
    }
  }
  smooth(pos, (v) => (region[v] === R.bottom || region[v] === R.top || region[v] === R.jacket ? 0.6 : 0), 3);
  const smoothNormal = normalsOf(pos);

  const colorOf = (r: number, v: number) => {
    let hex = [look.skin, look.top, look.bottom, look.shoes, look.hair, look.hat?.color ?? 0, look.mask ?? 0, look.gloves ?? 0, look.jacket ?? 0, 0, look.belt ?? 0][r];
    if (r === R.lip) hex = new THREE.Color(look.skin).lerp(new THREE.Color(0x8a2e2e), female ? 0.55 : 0.28).getHex();
    // contrast sleeves follow the shoulder loop, so the seam stays clean
    if (r === R.top && look.stripes !== undefined && weightOf(v, (b) => ARM.test(b)) > 0.5) hex = look.stripes;
    return new THREE.Color(hex);
  };

  // attachments are rigidly weighted to one bone
  const extras: { geo: THREE.BufferGeometry; color: number; bone: number }[] = [];
  const add = (geo: THREE.BufferGeometry, color: number, bone: string, x: number, py: number, z: number) =>
    extras.push({ geo: geo.translate(x, py, z), color, bone: BONE[bone] });
  for (const e of [info.eyeL, info.eyeR]) {
    add(new THREE.SphereGeometry(0.0122, 10, 8), 0xd9d6d0, "head", e[0], e[1], e[2]);
    add(new THREE.SphereGeometry(0.0062, 8, 6), 0x2a1c14, "head", e[0], e[1], e[2] + 0.0092);
  }
  if (look.hairStyle === "bun" && !look.hat) add(new THREE.SphereGeometry(0.05, 14, 10), look.hair, "head", 0, eyeY + 0.035, eyeZ - 0.19);
  if (look.hat && look.hat.kind !== "beanie") {
    add(new THREE.CylinderGeometry(0.085, 0.085, 0.01, 16, 1, false, -Math.PI / 2, Math.PI).scale(0.95, 1, 0.9), look.hat.kind === "police" ? 0x0b0d12 : look.hat.color, "head", 0, eyeY + 0.062, eyeZ - 0.005);
    if (look.hat.kind === "police") add(new THREE.BoxGeometry(0.035, 0.035, 0.012), 0xd9b84a, "head", 0, eyeY + 0.105, eyeZ + 0.012);
  }
  const chest = info.heads[BONE.spine_03];
  const badgeY = y("neck_01") - 0.19;
  if (look.badge) add(new THREE.CylinderGeometry(0.022, 0.022, 0.008, 6).rotateX(Math.PI / 2), 0xd9b84a, "spine_03", 0.075, badgeY, frontAt(pos, 0.075, badgeY) + 0.002);
  if (look.bag !== undefined) add(new THREE.BoxGeometry(0.26, 0.32, 0.13, 2, 2, 2), look.bag, "spine_03", 0, chest[1] - 0.01, -frontAt(pos, 0, chest[1], -1) - 0.07);

  const out = d.lods.map((index, lod) => {
    const H: number[] = [], M: number[] = [], K: number[] = [];
    const skinColor = new THREE.Color(look.skin);
    const hairColor = new THREE.Color(look.hair), maskColor = new THREE.Color(look.mask ?? 0);
    const P: number[] = [], N: number[] = [], C: number[] = [], SI: number[] = [], SW: number[] = [], I: number[] = [];
    const map = new Map<number, number>();
    for (let t = 0; t < index.length; t += 3) {
      const tri = [index[t], index[t + 1], index[t + 2]];
      // one flat region per face gives crisp garment edges; the full mesh is made of quads
      // (two consecutive triangles), so deciding per quad keeps hems straight
      const face = lod === 0 ? (t / 3) % 2 === 0 ? [...tri, index[t + 5]] : [index[t - 3], index[t - 2], ...tri.slice(1), index[t]] : tri;
      const counts = new Map<number, number>();
      for (const v of new Set(face)) counts.set(region[v], (counts.get(region[v]) ?? 0) + 1);
      const r = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
      for (const v of tri) {
        const k = v * 16 + r;
        let j = map.get(k);
        if (j === undefined) {
          j = P.length / 3;
          map.set(k, j);
          const c = colorOf(r, v);
          P.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
          N.push(smoothNormal[v * 3], smoothNormal[v * 3 + 1], smoothNormal[v * 3 + 2]);
          C.push(c.r, c.g, c.b);
          const hem = hemVerts.has(v);
          const hc = hem ? bottomColor : hairColor;
          H.push(hc.r, hc.g, hc.b, look.hat && !hem ? -1 : hairField[v]);
          M.push(maskColor.r, maskColor.g, maskColor.b, maskField[v]);
          K.push(skinColor.r, skinColor.g, skinColor.b, neckField[v]);
          for (let q = 0; q < 4; q++) { SI.push(d.skinIndex[v * 4 + q]); SW.push(d.skinWeight[v * 4 + q]); }
        }
        I.push(j);
      }
    }
    for (const e of lod === 2 ? [] : extras) {
      const base = P.length / 3;
      const p = e.geo.getAttribute("position"), nn = e.geo.getAttribute("normal"), c = new THREE.Color(e.color);
      for (let i = 0; i < p.count; i++) {
        P.push(p.getX(i), p.getY(i), p.getZ(i));
        N.push(nn.getX(i), nn.getY(i), nn.getZ(i));
        C.push(c.r, c.g, c.b);
        H.push(0, 0, 0, -1);
        M.push(0, 0, 0, -1);
        K.push(0, 0, 0, -1);
        SI.push(e.bone, 0, 0, 0);
        SW.push(1, 0, 0, 0);
      }
      const ei = e.geo.index!;
      for (let i = 0; i < ei.count; i++) I.push(base + ei.getX(i));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(C, 3));
    g.setAttribute("hairC", new THREE.Float32BufferAttribute(H, 4));
    g.setAttribute("maskC", new THREE.Float32BufferAttribute(M, 4));
    g.setAttribute("neckC", new THREE.Float32BufferAttribute(K, 4));
    g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(SI, 4));
    g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(SW, 4));
    g.setIndex(I);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.3);
    return g;
  });
  extras.forEach((e) => e.geo.dispose());
  geoCache.set(key, out);
  return out;
}

/** Furthest surface depth near (x, y); dir -1 searches the back. */
function frontAt(pos: Float32Array, x: number, y: number, dir = 1) {
  let best = 0;
  for (let i = 0; i < pos.length; i += 3) if (Math.abs(pos[i] - x) < 0.03 && Math.abs(pos[i + 1] - y) < 0.03) best = Math.max(best, pos[i + 2] * dir);
  return best;
}

// ---------------------------------------------------------------- wardrobes
const SKINS = [0xf1c7a5, 0xe0ac84, 0xc68a62, 0x9c6644, 0x6e452e, 0xd9a577];
const HAIRS = [0x17120e, 0x3b2416, 0x6b4423, 0xb08750, 0x8d8a86, 0x7a2f1b];
const TOPS = [0xb23a48, 0x2f6690, 0xe0a526, 0x3f7d4e, 0xe8e4da, 0x6c4a8b, 0x2d3142, 0xd66b2c, 0x4a8f97, 0xc9748a];
const BOTTOMS = [0x1f2a3d, 0x3c4048, 0x6e5a44, 0x151619, 0x2f4a6d, 0x8a8172];

/** Deterministic, deliberately varied civilian wardrobe. */
export function civilianLook(i: number): Look {
  const variant = 1 + (i % 5);
  const female = variant >= 4;
  const hash = (k: number) => Math.abs(Math.floor(Math.sin(i * 91.7 + k * 47.3) * 43758.5453));
  const pick = <T,>(a: T[], k: number) => a[hash(k) % a.length];
  const skin = variant === 2 || variant === 5 ? pick([SKINS[3], SKINS[4], SKINS[2]], 1) : pick(SKINS, 1);
  return {
    variant,
    skin,
    hair: pick(HAIRS, 2),
    hairStyle: female ? pick(["long", "bun", "long", "short"] as const, 3) : pick(["short", "short", "short", "buzz", "short", "bald"] as const, 3),
    top: pick(TOPS, 4),
    bottom: pick(BOTTOMS, 5),
    shoes: pick([0x1a1a1c, 0xdedbd2, 0x5a3825, 0x8f2f25], 6),
    sleeves: hash(7) % 2 ? "long" : "short",
    shorts: hash(8) % 6 === 0,
    jacket: hash(9) % 3 === 0 ? pick([0x2b2f38, 0x5b4636, 0x28506b, 0x6b6f75, 0x74362f], 10) : undefined,
    stripes: hash(11) % 5 === 0 ? 0xe8e4da : undefined,
    bag: hash(12) % 4 === 0 ? pick([0x23252b, 0x7b3f2a, 0x2f5d4f], 13) : undefined,
    hat: hash(14) % 6 === 0 ? { color: pick(TOPS, 15), kind: "cap" } : undefined,
    scale: 0.95 + (hash(16) % 10) / 100,
  };
}

export const POLICE_LOOKS: Look[] = [
  { variant: 1, skin: SKINS[1], hair: HAIRS[1], hairStyle: "short", top: 0x1a2a52, bottom: 0x121a33, shoes: 0x0b0b0d, sleeves: "short", belt: 0x0a0a0c, hat: { color: 0x17254a, kind: "police" }, badge: true },
  { variant: 4, skin: SKINS[3], hair: HAIRS[0], hairStyle: "bun", top: 0x1a2a52, bottom: 0x121a33, shoes: 0x0b0b0d, sleeves: "long", belt: 0x0a0a0c, hat: { color: 0x17254a, kind: "police" }, badge: true, gloves: 0x0c0c0e },
  { variant: 2, skin: SKINS[4], hair: HAIRS[0], hairStyle: "buzz", top: 0x1a2a52, bottom: 0x121a33, shoes: 0x0b0b0d, sleeves: "long", belt: 0x0a0a0c, hat: { color: 0x17254a, kind: "police" }, badge: true },
];

export const CRIMINAL_LOOKS: Look[] = [
  { variant: 3, skin: SKINS[1], hair: HAIRS[0], hairStyle: "short", top: 0x25262b, bottom: 0x1b1c20, shoes: 0x202022, sleeves: "long", jacket: 0x33343a, hat: { color: 0x141416, kind: "beanie" }, mask: 0x8c1f28 },
  { variant: 1, skin: SKINS[0], hair: HAIRS[2], hairStyle: "buzz", top: 0x6b1f24, bottom: 0x22252c, shoes: 0x151515, sleeves: "long", gloves: 0x111113, mask: 0x161719, hat: { color: 0x4c5138, kind: "beanie" } },
  { variant: 2, skin: SKINS[3], hair: HAIRS[0], hairStyle: "bald", top: 0x3e4a2c, bottom: 0x26261f, shoes: 0x2a1d14, sleeves: "short", gloves: 0x1a1a1a, belt: 0x141210, mask: 0x2c2d31, scale: 1.05 },
  { variant: 5, skin: SKINS[2], hair: HAIRS[5], hairStyle: "bun", top: 0x2a2235, bottom: 0x15161a, shoes: 0x111111, sleeves: "long", jacket: 0x4a1f3a, mask: 0x1c1c20, gloves: 0x141416 },
];
