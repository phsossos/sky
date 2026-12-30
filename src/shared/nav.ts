/** Sidewalk waypoint graph derived from the street grid; shared by client crowds and the server. */
import { BLOCKS, boxesNear, HALF, PITCH, type Box, type City } from "../game/world/cityData";

export const WALK_OFFSET = 8.3;
export const SIGNAL_SECONDS = 11;

export interface Node {
  i: number; // street line along x
  j: number; // street line along z
  sx: 1 | -1;
  sz: 1 | -1;
}

export const line = (i: number) => -HALF + i * PITCH;
export const nodeX = (n: Node) => line(n.i) + n.sx * WALK_OFFSET;
export const nodeZ = (n: Node) => line(n.j) + n.sz * WALK_OFFSET;
const valid = (n: Node) => n.i >= 1 && n.i < BLOCKS && n.j >= 1 && n.j < BLOCKS;

export function neighbors(n: Node): Node[] {
  return [
    { i: n.i + n.sx, j: n.j, sx: -n.sx as 1 | -1, sz: n.sz },
    { i: n.i, j: n.j + n.sz, sx: n.sx, sz: -n.sz as 1 | -1 },
    { ...n, sx: -n.sx as 1 | -1 }, // crossing
    { ...n, sz: -n.sz as 1 | -1 }, // crossing
  ].filter(valid);
}

export function nearestNode(x: number, z: number): Node {
  const clampI = (v: number) => Math.max(1, Math.min(BLOCKS - 1, v));
  const i = clampI(Math.round((x + HALF) / PITCH)), j = clampI(Math.round((z + HALF) / PITCH));
  return { i, j, sx: x >= line(i) ? 1 : -1, sz: z >= line(j) ? 1 : -1 };
}

/** Which vehicle axis (0 = travelling along x, 1 = along z) currently has a green light. */
export const greenAxis = (time: number): 0 | 1 => (Math.floor(time / SIGNAL_SECONDS) % 2) as 0 | 1;

/** A pedestrian crossing in x moves alongside axis-0 traffic, so walks on the axis-0 green. */
export function mayCross(from: Node, to: Node, time: number) {
  if (from.i !== to.i || from.j !== to.j) return true;
  const axis = from.sx !== to.sx ? 0 : 1;
  return greenAxis(time) === axis && time % SIGNAL_SECONDS < SIGNAL_SECONDS * 0.6;
}

const near: Box[] = [];
export function blocked(city: City, x: number, z: number, r = 0.35) {
  if (Math.abs(x) > HALF - 1 || Math.abs(z) > HALF - 1) return true;
  return boxesNear(city, x, z, 3, near).some((b) => b.minY < 1.5 && x + r > b.minX && x - r < b.maxX && z + r > b.minZ && z - r < b.maxZ);
}
