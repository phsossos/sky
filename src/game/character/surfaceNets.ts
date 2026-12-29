/** Naive surface-nets polygonizer: turns a signed distance function into one continuous mesh. */
export type SDF = (x: number, y: number, z: number) => number;
export interface Mesh {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}

export function smin(a: number, b: number, k: number) {
  const h = Math.max(0, Math.min(1, 0.5 + (0.5 * (b - a)) / k));
  return b + (a - b) * h - k * h * (1 - h);
}

/** Tapered capsule; `flat` > 1 squashes the cross-section along y. */
export interface Capsule {
  a: [number, number, number];
  b: [number, number, number];
  ra: number;
  rb: number;
  flat?: number;
}

export function capsuleDist(c: Capsule, x: number, y: number, z: number) {
  const abx = c.b[0] - c.a[0], aby = c.b[1] - c.a[1], abz = c.b[2] - c.a[2];
  const apx = x - c.a[0], apy = y - c.a[1], apz = z - c.a[2];
  let t = (apx * abx + apy * aby + apz * abz) / (abx * abx + aby * aby + abz * abz || 1);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = apx - abx * t;
  const dy = (apy - aby * t) * (c.flat ?? 1);
  const dz = apz - abz * t;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - (c.ra + (c.rb - c.ra) * t);
}

export function surfaceNets(
  sdf: SDF,
  min: [number, number, number],
  max: [number, number, number],
  cell: number,
): Mesh {
  const nx = Math.ceil((max[0] - min[0]) / cell) + 1;
  const ny = Math.ceil((max[1] - min[1]) / cell) + 1;
  const nz = Math.ceil((max[2] - min[2]) / cell) + 1;
  const grid = new Float32Array(nx * ny * nz);
  let o = 0;
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++)
        grid[o++] = sdf(min[0] + i * cell, min[1] + j * cell, min[2] + k * cell) || 1e-7;

  const at = (i: number, j: number, k: number) => grid[i + nx * (j + ny * k)];
  const vertIndex = new Int32Array(nx * ny * nz).fill(-1);
  const pos: number[] = [];
  const corner = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          corner[c] = at(i + (c & 1), j + ((c >> 1) & 1), k + ((c >> 2) & 1));
          if (corner[c] < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0, sy = 0, sz = 0, n = 0;
        for (let c = 0; c < 8; c++)
          for (let bit = 1; bit < 8; bit <<= 1) {
            if (c & bit) continue;
            const d = c | bit;
            if (corner[c] < 0 === corner[d] < 0) continue;
            const t = corner[c] / (corner[c] - corner[d]);
            sx += (c & 1) + (bit === 1 ? t : 0);
            sy += ((c >> 1) & 1) + (bit === 2 ? t : 0);
            sz += ((c >> 2) & 1) + (bit === 4 ? t : 0);
            n++;
          }
        vertIndex[i + nx * (j + ny * k)] = pos.length / 3;
        pos.push(min[0] + (i + sx / n) * cell, min[1] + (j + sy / n) * cell, min[2] + (k + sz / n) * cell);
      }

  const idx: number[] = [];
  const vi = (i: number, j: number, k: number) => vertIndex[i + nx * (j + ny * k)];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) idx.push(a, c, b, a, d, c);
    else idx.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const s = at(i, j, k) < 0;
        if (s !== at(i + 1, j, k) < 0) quad(vi(i, j - 1, k - 1), vi(i, j, k - 1), vi(i, j, k), vi(i, j - 1, k), !s);
        if (s !== at(i, j + 1, k) < 0) quad(vi(i - 1, j, k - 1), vi(i - 1, j, k), vi(i, j, k), vi(i, j, k - 1), !s);
        if (s !== at(i, j, k + 1) < 0) quad(vi(i - 1, j - 1, k), vi(i, j - 1, k), vi(i, j, k), vi(i - 1, j, k), !s);
      }

  const positions = new Float32Array(pos);
  const normals = new Float32Array(pos.length);
  const e = cell * 0.5;
  for (let v = 0; v < pos.length; v += 3) {
    const x = pos[v], y = pos[v + 1], z = pos[v + 2];
    const gx = sdf(x + e, y, z) - sdf(x - e, y, z);
    const gy = sdf(x, y + e, z) - sdf(x, y - e, z);
    const gz = sdf(x, y, z + e) - sdf(x, y, z - e);
    const l = Math.hypot(gx, gy, gz) || 1;
    normals[v] = gx / l;
    normals[v + 1] = gy / l;
    normals[v + 2] = gz / l;
  }
  return { positions, normals, indices: new Uint32Array(idx) };
}

/** Laplacian smoothing of per-vertex bone weights over mesh adjacency. */
export function smoothWeights(indices: Uint32Array, weights: Float32Array, bones: number, iterations: number) {
  const n = weights.length / bones;
  const adj: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]];
    adj[a].add(b).add(c);
    adj[b].add(a).add(c);
    adj[c].add(a).add(b);
  }
  let cur = weights;
  for (let it = 0; it < iterations; it++) {
    const next = new Float32Array(cur.length);
    for (let v = 0; v < n; v++) {
      const count = adj[v].size || 1;
      for (let b = 0; b < bones; b++) {
        let sum = 0;
        for (const u of adj[v]) sum += cur[u * bones + b];
        next[v * bones + b] = cur[v * bones + b] * 0.5 + (sum / count) * 0.5;
      }
    }
    cur = next;
  }
  return cur;
}

/** Keep the four strongest influences per vertex, normalised. */
export function packWeights(weights: Float32Array, bones: number) {
  const n = weights.length / bones;
  const skinIndex = new Uint16Array(n * 4);
  const skinWeight = new Float32Array(n * 4);
  for (let v = 0; v < n; v++) {
    const list: [number, number][] = [];
    for (let b = 0; b < bones; b++) if (weights[v * bones + b] > 1e-4) list.push([b, weights[v * bones + b]]);
    list.sort((a, b) => b[1] - a[1]);
    list.length = Math.min(4, list.length);
    const total = list.reduce((s, l) => s + l[1], 0) || 1;
    list.forEach(([b, w], i) => {
      skinIndex[v * 4 + i] = b;
      skinWeight[v * 4 + i] = w / total;
    });
    if (!list.length) skinWeight[v * 4] = 1;
  }
  return { skinIndex, skinWeight };
}
