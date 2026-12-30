/** Deterministic city layout: the same boxes drive rendering, collision and tests. */
export const BLOCKS = 22;
export const PITCH = 90;
export const STREET = 20;
export const HALF = (BLOCKS * PITCH) / 2; // 990
export const CHUNK_BLOCKS = 2;
/** open ground in the central park reserved for major events (kept clear of the pond and trees) */
export const PARK_ARENAS = { invasion: { x: 0, z: -575 }, architect: { x: 0, z: -335 }, siege: { x: -60, z: -620 } };

export type Style = 0 | 1 | 2 | 3 | 4 | 5; // brick, glass, limestone, deco, dark, plain (props/bridge)

export interface Box {
  minX: number; minY: number; minZ: number;
  maxX: number; maxY: number; maxZ: number;
  style: Style;
  seed: number;
  chunk: number; // -1 = always visible
}

export interface City {
  boxes: Box[];
  grid: Map<string, Box[]>;
  waterTowers: [number, number, number, number][]; // x,y,z,chunk
  acUnits: [number, number, number, number][];
  fireEscapes: { x: number; y: number; z: number; rot: number; floors: number; chunk: number }[];
  trees: [number, number, number, number][];
  lamps: [number, number, number][];
  glimmers: [number, number, number][];
  landmarks: { id: string; x: number; z: number; height: number }[];
  parkBlocks: Set<string>;
}

export function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CELL = 90;
export const blockCenter = (i: number) => -HALF + i * PITCH + PITCH / 2;
export const chunkOf = (i: number, j: number) => Math.floor(i / CHUNK_BLOCKS) + Math.floor(j / CHUNK_BLOCKS) * Math.ceil(BLOCKS / CHUNK_BLOCKS);

let cached: City | null = null;

