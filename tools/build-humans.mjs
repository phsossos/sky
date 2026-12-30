/**
 * Builds src/game/character/humanData.ts from the MakeHuman / MPFB2 asset set.
 * Source assets (base mesh, targets, game_engine rig and weights) are CC0 1.0:
 * https://github.com/makehumancommunity/mpfb2/blob/master/LICENSE.ASSETS.md
 * Usage: node tools/build-humans.mjs   (downloads into .cache/makehuman)
 */
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { MeshoptSimplifier } from "meshoptimizer";

const ROOT = "https://raw.githubusercontent.com/makehumancommunity/mpfb2/master/src/mpfb/data";
const CACHE = ".cache/makehuman";
await mkdir(CACHE, { recursive: true });
async function asset(path) {
  const file = `${CACHE}/${path.split("/").pop()}`;
  try {
    await access(file);
  } catch {
    const res = await fetch(`${ROOT}/${path}`);
    if (!res.ok) throw new Error(`${res.status} ${path}`);
    await writeFile(file, Buffer.from(await res.arrayBuffer()));
  }
  return readFile(file);
}
async function target(name) {
  const raw = await asset(`targets/macrodetails/${name}.target.gz`);
  return gunzipSync(raw).toString().split("\n").filter((l) => l && l[0] !== "#").map((l) => l.trim().split(/\s+/).map(Number));
}

const obj = (await asset("3dobjs/base.obj")).toString().split("\n");
const base = [];
const groups = {};
let group = "";
for (const line of obj) {
  const p = line.trim().split(/\s+/);
  if (p[0] === "v") base.push([+p[1], +p[2], +p[3]]);
  else if (p[0] === "g") group = p[1];
  else if (p[0] === "f") (groups[group] ??= []).push(p.slice(1).map((c) => parseInt(c) - 1));
}
const rig = JSON.parse(await asset("rigs/standard/rig.game_engine.json"));
const weights = JSON.parse(await asset("rigs/standard/weights.game_engine.json")).weights;

// body surface only: helper geometry is used for joints and then discarded
const bodyFaces = groups.body;
const used = [...new Set(bodyFaces.flat())].sort((a, b) => a - b);
const remap = new Map(used.map((v, i) => [v, i]));
const n = used.length;
const tris = [];
for (const f of bodyFaces) for (let k = 1; k + 1 < f.length; k++) tris.push(remap.get(f[0]), remap.get(f[k]), remap.get(f[k + 1]));

// parents first
const bones = [];
const add = (name) => {
  if (bones.includes(name)) return;
  if (rig[name].parent) add(rig[name].parent);
  bones.push(name);
};
Object.keys(rig).forEach(add);
const parents = bones.map((b) => (rig[b].parent ? bones.indexOf(rig[b].parent) : -1));

const skin = Array.from({ length: n }, () => []);
bones.forEach((b, bi) => {
  for (const [v, w] of weights[b] ?? []) if (remap.has(v)) skin[remap.get(v)].push([bi, w]);
});
const skinIndex = new Uint8Array(n * 4), skinWeight = new Uint8Array(n * 4);
skin.forEach((list, v) => {
  list.sort((a, b) => b[1] - a[1]);
  const top = list.slice(0, 4);
  if (!top.length) top.push([bones.indexOf("pelvis"), 1]);
  const sum = top.reduce((s, [, w]) => s + w, 0);
  let total = 0;
  top.forEach(([b, w], k) => {
    skinIndex[v * 4 + k] = b;
    skinWeight[v * 4 + k] = Math.round((w / sum) * 255);
    total += skinWeight[v * 4 + k];
  });
  skinWeight[v * 4] += 255 - total;
});

