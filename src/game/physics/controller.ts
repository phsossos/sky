/** Deterministic kinematic character controller: ground, air, line swing, wall crawl/run, zip. */
import type { MoveState } from "../../shared/protocol";
import { derive, emptyStats, type Mods } from "../../shared/rpg/defs";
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
  /** assisted swinging (default): forgiving targeting, buffering, chaining and steering */
  assist?: boolean;
  /** edge: air dash / wall launch */
  dash?: boolean;
  /** edge: ultimate traversal */
  skyrush?: boolean;
  /** progression modifiers; omitted means an untrained hero */
  mods?: Mods;
}

const BASE_MODS = derive({ skills: [], stats: emptyStats(), level: 1 });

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
  /** seconds left to satisfy a buffered swing press */
  buffer: number;
  /** delay before a held input re-attaches after an assisted auto-release */
  chain: number;
  stamina: number;
  /** air dashes spent since last touching something */
  dashUsed: number;
  dashCd: number;
  /** seconds of Skyrush remaining */
  rush: number;
  rushCd: number;
  recovered: boolean;
  /** highest point since leaving the ground */
  apex: number;
  sinceSwing: number;
  sinceWall: number;
}

export type GameEvent =
  | { type: "attach"; hand: 0 | 1; point: V }
  | { type: "release" }
  | { type: "noanchor" }
  | { type: "jump" }
  | { type: "land"; speed: number; fall: number; horizontal: number; from: "air" | "swing" | "wall" }
  | { type: "dash"; second: boolean }
  | { type: "walllaunch" }
  | { type: "recover" }
  | { type: "skyrush" }
  | { type: "tired" }
  | { type: "wallgrab" }
  | { type: "zip"; point: V }
  | { type: "respawn" };

export const createBody = (pos: V): Body => ({
  pos: [...pos], vel: [0, 0, 0], mode: "air", anchor: null, rope: 0, hand: 1, normal: [0, 0, 1],
  zipTarget: null, airTime: 0, wallRun: false, events: [], lastRoof: [...pos], swingHeld: false, cooldown: 0, buffer: 0, chain: 0,
  stamina: 100, dashUsed: 0, dashCd: 0, rush: 0, rushCd: 0, recovered: false, apex: pos[1], sinceSwing: 9, sinceWall: 9,
});

export type Landing = "normal" | "run" | "heavy" | "hero" | "swing" | "wall" | "precision";

/** Which landing to play. Depends on height, both speeds, how the hero arrived and what they are doing. */
export function classifyLanding(l: {
  speed: number; fall: number; horizontal: number; from: "air" | "swing" | "wall";
  moving: boolean; brace: boolean; hero: boolean; precision: boolean;
}): Landing {
  if (l.hero && l.horizontal < 18 && (l.fall >= 18 || (l.brace && l.fall >= 5))) return "hero";
  if (l.fall >= 15 || l.speed >= 29) return "heavy";
  if (l.from === "swing" && l.horizontal > 7) return "swing";
  if (l.from === "wall") return "wall";
  if (l.horizontal >= 10 && l.moving) return "run";
  if (l.precision && !l.moving && l.fall >= 3) return "precision";
  return "normal";
}

export const forwardOf = (yaw: number, pitch: number): V => [
  -Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch),
];

export const groundHeight = (x: number) => (Math.abs(x) <= HALF + 4 || x > HALF + 300 ? 0 : -6);

/**
 * Pick a line anchor. Assisted mode fans rays across a controlled cone and scores the hits
 * (high above, mid range, close to the aim); advanced mode only accepts what is under the crosshair.
 */