export function getCity(): City {
  if (cached) return cached;
  const r = rng(20260);
  const city: City = {
    boxes: [], grid: new Map(), waterTowers: [], acUnits: [], fireEscapes: [],
    trees: [], lamps: [], glimmers: [], landmarks: [], parkBlocks: new Set(),
  };
  const box = (x: number, y: number, z: number, w: number, h: number, d: number, style: Style, chunk: number, seed = r()) => {
    const b: Box = { minX: x - w / 2, maxX: x + w / 2, minY: y, maxY: y + h, minZ: z - d / 2, maxZ: z + d / 2, style, seed, chunk };
    city.boxes.push(b);
    return b;
  };

  // central park: a 4 x 5 block green with a pond
  for (let i = 9; i <= 12; i++) for (let j = 3; j <= 7; j++) city.parkBlocks.add(`${i},${j}`);

  const special = new Map<string, string>([
    ["11,11", "meridian"], ["7,13", "needle"], ["14,10", "arches"], ["10,16", "clock"], ["15,4", "observatory"],
  ]);

  for (let i = 0; i < BLOCKS; i++) {
    for (let j = 0; j < BLOCKS; j++) {
      const cx = blockCenter(i), cz = blockCenter(j), ch = chunkOf(i, j);
      const key = `${i},${j}`;
      if (city.parkBlocks.has(key)) {
        for (let t = 0; t < 34; t++) city.trees.push([cx + (r() - 0.5) * 72, 0, cz + (r() - 0.5) * 72, ch]);
        continue;
      }
      city.lamps.push([cx - 33.5, cz - 33.5, ch], [cx + 33.5, cz + 33.5, ch]);
      for (let t = -2; t <= 2; t++) if (r() < 0.45) city.trees.push([cx + t * 13, 0, cz + 33, ch]);
      const lm = special.get(key);
      if (lm) {
        landmark(lm, cx, cz, ch);
        continue;
      }
      const dm = Math.hypot(cx - 40, cz - 60); // midtown
      const ds = Math.hypot(cx - 250, cz - 720); // financial south
      const district = dm < 300 || ds < 230 ? "tall" : Math.abs(cx) > 620 || cz < -560 ? "low" : "mid";
      const split = r() < 0.25 ? 1 : r() < 0.6 ? 2 : 4;
      const lot = 62;
      const cells: [number, number, number, number][] =
        split === 1 ? [[0, 0, lot, lot]] :
        split === 2 ? (r() < 0.5 ? [[-16, 0, 29, lot], [16, 0, 29, lot]] : [[0, -16, lot, 29], [0, 16, lot, 29]]) :
        [[-16, -16, 29, 29], [16, -16, 29, 29], [-16, 16, 29, 29], [16, 16, 29, 29]];
      for (const [ox, oz, w0, d0] of cells) {
        const w = w0 - r() * 4, d = d0 - r() * 4;
        const x = cx + ox, z = cz + oz;
        let h: number, style: Style;
        if (district === "tall") {
          h = 55 + Math.pow(r(), 1.6) * 150;
          style = ([1, 2, 3, 4, 2, 1] as Style[])[Math.floor(r() * 6)];
        } else if (district === "mid") {
          h = 26 + Math.pow(r(), 2) * 85;
          style = ([0, 2, 3, 0, 1, 2] as Style[])[Math.floor(r() * 6)];
        } else {
          h = 13 + r() * 22;
          style = r() < 0.78 ? 0 : 3;
        }
        h = Math.round(h / 3.4) * 3.4 + 1;
        const seed = r();
        let top = h, tw = w, td = d;
        if (h > 80 && r() < 0.7) {
          // setback tiers, like classic zoning-law towers
          const h1 = Math.round((h * 0.55) / 3.4) * 3.4;
          box(x, 0, z, w, h1, d, style, ch, seed);
          tw = w * 0.74; td = d * 0.74;
          const h2 = Math.round((h * 0.3) / 3.4) * 3.4;
          box(x, h1, z, tw, h2, td, style, ch, seed);
          tw *= 0.66; td *= 0.66;
          box(x, h1 + h2, z, tw, h - h1 - h2, td, style, ch, seed);
        } else {
          box(x, 0, z, w, h, d, style, ch, seed);
        }
        // rooftop structures
        if (r() < 0.55 && tw > 12) box(x + (r() - 0.5) * tw * 0.4, top, z + (r() - 0.5) * td * 0.4, 5 + r() * 4, 3 + r() * 2, 5 + r() * 4, 5, ch);
        if (h < 70 && r() < 0.45) city.waterTowers.push([x + tw * 0.27, top, z - td * 0.27, ch]);
        for (let a = 0; a < 3; a++) if (r() < 0.6) city.acUnits.push([x + (r() - 0.5) * (tw - 4), top, z + (r() - 0.5) * (td - 4), ch]);
        if (style === 0 && r() < 0.6) {
          const face = Math.floor(r() * 4);
          city.fireEscapes.push({
            x: x + (face === 0 ? w / 2 : face === 1 ? -w / 2 : 0),
            y: 0,
            z: z + (face === 2 ? d / 2 : face === 3 ? -d / 2 : 0),
            rot: [Math.PI / 2, -Math.PI / 2, 0, Math.PI][face],
            floors: Math.min(8, Math.floor(h / 3.4) - 1),
            chunk: ch,
          });
        }
      }
    }
  }

  function landmark(id: string, x: number, z: number, ch: number) {
    let height = 0;
    if (id === "meridian") {
      const tiers: [number, number][] = [[60, 34], [46, 120], [34, 90], [24, 48], [13, 24], [5, 16], [1.6, 40]];
      let y = 0;
      for (const [w, h] of tiers) {
        box(x, y, z, w, h, w, w < 6 ? 5 : 3, -1, 0.3);
        y += h;
      }
      height = y;
      city.glimmers.push([x + 9, 34 + 120 + 90 + 1.5, z + 9]);
    } else if (id === "needle") {
      box(x, 0, z, 34, 24, 34, 4, -1);
      box(x, 24, z, 17, 250, 17, 1, -1, 0.7);
      box(x, 274, z, 24, 5, 24, 5, -1);
      box(x, 279, z, 2, 36, 2, 5, -1);
      height = 315;
      city.glimmers.push([x + 8, 281, z + 8]);
    } else if (id === "arches") {
      box(x - 20, 0, z, 18, 150, 26, 1, -1, 0.2);
      box(x + 20, 0, z, 18, 150, 26, 1, -1, 0.2);
      box(x, 138, z, 22, 9, 18, 4, -1); // skybridge: its underside can be crawled
      box(x, 72, z, 22, 6, 10, 4, -1);
      height = 150;
      city.glimmers.push([x, 79.5, z]);
    } else if (id === "clock") {
      box(x, 0, z, 46, 26, 46, 2, -1);
      box(x, 26, z, 16, 62, 16, 2, -1, 0.9);
      box(x, 88, z, 20, 14, 20, 3, -1, 0.9);
      box(x, 102, z, 8, 12, 8, 5, -1);
      height = 114;
      city.glimmers.push([x + 9, 103.5, z + 9]);
    } else {
      box(x, 0, z, 56, 18, 56, 2, -1);
      box(x, 18, z, 30, 9, 30, 3, -1);
      height = 42; // dome is rendered on top
      box(x, 27, z, 18, 9, 18, 5, -1);
      city.glimmers.push([x + 22, 19.5, z + 22]);
    }
    city.landmarks.push({ id, x, z, height });
    void ch;
  }

  // two suspension bridges crossing the east river
  for (const bz of [-270, 360]) {
    box(HALF + 150, 13, bz, 320, 3, 18, 5, -1, 0.5);
    for (const tx of [HALF + 70, HALF + 230]) {
      box(tx, -8, bz - 10, 5, 82, 4, 0, -1, 0.11);
      box(tx, -8, bz + 10, 5, 82, 4, 0, -1, 0.11);
      box(tx, 66, bz, 5, 4, 16, 0, -1, 0.11);
      box(tx, 44, bz, 5, 3, 16, 0, -1, 0.11);
    }
    city.glimmers.push([HALF + 150, 11, bz]);
    city.glimmers.push([HALF + 70, 71.5, bz]);
  }
  // hidden finds: park, pier, and assorted rooftops
  city.glimmers.push([blockCenter(10) + 8, 1.2, blockCenter(5)], [-HALF - 46, 3.2, 180]);
  box(-HALF - 40, -6, 180, 70, 7.5, 16, 5, -1); // west pier
  const roofs = city.boxes.filter((b) => b.chunk >= 0 && b.style !== 5 && b.maxY > 30);
  for (let k = 0; k < 10; k++) {
    const b = roofs[Math.floor(r() * roofs.length)];
    city.glimmers.push([b.minX + 2.5, b.maxY + 1.4, b.minZ + 2.5]);
  }

  // filtered after generation so the seeded layout stays identical
  city.trees = city.trees.filter(([x, , z]) => Object.values(PARK_ARENAS).every((a) => Math.hypot(x - a.x, z - a.z) > 34));

  for (const b of city.boxes) {
    for (let gx = Math.floor(b.minX / CELL); gx <= Math.floor(b.maxX / CELL); gx++)
      for (let gz = Math.floor(b.minZ / CELL); gz <= Math.floor(b.maxZ / CELL); gz++) {
        const k = `${gx},${gz}`;
        let list = city.grid.get(k);
        if (!list) city.grid.set(k, (list = []));
        list.push(b);
      }
  }
  cached = city;
  return city;
}

