/** Deterministic kinematic character controller: ground, air, line swing, wall crawl/run, zip. */
import type { MoveState } from "../../shared/protocol";
import { boxesNear, HALF, raycast, type Box, type City } from "../world/cityData";

export type V = [number, number, number];
export const RADIUS = 0.4;
export const HEIGHT = 1.8;
export const EYE = 1.64;
export const CHEST = 1.25;
export const GRAVITY = 24;
export const MAX_AIR_SPEED = 72;
export const LINE_RANGE = 140;

export interface Input {
  moveX: number; // strafe, -1..1
  moveY: number; // forward, -1..1
  yaw: number;
  pitch: number;
  sprint: boolean;
  jump: boolean; // edge
  swingL: boolean; // held
  swingR: boolean;
  zip: boolean; // edge
  wall: boolean; // edge: grab / let go
}

export interface Body {
  pos: V; // feet
  vel: V;
  mode: "ground" | "air" | "swing" | "wall" | "ceil" | "zip";
  anchor: V | null;
  rope: number;
  hand: 0 | 1;
  normal: V;
  zipTarget: V | null;
  airTime: number;
  wallRun: boolean;
  events: GameEvent[];
  lastRoof: V;
  swingHeld: boolean;
  cooldown: number;
}

export type GameEvent =
  | { type: "attach"; hand: 0 | 1; point: V }
  | { type: "release" }
  | { type: "noanchor" }
  | { type: "jump" }
  | { type: "land"; speed: number }
  | { type: "wallgrab" }
  | { type: "zip"; point: V }
  | { type: "respawn" };

export const createBody = (pos: V): Body => ({
  pos: [...pos], vel: [0, 0, 0], mode: "air", anchor: null, rope: 0, hand: 1, normal: [0, 0, 1],
  zipTarget: null, airTime: 0, wallRun: false, events: [], lastRoof: [...pos], swingHeld: false, cooldown: 0,
});

export const forwardOf = (yaw: number, pitch: number): V => [
  -Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch),
];

export const groundHeight = (x: number) => (Math.abs(x) <= HALF + 4 || x > HALF + 300 ? 0 : -6);

/** Pick a line anchor: rays fan out above the view direction, biased to the casting hand. */
export function findAnchor(city: City, pos: V, yaw: number, pitch: number, hand: 0 | 1): V | null {
  const origin: V = [pos[0], pos[1] + CHEST, pos[2]];
  const side = hand === 0 ? 1 : -1; // positive yaw turns left
  let best: V | null = null, bestScore = -Infinity;
  for (const dy of [0.12, 0.34, -0.1, 0.6, -0.38, 0.9, -0.7, 1.25, -1.15]) {
    for (const p of [Math.max(0.5, pitch), 0.85, 0.3, 1.15]) {
      const hit = raycast(city, origin, forwardOf(yaw + dy * side, Math.min(1.35, p)), LINE_RANGE);
      if (!hit) continue;
      const rise = hit.point[1] - origin[1];
      if (rise < 7) continue;
      const score = -Math.abs(dy) * 30 - Math.abs(hit.dist - 55) * 0.35 + Math.min(rise, 60) * 0.3 + (dy * side > 0 ? 3 : 0);
      if (score > bestScore) { bestScore = score; best = hit.point; }
    }
  }
  return best;
}

const overlaps = (b: Box, x: number, y: number, z: number) =>
  x + RADIUS > b.minX && x - RADIUS < b.maxX && y + HEIGHT > b.minY && y < b.maxY && z + RADIUS > b.minZ && z - RADIUS < b.maxZ;

const near: Box[] = [];