export function findAnchor(city: City, pos: V, yaw: number, pitch: number, hand: 0 | 1, assist = true, range = LINE_RANGE, help = 1): V | null {
  const origin: V = [pos[0], pos[1] + CHEST, pos[2]];
  if (!assist) {
    for (const [dy, dp] of [[0, 0], [0.04, 0], [-0.04, 0], [0, 0.05], [0, -0.05]]) {
      const hit = raycast(city, origin, forwardOf(yaw + dy, Math.max(-0.2, Math.min(1.45, pitch + dp))), range);
      if (hit && hit.point[1] - origin[1] >= 3) return hit.point;
    }
    return null;
  }
  const side = hand === 0 ? 1 : -1; // positive yaw turns left
  const ahead: V = [-Math.sin(yaw), 0, -Math.cos(yaw)];
  const aim = Math.max(0.3, Math.min(1.25, pitch));
  let best: V | null = null, bestScore = -Infinity;
  // the narrow cone first; only widen when nothing useful was found
  for (const cone of [[0, 0.14, -0.14, 0.32, -0.32, 0.55, -0.55], [0.82, -0.82, 1.15, -1.15]]) {
    for (const dy of cone) {
      for (const p of [aim, 0.55, 0.78, 1.0, 1.22, 0.32]) {
        const hit = raycast(city, origin, forwardOf(yaw + dy * side, p), 115 * help);
        if (!hit) continue;
        const rise = hit.point[1] - origin[1];
        if (rise < 7) continue;
        const forward = (hit.point[0] - origin[0]) * ahead[0] + (hit.point[2] - origin[2]) * ahead[2];
        if (forward < -4) continue;
        const score = -Math.abs(dy) * 24 - Math.abs(p - aim) * 7 - Math.abs(hit.dist - 46) * 0.28 - Math.max(0, hit.dist - 80) * 0.5
          + Math.min(rise, 45) * 0.36 + (dy * side > 0 ? 2.5 : 0) - (hit.box.style === 5 ? 7 : 0);
        if (score > bestScore) { bestScore = score; best = hit.point; }
      }
    }
    if (best) break;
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

  const m = input.mods ?? BASE_MODS;
  b.dashCd = Math.max(0, b.dashCd - dt);
  b.rushCd = Math.max(0, b.rushCd - dt);
  b.sinceSwing = b.mode === "swing" ? 0 : b.sinceSwing + dt;
  b.sinceWall = b.mode === "wall" ? 0 : b.sinceWall + dt;
  if (b.mode === "ground" || b.mode === "wall" || b.mode === "swing") { b.dashUsed = 0; b.recovered = false; }
  if (b.rush <= 0) b.stamina = Math.min(m.maxStamina, b.stamina + m.staminaRegen * dt);
  const spend = (n: number) => {
    if (b.stamina < n) { b.events.push({ type: "tired" }); return false; }
    b.stamina -= n;
    return true;
  };

  // ---- unlockable movement ----
  if (input.dash && b.mode === "wall" && m.wallLaunch && b.dashCd <= 0 && spend(25)) {
    const f = forwardOf(input.yaw, input.pitch);
    const n = b.normal;
    // never launch back into the wall
    const into = Math.min(0, f[0] * n[0] + f[2] * n[2]);
    vel[0] = n[0] * 16 + (f[0] - into * n[0]) * 24;
    vel[1] = 13 + Math.max(0, f[1]) * 18;
    vel[2] = n[2] * 16 + (f[2] - into * n[2]) * 24;
    b.mode = "air";
    b.dashCd = 1.2;
    b.events.push({ type: "walllaunch" });
  } else if (input.dash && b.dashCd <= 0 && b.mode !== "wall" && b.mode !== "ceil" && b.mode !== "zip") {
    const airborne = b.mode !== "ground";
    if (b.dashUsed < m.dashes && spend(22)) {
      const f = forwardOf(input.yaw, input.pitch);
      const moving = Math.hypot(wx, wz) > 0.2;
      const dx = moving ? wx : f[0], dz = moving ? wz : f[2];
      const l = Math.hypot(dx, dz) || 1;
      const along = Math.max(28, (vel[0] * dx + vel[2] * dz) / l + 12);
      vel[0] = (dx / l) * along;
      vel[2] = (dz / l) * along;
      vel[1] = Math.max(vel[1] * 0.2, 4 + Math.max(0, f[1]) * 9);
      if (b.mode === "swing") { b.anchor = null; b.events.push({ type: "release" }); }
      if (!airborne) pos[1] += 0.3;
      b.mode = "air";
      b.dashUsed += 1;
      b.dashCd = 0.35;
      b.events.push({ type: "dash", second: b.dashUsed > 1 });
    }
  }
  if (input.jump && b.mode === "air" && m.aerialRecovery && !b.recovered && vel[1] < -17 && spend(15)) {
    vel[1] *= 0.2;
    vel[0] = vel[0] * 0.7 + wx * 8;
    vel[2] = vel[2] * 0.7 + wz * 8;
    b.recovered = true;
    b.apex = pos[1];
    b.events.push({ type: "recover" });
  }
  if (input.skyrush && m.has("skyrush") && b.rushCd <= 0 && spend(45)) {
    b.rush = 3;
    b.rushCd = 18 * m.cooldown;
    if (b.mode === "ground") { pos[1] += 0.4; vel[1] = 14; }
    if (b.mode === "swing") b.events.push({ type: "release" });
    b.anchor = null;
    b.mode = "air";
    b.events.push({ type: "skyrush" });
  }
  if (b.rush > 0) {
    b.rush -= dt;
    if (b.mode === "air") {
      // controlled acceleration toward the view, with most of gravity cancelled
      const f = forwardOf(input.yaw, input.pitch);
      const k = 1 - Math.exp(-2.6 * dt);
      for (let i = 0; i < 3; i++) vel[i] += (f[i] * 52 - vel[i]) * k;
      vel[1] += GRAVITY * 0.85 * dt;
    } else if (b.mode !== "zip") b.rush = 0;
  }

  // ---- line swing: hold to attach, let go to release ----
  const assist = input.assist !== false;
  const wantSwing = input.swingL || input.swingR;
  const pressed = wantSwing && !b.swingHeld;
  if (!wantSwing) b.buffer = b.chain = 0;
  if (pressed) b.buffer = assist ? 0.6 : 1e-6;
  const chaining = assist && wantSwing && b.chain > 0 && (b.chain -= dt) <= 0 && b.mode === "air";
  if (chaining) b.buffer = Math.max(b.buffer, 0.6);
  else if (b.chain < 0 && b.mode === "air" && wantSwing) b.chain = 0.05;
  if (b.buffer > 0 && b.mode !== "swing" && b.mode !== "zip") {
    const hand: 0 | 1 = input.swingL ? 0 : chaining ? (b.hand ? 0 : 1) : 1;
    const a = findAnchor(city, pos, input.yaw, input.pitch, hand, assist, m.lineRange, m.anchorAssist);
    b.buffer -= dt;
    if (a) {
      if (b.mode === "ground") { pos[1] += 0.3; vel[1] = Math.max(vel[1], 12); }
      if (b.mode === "wall") { vel[0] += b.normal[0] * 8; vel[2] += b.normal[2] * 8; }
      b.mode = "swing";
      b.anchor = a;
      b.hand = hand;
      b.rope = Math.hypot(a[0] - pos[0], a[1] - pos[1] - CHEST, a[2] - pos[2]);
      b.buffer = b.chain = 0;
      b.events.push({ type: "attach", hand, point: a });
    } else if (b.buffer <= 0) b.events.push({ type: "noanchor" });
  }
  b.swingHeld = wantSwing;

  const release = (boost: boolean) => {
    b.anchor = null;
    b.mode = "air";
    if (boost && vel[1] > -6) {
      const fast = Math.hypot(vel[0], vel[2]) > 32;
      vel[1] += (fast ? 3 : 5) * m.releaseBoost;
      if (!fast) { vel[0] *= 1 + 0.07 * m.releaseBoost; vel[2] *= 1 + 0.07 * m.releaseBoost; }
    }
    b.events.push({ type: "release" });
  };

  // ---- point zip ----
  if (input.zip && b.cooldown <= 0) {
    const eye: V = [pos[0], pos[1] + EYE, pos[2]];
    const hit = raycast(city, eye, forwardOf(input.yaw, input.pitch), m.lineRange);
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
      b.cooldown = m.zipCooldown;
      b.events.push({ type: "zip", point: hit.point });
    } else b.events.push({ type: "noanchor" });
  }

  // ---- per-mode velocity ----
  if (b.mode === "ground") {
    const speed = (input.sprint ? 14 : 6.5) * m.groundSpeed;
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
    const air = 16 * m.airControl * (m.precision && vel[1] < 0 && pos[1] - groundHeight(pos[0]) < 14 ? 1.6 : 1);
    if (along < 14) { vel[0] += wx * air * dt; vel[2] += wz * air * dt; }
    const drag = (b.rush > 0 ? 0 : 0.0016 * m.airDrag) * Math.hypot(...vel) * dt;
    vel[0] -= vel[0] * drag; vel[1] -= vel[1] * drag; vel[2] -= vel[2] * drag;
  } else if (b.mode === "swing" && b.anchor) {
    const a = b.anchor;
    // slightly heavier on the way down, lighter on the way up: a more fluid pendulum
    vel[1] -= GRAVITY * (vel[1] < 0 ? 1.12 : 0.9) * dt;
    vel[0] += wx * 12 * dt;
    vel[2] += wz * 12 * dt;
    if (assist && input.moveY > 0) {
      // carve toward where the player looks without changing speed
      const flat = Math.hypot(vel[0], vel[2]);
      if (flat > 6) {
        const from = Math.atan2(vel[0], vel[2]), to = Math.atan2(fwd[0], fwd[2]);
        const d = Math.atan2(Math.sin(to - from), Math.cos(to - from));
        const turn = from + Math.max(-0.75 * m.steer * dt, Math.min(0.75 * m.steer * dt, d));
        if (Math.abs(d) < 2) { vel[0] = Math.sin(turn) * flat; vel[2] = Math.cos(turn) * flat; }
      }
    }
    const sp = Math.hypot(...vel);
    // pumping: add energy along the direction of travel
    const pumping = input.moveY > 0 || (assist && input.moveY === 0 && sp < 22);
    if (pumping && sp > 2 && sp < 44 && pos[1] + CHEST < a[1] - b.rope * 0.5) {
      const push = (input.sprint ? 13 : assist ? 9 : 7) * m.pump * dt / sp;
      vel[0] += vel[0] * push; vel[1] += vel[1] * push; vel[2] += vel[2] * push;
    }
    // soft ceiling: chained swings stay readable instead of accelerating without limit
    const drag = 0.0009 * sp * dt + Math.max(0, sp - 40) * 0.035 * dt;
    vel[0] -= vel[0] * drag; vel[1] -= vel[1] * drag; vel[2] -= vel[2] * drag;
    // keep the lowest point of the arc above the street
    const maxRope = Math.max(6, a[1] - groundHeight(pos[0]) - CHEST - 3.5);
    if (b.rope > maxRope) b.rope = Math.max(maxRope, b.rope - Math.min(26, 6 + (b.rope - maxRope) * 3) * dt);
    else if (input.sprint && b.rope > 14) b.rope -= 6 * dt;
    if (input.jump) release(true);
    else if (!wantSwing) release(true);
    else if (assist && vel[1] > 2 && pos[1] + CHEST > a[1] - b.rope * 0.3) {
      // top of the arc: let go and fire the next line while the input is still held
      release(true);
      b.chain = 0.28;
    }
  } else if (b.mode === "wall") {
    const n = b.normal;
    const t: V = [n[2], 0, -n[0]];
    const lookDot = t[0] * right[0] + t[2] * right[2];
    const sx = input.moveX * (lookDot >= 0 ? 1 : -1);
    const speed = (input.sprint ? 17 : 5.5) * m.wallSpeed;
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
    const speed = Math.min(62, 20 + dist * 2.5) * m.zipSpeed;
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
        if (radial > 0) {
          const speed = Math.hypot(...vel);
          vel[0] -= radial * nx; vel[1] -= radial * ny; vel[2] -= radial * nz;
          // when the line snaps taut, redirect momentum along the arc instead of discarding it
          const along = Math.hypot(...vel);
          if (radial > 3 && along > 1) {
            const k = 1 + ((speed - along) * (assist ? 0.45 : 0.3)) / along;
            vel[0] *= k; vel[1] *= k; vel[2] *= k;
          }
        }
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
    b.apex = pos[1];
    b.rush = 0;
    return;
  }
  if (b.mode === "air" || b.mode === "swing") {
    if (grounded && vel[1] <= 0.01) {
      if (b.airTime > 0.25) b.events.push({
        type: "land", speed: impact, fall: Math.max(0, b.apex - pos[1]), horizontal: Math.hypot(vel[0], vel[2]),
        from: b.sinceSwing < 1.3 ? "swing" : b.sinceWall < 1.1 ? "wall" : "air",
      });
      b.rush = 0;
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
      vel[0] = -b.normal[0] * 5; vel[2] = -b.normal[2] * 5; vel[1] = Math.max(vel[1], 0) + (m.wallSpeed > 1 ? 11 : 8);
    } else if (grounded && vel[1] <= 0 && input.moveY <= 0) b.mode = "ground";
  } else if (b.mode === "ceil" && !boxesNear(city, pos[0], pos[2], 3, near).some((bx) => overlaps(bx, pos[0], pos[1] + 0.15, pos[2]))) {
    b.mode = "air";
  }
  b.airTime = b.mode === "ground" ? 0 : b.airTime + dt;
  b.apex = b.mode === "ground" || b.mode === "wall" || b.mode === "zip" ? pos[1] : Math.max(b.apex, pos[1]);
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