const U = "universal-", M = "male-young-", F = "female-young-";
const VARIANTS = [
  // name, standing height in metres, [target, weight][]
  ["hero", 1.82, [["caucasian-male-young", 1], [`${U}${M}maxmuscle-averageweight`, 0.72], [`proportions/${M}maxmuscle-averageweight-idealproportions`, 0.8]]],
  ["man", 1.76, [["caucasian-male-young", 1]]],
  ["bigman", 1.84, [["african-male-young", 1], [`${U}${M}averagemuscle-maxweight`, 0.55], [`${U}${M}maxmuscle-averageweight`, 0.3]]],
  ["slimman", 1.71, [["asian-male-young", 1], [`${U}${M}averagemuscle-minweight`, 0.6]]],
  ["woman", 1.68, [["caucasian-female-young", 1]]],
  ["curvywoman", 1.64, [["african-female-young", 1], [`${U}${F}averagemuscle-maxweight`, 0.4]]],
];

const jointVerts = (name) => [...new Set((groups[name] ?? []).flat())];
const variants = [];
const positionSets = [];
for (const [name, height, mix] of VARIANTS) {
  const v = base.map((p) => [...p]);
  for (const [t, w] of mix) for (const [i, dx, dy, dz] of await target(t)) if (v[i]) { v[i][0] += dx * w; v[i][1] += dy * w; v[i][2] += dz * w; }
  const mean = (list) => [0, 1, 2].map((a) => list.reduce((s, i) => s + v[i][a], 0) / list.length);
  let lo = 1e9, hi = -1e9;
  for (const i of used) { lo = Math.min(lo, v[i][1]); hi = Math.max(hi, v[i][1]); }
  const k = height / (hi - lo);
  const conv = (p) => [p[0] * k, (p[1] - lo) * k, p[2] * k];
  const point = (end) => {
    if (end.strategy === "CUBE") return conv(mean(jointVerts(end.cube_name)));
    if (end.strategy === "VERTEX") return conv(v[end.vertex_index]);
    if (end.strategy === "MEAN") return conv(mean(end.vertex_indices));
    throw new Error("unknown strategy " + end.strategy);
  };
  const round = (p) => p.map((x) => Math.round(x * 1e4) / 1e4);
  variants.push({
    name, height,
    heads: bones.map((b) => round(point(rig[b].head))),
    tails: bones.map((b) => round(point(rig[b].tail))),
    eyeL: round(conv(mean(jointVerts("joint-l-eye")))),
    eyeR: round(conv(mean(jointVerts("joint-r-eye")))),
  });
  const pos = new Int16Array(n * 3);
  used.forEach((src, i) => conv(v[src]).forEach((x, a) => (pos[i * 3 + a] = Math.round(x * 1e4))));
  positionSets.push(pos);
}

await MeshoptSimplifier.ready;
const heroPos = Float32Array.from(positionSets[0], (x) => x / 1e4);
const index32 = Uint32Array.from(tris);
const lod = (target, err) => Uint16Array.from(MeshoptSimplifier.simplify(index32, heroPos, 3, target * 3, err)[0]);
const lods = [Uint16Array.from(tris), lod(6000, 0.02), lod(1800, 0.08)];

const chunks = [skinIndex, skinWeight, ...lods, ...positionSets];
const bin = Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)));
const meta = { vertices: n, bones, parents, lods: lods.map((l) => l.length), variants };
await writeFile(
  "src/game/character/humanData.ts",
  `// GENERATED by tools/build-humans.mjs from MakeHuman CC0 assets. Do not edit.\nexport const HUMAN_META = ${JSON.stringify(meta)} as const;\nexport const HUMAN_BIN = "${bin.toString("base64")}";\n`,
);
console.log({ vertices: n, bones: bones.length, triangles: lods.map((l) => l.length / 3), bytes: bin.length });
console.log(bones.join(" "));
for (const b of ["pelvis", "spine_01", "neck_01", "head", "upperarm_l", "lowerarm_l", "hand_l", "thigh_l", "calf_l", "foot_l", "index_01_l", "pinky_01_l", "thumb_01_l"]) console.log(b, variants[0].heads[bones.indexOf(b)]);
console.log("eyes", variants[0].eyeL, variants[0].eyeR);