export function step(city: City, b: Body, input: Input, dt: number) {
  b.cooldown = Math.max(0, b.cooldown - dt);
  const { pos, vel } = b;
  const fwd: V = [-Math.sin(input.yaw), 0, -Math.cos(input.yaw)];
  const right: V = [Math.cos(input.yaw), 0, -Math.sin(input.yaw)];
  let wx = fwd[0] * input.moveY + right[0] * input.moveX;
  let wz = fwd[2] * input.moveY + right[2] * input.moveX;
  const wl = Math.hypot(wx, wz);
  if (wl > 1) { wx /= wl; wz /= wl; }

  // ---- line swing: hold to attach, let go to release ----
  const wantSwing = input.swingL || input.swingR;
  if (wantSwing && !b.swingHeld && b.mode !== "swing") {
    const hand: 0 | 1 = input.swingL ? 0 : 1;
    const a = findAnchor(city, pos, input.yaw, input.pitch, hand);
    if (a) {
      if (b.mode === "ground") { pos[1] += 0.3; vel[1] = Math.max(vel[1], 13); }
      if (b.mode === "wall") { vel[0] += b.normal[0] * 8; vel[2] += b.normal[2] * 8; }
      b.mode = "swing";
      b.anchor = a;
      b.hand = hand;
      b.rope = Math.hypot(a[0] - pos[0], a[1] - pos[1] - CHEST, a[2] - pos[2]);
      b.events.push({ type: "attach", hand, point: a });
    } else b.events.push({ type: "noanchor" });
  }
  b.swingHeld = wantSwing;

  const release = (boost: boolean) => {
    b.anchor = null;
    b.mode = "air";
    if (boost && vel[1] > -6) {
      vel[1] += 6;
      vel[0] *= 1.08;
      vel[2] *= 1.08;
    }
    b.events.push({ type: "release" });
  };

  // ---- point zip ----
  if (input.zip && b.cooldown <= 0) {
    const eye: V = [pos[0], pos[1] + EYE, pos[2]];
    const hit = raycast(city, eye, forwardOf(input.yaw, input.pitch), LINE_RANGE);
    if (hit && hit.dist > 4) {
      const t: V = [hit.point[0] + hit.normal[0] * 0.7, hit.point[1], hit.point[2] + hit.normal[2] * 0.7];
      // aiming near a roof edge lands on the roof
      if (hit.normal[1] === 1) t[1] = hit.point[1] + 0.05;
      else if (hit.normal[1] === -1) t[1] = hit.point[1] - HEIGHT - 0.01;
      else if (hit.box.maxY - hit.point[1] < 3) {
        t[0] = hit.point[0] - hit.normal[0] * 0.8;
        t[1] = hit.box.maxY + 0.05;
        t[2] = hit.point[2] - hit.normal[2] * 0.8;
      } else t[1] -= 1;
      b.zipTarget = t;
      b.normal = hit.normal;
      b.anchor = hit.point;
      b.mode = "zip";
      b.cooldown = 0.5;
      b.events.push({ type: "zip", point: hit.point });
    } else b.events.push({ type: "noanchor" });
  }

  // ---- per-mode velocity ----
  if (b.mode === "ground") {
    const speed = input.sprint ? 14 : 6.5;
    const k = 1 - Math.exp(-12 * dt);
    vel[0] += (wx * speed - vel[0]) * k;
    vel[2] += (wz * speed - vel[2]) * k;
    vel[1] = -2;
    if (input.jump) {
      vel[1] = input.sprint ? 14 : 11;
      b.mode = "air";
      b.events.push({ type: "jump" });
    }
  } else if (b.mode === "air") {
    vel[1] -= GRAVITY * dt;
    const along = vel[0] * wx + vel[2] * wz;
    if (along < 14) { vel[0] += wx * 16 * dt; vel[2] += wz * 16 * dt; }
    const drag = 0.0016 * Math.hypot(...vel) * dt;
    vel[0] -= vel[0] * drag; vel[1] -= vel[1] * drag; vel[2] -= vel[2] * drag;
  } else if (b.mode === "swing" && b.anchor) {
    const a = b.anchor;
    vel[1] -= GRAVITY * dt;
    vel[0] += wx * 11 * dt;
    vel[2] += wz * 11 * dt;
    const sp = Math.hypot(...vel);
    // pumping: add energy along the direction of travel while holding forward
    if (input.moveY > 0 && sp > 2 && sp < 46 && pos[1] + CHEST < a[1] - b.rope * 0.5) {
      const push = (input.sprint ? 13 : 8) * dt / sp;
      vel[0] += vel[0] * push; vel[1] += vel[1] * push; vel[2] += vel[2] * push;
    }
    const drag = 0.0009 * sp * dt;
    vel[0] -= vel[0] * drag; vel[1] -= vel[1] * drag; vel[2] -= vel[2] * drag;
    // keep the lowest point of the arc above the street
    const maxRope = Math.max(6, a[1] - groundHeight(pos[0]) - CHEST - 3);
    if (b.rope > maxRope) b.rope = Math.max(maxRope, b.rope - 34 * dt);
    else if (input.sprint && b.rope > 14) b.rope -= 6 * dt;
    if (input.jump) release(true);
    else if (!wantSwing) release(true);
  } else if (b.mode === "wall") {
    const n = b.normal;
    const t: V = [n[2], 0, -n[0]];
    const lookDot = t[0] * right[0] + t[2] * right[2];
    const sx = input.moveX * (lookDot >= 0 ? 1 : -1);
    const speed = input.sprint ? 17 : 5.5;
    b.wallRun = input.sprint && (input.moveX !== 0 || input.moveY !== 0);
    const facing = -(fwd[0] * n[0] + fwd[2] * n[2]); // 1 when looking into the wall
    const upInput = facing > 0.3 ? input.moveY : input.moveY * (input.pitch > -0.35 ? 1 : -1) * 0.6;
    const alongInput = facing > 0.3 ? 0 : input.moveY * Math.sign(fwd[0] * t[0] + fwd[2] * t[2]) * 0.8;
    const k = 1 - Math.exp(-14 * dt);
    vel[0] += ((t[0] * (sx + alongInput)) * speed - n[0] * 1.5 - vel[0]) * k;
    vel[2] += ((t[2] * (sx + alongInput)) * speed - n[2] * 1.5 - vel[2]) * k;
    vel[1] += (upInput * speed - vel[1]) * k;
    if (input.jump) {
      const f = forwardOf(input.yaw, input.pitch);
      vel[0] = n[0] * 11 + f[0] * 7;
      vel[1] = 11 + Math.max(0, f[1]) * 10;
      vel[2] = n[2] * 11 + f[2] * 7;
      b.mode = "air";
      b.events.push({ type: "jump" });
    } else if (input.wall) {
      b.mode = "air";
      vel[0] = n[0] * 3; vel[2] = n[2] * 3; vel[1] = 0;
    }
  } else if (b.mode === "ceil") {
    const speed = input.sprint ? 9 : 4;
    vel[0] = wx * speed; vel[2] = wz * speed; vel[1] = 2;
    if (input.jump || input.wall) { b.mode = "air"; vel[1] = -3; }
  } else if (b.mode === "zip" && b.zipTarget) {
    const d: V = [b.zipTarget[0] - pos[0], b.zipTarget[1] - pos[1], b.zipTarget[2] - pos[2]];
    const dist = Math.hypot(...d);
    const speed = Math.min(62, 20 + dist * 2.5);
    if (dist < Math.max(0.8, speed * dt * 1.5)) {
      pos[0] = b.zipTarget[0]; pos[1] = b.zipTarget[1]; pos[2] = b.zipTarget[2];
      vel[0] = vel[1] = vel[2] = 0;
      b.mode = b.normal[1] === 0 ? "wall" : "air";
      if (b.normal[1] === -1) b.mode = "ceil";
      // roof landings were offset upward, so fall the last few centimetres
      if (b.mode === "wall" && !touching(city, pos, b.normal)) b.mode = "air";
      b.anchor = null;
      b.zipTarget = null;
    } else {
      vel[0] = (d[0] / dist) * speed; vel[1] = (d[1] / dist) * speed; vel[2] = (d[2] / dist) * speed;
      if (input.jump) { release(true); b.zipTarget = null; }
    }
  } else b.mode = "air";

  const sp = Math.hypot(...vel);
  if (sp > MAX_AIR_SPEED) for (let i = 0; i < 3; i++) vel[i] *= MAX_AIR_SPEED / sp;

  // ---- integrate with swept axis resolution ----
  const steps = Math.max(1, Math.ceil((Math.hypot(...vel) * dt) / 0.3));
  const h = dt / steps;
  let grounded = false;
  let wallNormal: V | null = null;
  let ceiling = false;
  let impact = 0;
  for (let s = 0; s < steps; s++) {
    boxesNear(city, pos[0], pos[2], 3, near);
    for (const axis of [1, 0, 2] as const) {
      pos[axis] += vel[axis] * h;
      for (const bx of near) {
        if (!overlaps(bx, pos[0], pos[1], pos[2])) continue;
        const dir = Math.sign(vel[axis]) || 1;
        if (axis === 1) {
          if (dir < 0) { pos[1] = bx.maxY; grounded = true; impact = Math.max(impact, -vel[1]); }
          else { pos[1] = bx.minY - HEIGHT - 0.001; ceiling = true; }
          vel[1] = 0;
        } else {
          // step up small ledges
          if (bx.maxY - pos[1] < 0.65 && b.mode === "ground") { pos[1] = bx.maxY; continue; }
          const lo = axis === 0 ? bx.minX : bx.minZ, hi = axis === 0 ? bx.maxX : bx.maxZ;
          pos[axis] = dir > 0 ? lo - RADIUS - 0.001 : hi + RADIUS + 0.001;
          wallNormal = axis === 0 ? [-dir, 0, 0] : [0, 0, -dir];
          vel[axis] = 0;
        }
      }
    }
    if (b.mode === "swing" && b.anchor) {
      const a = b.anchor;
      const dx = pos[0] - a[0], dy = pos[1] + CHEST - a[1], dz = pos[2] - a[2];
      const d = Math.hypot(dx, dy, dz);
      if (d > b.rope) {
        const nx = dx / d, ny = dy / d, nz = dz / d;
        const pull = d - b.rope;
        const px = pos[0], py = pos[1], pz = pos[2];
        pos[0] -= nx * pull; pos[1] -= ny * pull; pos[2] -= nz * pull;
        // never let the line drag the body into a facade: pay out slack instead
        if (boxesNear(city, pos[0], pos[2], 3, near).some((bx) => overlaps(bx, pos[0], pos[1], pos[2]))) {
          pos[0] = px; pos[1] = py; pos[2] = pz;
          b.rope = d;
        }
        const radial = vel[0] * nx + vel[1] * ny + vel[2] * nz;
        if (radial > 0) { vel[0] -= radial * nx; vel[1] -= radial * ny; vel[2] -= radial * nz; }
      }
    }
    const gh = groundHeight(pos[0]);
    if (pos[1] <= gh) {
      if (vel[1] < 0) impact = Math.max(impact, -vel[1]);
      pos[1] = gh;
      vel[1] = Math.max(0, vel[1]);
      grounded = true;
    }
  }

  // ---- transitions ----
  if ((grounded && groundHeight(pos[0]) < 0 && pos[1] < -4) || Math.abs(pos[0]) > 1280 || Math.abs(pos[2]) > 1080) {
    pos[0] = b.lastRoof[0]; pos[1] = b.lastRoof[1] + 1; pos[2] = b.lastRoof[2];
    vel[0] = vel[1] = vel[2] = 0;
    b.mode = "air";
    b.anchor = null;
    b.events.push({ type: "respawn" });
    return;
  }
  if (b.mode === "air" || b.mode === "swing") {
    if (grounded && vel[1] <= 0.01) {
      if (b.airTime > 0.25) b.events.push({ type: "land", speed: impact });
      if (b.mode === "swing") { b.anchor = null; b.events.push({ type: "release" }); }
      b.mode = "ground";
    } else if (b.mode === "air") {
      const into = wallNormal && -(wx * wallNormal[0] + wz * wallNormal[2]) > 0.3;
      if (input.wall && !wallNormal) wallNormal = nearestWall(city, pos);
      if (wallNormal && (into || input.wall)) {
        b.mode = "wall";
        b.normal = wallNormal;
        vel[1] = Math.max(vel[1] * 0.2, 0);
        b.events.push({ type: "wallgrab" });
      }
      if (ceiling && input.wall) b.mode = "ceil";
    }
  } else if (b.mode === "ground") {
    if (input.wall) {
      const n = wallNormal ?? nearestWall(city, pos);
      if (n) { b.mode = "wall"; b.normal = n; pos[1] += 0.6; b.events.push({ type: "wallgrab" }); }
    } else if (input.sprint && wallNormal && -(wx * wallNormal[0] + wz * wallNormal[2]) > 0.6) {
      b.mode = "wall"; b.normal = wallNormal; pos[1] += 0.6; b.events.push({ type: "wallgrab" });
    } else {
      const gh = groundHeight(pos[0]);
      const supported = pos[1] <= gh + 0.05 || boxesNear(city, pos[0], pos[2], 3, near).some((bx) => overlaps(bx, pos[0], pos[1] - 0.25, pos[2]));
      if (!supported) { b.mode = "air"; vel[1] = 0; }
    }
  } else if (b.mode === "wall") {
    if (!touching(city, pos, b.normal)) {
      // topped out: vault over the parapet
      b.mode = "air";
      vel[0] = -b.normal[0] * 5; vel[2] = -b.normal[2] * 5; vel[1] = Math.max(vel[1], 0) + 8;
    } else if (grounded && vel[1] <= 0 && input.moveY <= 0) b.mode = "ground";
  } else if (b.mode === "ceil" && !boxesNear(city, pos[0], pos[2], 3, near).some((bx) => overlaps(bx, pos[0], pos[1] + 0.15, pos[2]))) {
    b.mode = "air";
  }
  b.airTime = b.mode === "ground" ? 0 : b.airTime + dt;
  if (b.mode === "ground" && pos[1] > 5) b.lastRoof = [pos[0], pos[1], pos[2]];
}