export function boxesNear(city: City, x: number, z: number, radius: number, out: Box[] = []) {
  out.length = 0;
  for (let gx = Math.floor((x - radius) / CELL); gx <= Math.floor((x + radius) / CELL); gx++)
    for (let gz = Math.floor((z - radius) / CELL); gz <= Math.floor((z + radius) / CELL); gz++) {
      const list = city.grid.get(`${gx},${gz}`);
      if (list) for (const b of list) if (!out.includes(b)) out.push(b);
    }
  return out;
}

export interface Hit {
  dist: number;
  point: [number, number, number];
  normal: [number, number, number];
  box: Box;
}

/** Slab-test raycast against the collision boxes. */
export function raycast(city: City, o: [number, number, number], d: [number, number, number], max: number): Hit | null {
  const boxes = boxesNear(city, o[0] + (d[0] * max) / 2, o[2] + (d[2] * max) / 2, max / 2 + 40);
  let best: Hit | null = null;
  for (const b of boxes) {
    const lo = [b.minX, b.minY, b.minZ], hi = [b.maxX, b.maxY, b.maxZ];
    let t0 = 0, t1 = best ? best.dist : max, axis = -1;
    for (let a = 0; a < 3; a++) {
      const inv = 1 / (d[a] || 1e-9);
      let near = (lo[a] - o[a]) * inv, far = (hi[a] - o[a]) * inv;
      if (near > far) [near, far] = [far, near];
      if (near > t0) { t0 = near; axis = a; }
      if (far < t1) t1 = far;
      if (t0 > t1) { axis = -2; break; }
    }
    if (axis < 0) continue;
    const normal: [number, number, number] = [0, 0, 0];
    normal[axis] = d[axis] > 0 ? -1 : 1;
    best = { dist: t0, point: [o[0] + d[0] * t0, o[1] + d[1] * t0, o[2] + d[2] * t0], normal, box: b };
  }
  return best;
}