export function touching(city: City, pos: V, n: V) {
  const x = pos[0] - n[0] * 0.25, z = pos[2] - n[2] * 0.25;
  return boxesNear(city, x, z, 3, near).some((bx) => overlaps(bx, x, pos[1] + 0.3, z) && bx.maxY > pos[1] + 0.9);
}

export function nearestWall(city: City, pos: V): V | null {
  for (const n of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]] as V[]) {
    const hit = raycast(city, [pos[0], pos[1] + 1, pos[2]], [-n[0], 0, -n[2]], 1.4);
    if (hit) {
      if (n[0]) pos[0] = hit.point[0] + n[0] * (RADIUS + 0.001);
      else pos[2] = hit.point[2] + n[2] * (RADIUS + 0.001);
      return n;
    }
  }
  return null;
}

export function moveStateOf(b: Body, input: Input): MoveState {
  if (b.mode === "swing") return "swing";
  if (b.mode === "zip") return "zip";
  if (b.mode === "wall" || b.mode === "ceil") return b.wallRun ? "wallrun" : "wall";
  if (b.mode === "air") return b.vel[1] > 1 ? "jump" : "fall";
  const s = Math.hypot(b.vel[0], b.vel[2]);
  return s < 0.6 ? "idle" : input.sprint && s > 8 ? "sprint" : "walk";
}
