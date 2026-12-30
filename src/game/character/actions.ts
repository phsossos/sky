/**
 * Keyframed one-shot actions. Every clip has three tracks that share one timeline:
 *   arms  – first-person pose keys (right and left, the left is mirrored by the arm solver)
 *   body  – full-body key poses seen by other players
 *   cam   – camera dip / pitch / roll
 * Keys run over 0..1: anticipation, contact, follow-through, recovery.
 */
import { CURLS, POSES, type ArmPose, type V3 } from "./handPoses";

const arm = (wrist: V3, dir: V3, up: V3, elbow: V3, curls: V3[], spread = 0): ArmPose => ({ wrist, dir, up, elbow, curls, spread });

const P = {
  ...POSES,
  /** palm planted on the ground in front */
  plant: arm([0.07, -0.13, -0.49], [-0.08, -0.62, -0.78], [0.12, 0.76, -0.64], [0.27, -0.1, -0.24], CURLS.claw, 1),
  /** swept out and behind for balance */
  sweep: arm([0.29, -0.13, -0.39], [0.75, 0.05, -0.66], [0.1, 0.98, 0.15], [0.48, -0.3, -0.04], CURLS.open, 1),
  wide: arm([0.31, -0.09, -0.37], [0.45, 0.35, -0.82], [0.15, 0.92, 0.36], [0.46, -0.28, -0.14], CURLS.open, 1),
  brace: arm([0.22, -0.16, -0.34], [-0.2, 0.3, -0.93], [0.4, 0.88, 0.25], [0.36, -0.38, -0.08], CURLS.claw, 0.8),
  chamber: arm([0.24, -0.23, -0.27], [-0.1, 0.2, -0.97], [0.85, 0.5, 0.1], [0.34, -0.42, 0.04], CURLS.fist),
  jabOut: arm([0.05, -0.09, -0.55], [-0.1, 0.05, -0.99], [0.3, 0.95, 0.05], [0.18, -0.28, -0.28], CURLS.fist),
  crossOut: arm([-0.03, -0.11, -0.54], [-0.42, 0.04, -0.9], [0.2, 0.97, 0.1], [0.2, -0.26, -0.27], CURLS.fist),
  hookWind: arm([0.34, -0.09, -0.33], [-0.3, 0.2, -0.93], [0.1, 0.98, 0.15], [0.48, -0.2, -0.05], CURLS.fist),
  hookOut: arm([-0.02, -0.08, -0.45], [-0.9, 0.08, -0.43], [0.05, 0.99, 0.1], [0.3, -0.16, -0.28], CURLS.fist),
  upperLow: arm([0.14, -0.31, -0.33], [-0.1, 0.35, -0.93], [0.3, 0.5, 0.8], [0.3, -0.45, -0.02], CURLS.fist),
  upperHigh: arm([0.06, 0.03, -0.46], [-0.15, 0.9, -0.4], [-0.1, 0.3, 0.95], [0.22, -0.28, -0.24], CURLS.fist),
  overhead: arm([0.11, 0.07, -0.34], [-0.15, 0.85, -0.5], [0.3, 0.4, 0.86], [0.36, -0.18, -0.08], CURLS.fist),
  smash: arm([0.07, -0.24, -0.52], [-0.08, -0.45, -0.89], [0.2, 0.9, -0.4], [0.24, -0.28, -0.26], CURLS.fist),
  back: arm([0.27, -0.18, -0.37], [0.1, -0.12, -0.99], [0.9, 0.4, 0], [0.42, -0.3, 0], CURLS.open, 0.6),
  lead: arm([0.11, -0.07, -0.53], [-0.08, 0.2, -0.98], [0.5, 0.86, 0.05], [0.24, -0.28, -0.27], CURLS.reach, 0.5),
  push: arm([0.14, -0.12, -0.5], [-0.05, 0.85, -0.52], [0.05, 0.5, 0.86], [0.3, -0.36, -0.2], CURLS.open, 1),
  crossChest: arm([0.04, -0.16, -0.35], [-0.75, 0.55, -0.37], [0.35, 0.5, 0.8], [0.28, -0.38, -0.12], CURLS.fist),
  fling: arm([0.29, -0.08, -0.45], [0.35, 0.3, -0.89], [0.6, 0.75, 0.28], [0.42, -0.3, -0.18], CURLS.cast, 0.6),
  drop: arm([0.12, -0.27, -0.44], [-0.15, -0.35, -0.92], [0.3, 0.9, -0.3], [0.28, -0.3, -0.18], CURLS.cast, 0.4),
  raise: arm([0.16, 0.04, -0.4], [-0.05, 0.95, -0.3], [0.1, 0.3, 0.95], [0.36, -0.24, -0.16], CURLS.open, 1),
  web: POSES.castBoth,
  one: POSES.cast,
} satisfies Record<string, ArmPose>;

export const ACTION_POSES = P;
type PoseKey = keyof typeof P;
export interface ArmKey { at: number; r: PoseKey; l: PoseKey }
export interface CamKey { at: number; dip?: number; pitch?: number; roll?: number }
export interface BodyPose {
  y?: number; lean?: number; yaw?: number; tilt?: number;
  sp?: V3; head?: [number, number];
  ual?: V3; fal?: V3; uar?: V3; far?: V3;
  thl?: V3; shl?: V3; thr?: V3; shr?: V3;
  curl?: number;
}
export interface BodyKey extends BodyPose { at: number }
export interface Clip { dur: number; arms: ArmKey[]; body: BodyKey[]; cam: CamKey[] }

// ---------------------------------------------------------------- body key poses
const stand: BodyPose = {};
const guard: BodyPose = { y: -0.07, sp: [0.12, 0, 0], ual: [0.32, -0.8, 0.42], fal: [-0.32, 0.75, 0.55], uar: [0.34, -0.85, 0.3], far: [-0.34, 0.8, 0.45], thl: [0.14, -0.95, 0.3], shl: [0.06, -0.97, -0.18], thr: [0.16, -0.98, -0.12], shr: [0.06, -0.93, -0.36], curl: 1.45 };
const airReady: BodyPose = { ual: [0.8, -0.1, 0.35], fal: [0.45, 0.25, 0.85], uar: [0.8, -0.1, 0.35], far: [0.45, 0.25, 0.85], thl: [0.14, -0.85, 0.5], shl: [0.05, -0.85, -0.5], thr: [0.14, -0.95, 0.2], shr: [0.05, -0.8, -0.55], lean: 0.1, curl: 0.2 };
const knees = (depth: number, extra: BodyPose = {}): BodyPose => ({
  y: -0.55 * depth, sp: [0.5 * depth, 0, 0], head: [-0.3 * depth, 0],
  thl: [0.18, -1 + 0.8 * depth, 0.75 * depth], shl: [0.04, -1, -0.65 * depth], thr: [0.18, -1 + 0.8 * depth, 0.75 * depth], shr: [0.04, -1, -0.65 * depth],
  ual: [0.45, -0.85, 0.25], fal: [0.15, -0.8, 0.55], uar: [0.45, -0.85, 0.25], far: [0.15, -0.8, 0.55], ...extra,
});
/** one knee down, right palm to the ground, left arm swept back */
const hero: BodyPose = {
  y: -0.6, lean: 0.12, sp: [0.55, 0.12, 0], head: [-0.55, 0], curl: 0.15,
  thl: [0.32, -0.18, 0.93], shl: [0.03, -0.99, -0.1], thr: [0.14, -0.99, 0.1], shr: [0.05, -0.12, -0.99],
  uar: [0.12, -0.94, 0.32], far: [-0.05, -0.93, 0.36], ual: [0.82, -0.3, -0.48], fal: [0.7, -0.15, -0.7],
};
const jab: BodyPose = { ...guard, sp: [0.2, -0.45, 0], ual: [0.02, -0.08, 1], fal: [-0.12, 0.04, 1] };
const cross: BodyPose = { ...guard, sp: [0.22, 0.6, 0], uar: [-0.08, -0.08, 1], far: [-0.22, 0.04, 1], thr: [0.16, -0.95, -0.35] };
const hookWind: BodyPose = { ...guard, sp: [0.1, 0.5, 0], ual: [0.9, -0.1, -0.1], fal: [0.1, 0.1, 1] };
const hook: BodyPose = { ...guard, sp: [0.15, -0.75, 0], ual: [0.35, -0.02, 0.94], fal: [-0.95, 0.02, 0.3] };
const upLow: BodyPose = { ...knees(0.45), uar: [0.25, -0.95, 0.15], far: [-0.05, -0.2, 1], ual: [0.32, -0.8, 0.42], fal: [-0.32, 0.75, 0.55], curl: 1.45 };
const upHigh: BodyPose = { y: 0.04, sp: [-0.2, 0.35, 0], uar: [0.12, 0.35, 0.93], far: [-0.1, 0.99, 0.1], ual: [0.32, -0.8, 0.42], fal: [-0.32, 0.75, 0.55], thr: [0.12, -0.99, -0.1], curl: 1.45 };
const overhead: BodyPose = { sp: [-0.3, 0, 0], head: [-0.1, 0], ual: [0.2, 0.95, 0.1], fal: [-0.3, 0.8, -0.5], uar: [0.2, 0.95, 0.1], far: [-0.3, 0.8, -0.5], thl: [0.1, -0.9, 0.4], shl: [0.04, -0.9, -0.45], curl: 1.45 };
const smash = knees(0.75, { sp: [0.7, 0, 0], ual: [0.12, -0.65, 0.75], fal: [-0.2, -0.75, 0.62], uar: [0.12, -0.65, 0.75], far: [-0.2, -0.75, 0.62], curl: 1.45 });
const lunge: BodyPose = { lean: 0.9, head: [-0.8, 0], ual: [0.25, -0.5, -0.83], fal: [0.15, -0.4, -0.9], uar: [0.25, -0.5, -0.83], far: [0.15, -0.4, -0.9], thl: [0.08, -0.95, -0.3], shl: [0.03, -0.7, -0.7], thr: [0.08, -0.7, 0.7], shr: [0.03, -0.95, -0.3] };
const superFly: BodyPose = { lean: 1.25, head: [-1, 0], uar: [0.1, 0.9, 0.42], far: [0, 0.95, 0.3], ual: [0.2, -0.85, -0.45], fal: [0.1, -0.85, -0.5], thl: [0.08, -0.98, -0.1], shl: [0.03, -0.9, -0.42], thr: [0.14, -0.75, 0.65], shr: [0.03, -0.75, -0.65], curl: 1.3 };
const tuck: BodyPose = { lean: -0.35, sp: [0.45, 0, 0], thl: [0.14, 0.05, 1], shl: [0.05, -1, -0.15], thr: [0.14, 0.05, 1], shr: [0.05, -1, -0.15], ual: [0.35, -0.55, 0.75], fal: [-0.4, 0.4, 0.82], uar: [0.35, -0.55, 0.75], far: [-0.4, 0.4, 0.82], curl: 1.2 };
const spread: BodyPose = { sp: [-0.25, 0, 0], head: [-0.15, 0], ual: [0.98, 0.1, 0.1], fal: [0.95, 0.3, 0.1], uar: [0.98, 0.1, 0.1], far: [0.95, 0.3, 0.1], thl: [0.3, -0.92, 0.2], shl: [0.1, -0.95, -0.3], thr: [0.3, -0.95, -0.1], shr: [0.1, -0.9, -0.42], curl: 0.1 };
const webBoth: BodyPose = { ...knees(0.2), ual: [0.3, -0.1, 0.95], fal: [0.15, 0.05, 1], uar: [0.3, -0.1, 0.95], far: [0.15, 0.05, 1], curl: 0.9 };
const webOne: BodyPose = { sp: [0.05, 0.4, 0], uar: [0.12, 0.02, 1], far: [-0.05, 0.05, 1], curl: 0.9 };
const crossed: BodyPose = { ...knees(0.25), ual: [0.05, -0.55, 0.83], fal: [-0.85, 0.45, 0.28], uar: [0.05, -0.55, 0.83], far: [-0.85, 0.45, 0.28], head: [0.25, 0], curl: 1.45 };
const throwLow: BodyPose = { ...knees(0.5), sp: [0.45, 0.35, 0], uar: [0.15, -0.7, 0.72], far: [0.02, -0.65, 0.76], curl: 0.8 };
const raised: BodyPose = { sp: [-0.18, 0, 0], head: [-0.4, 0], ual: [0.45, 0.88, 0.15], fal: [0.05, 1, 0.1], uar: [0.45, 0.88, 0.15], far: [0.05, 1, 0.1], thl: [0.2, -0.97, 0.1], thr: [0.2, -0.97, -0.05], curl: 0.05 };
const slip: BodyPose = { ...knees(0.5), tilt: 0.3, sp: [0.4, 0, 0.5], ual: [0.32, -0.8, 0.42], fal: [-0.32, 0.75, 0.55], uar: [0.34, -0.85, 0.3], far: [-0.34, 0.8, 0.45], curl: 1.45 };
const kneel: BodyPose = { ...hero, sp: [0.75, 0, 0], head: [0.45, 0], ual: [0.35, -0.93, 0.1], fal: [-0.1, -0.6, 0.8] };

const b = (at: number, p: BodyPose): BodyKey => ({ at, ...p });
const k = (at: number, r: PoseKey, l: PoseKey = r): ArmKey => ({ at, r, l });
const c = (at: number, dip = 0, pitch = 0, roll = 0): CamKey => ({ at, dip, pitch, roll });
const clip = (dur: number, arms: ArmKey[], body: BodyKey[], cam: CamKey[] = [c(0), c(1)]): Clip => ({ dur, arms, body, cam });

export const CLIPS = {
  /** anticipation in the last moments of a long fall; held until the ground arrives */
  brace: clip(0.3, [k(0, "fall"), k(0.55, "wide"), k(1, "brace")], [b(0, airReady), b(0.6, { ...airReady, ual: [0.9, 0.35, 0.25], uar: [0.9, 0.35, 0.25] }), b(1, { ...airReady, lean: 0.05, thl: [0.2, -0.75, 0.65], shl: [0.05, -0.92, -0.4], thr: [0.2, -0.85, 0.5], shr: [0.05, -0.9, -0.45] })], [c(0), c(1, 0, -0.14)]),
  land: clip(0.34, [k(0, "brace"), k(0.3, "land"), k(1, "idle")], [b(0, airReady), b(0.3, knees(0.4)), b(1, stand)], [c(0), c(0.3, 0.14, -0.04), c(1)]),
  land_run: clip(0.5, [k(0, "brace"), k(0.2, "lead", "back"), k(0.6, "sprint", "lead"), k(1, "sprint")], [b(0, airReady), b(0.2, knees(0.5, { lean: 0.3, thl: [0.1, -0.6, 0.8], thr: [0.1, -0.9, -0.45] })), b(0.65, { lean: 0.2, sp: [0.2, 0, 0], thl: [0.06, -0.9, -0.45], thr: [0.06, -0.8, 0.6], shr: [0.03, -0.95, -0.3] }), b(1, stand)], [c(0), c(0.2, 0.24, -0.1, 0.02), c(0.6, 0.08, -0.03, -0.015), c(1)]),
  land_heavy: clip(0.9, [k(0, "wide"), k(0.18, "plant", "sweep"), k(0.55, "plant", "brace"), k(0.8, "land"), k(1, "idle")], [b(0, airReady), b(0.16, knees(1, { uar: [0.2, -0.9, 0.4], far: [0, -0.95, 0.35], curl: 0.2 })), b(0.55, knees(0.9)), b(0.8, knees(0.35)), b(1, stand)], [c(0), c(0.16, 0.62, -0.32), c(0.55, 0.48, -0.22), c(1)]),
  land_hero: clip(1.35, [k(0, "wide"), k(0.1, "raise", "wide"), k(0.2, "plant", "sweep"), k(0.62, "plant", "sweep"), k(0.82, "guard"), k(1, "idle")], [b(0, airReady), b(0.09, { ...airReady, uar: [0.3, 0.7, 0.3], far: [0, 0.9, 0.3] }), b(0.19, hero), b(0.62, hero), b(0.82, knees(0.4)), b(1, stand)], [c(0), c(0.1, -0.05, -0.15), c(0.2, 0.98, -0.42, 0.05), c(0.6, 0.9, -0.24, 0.03), c(0.74, 0.78, 0.08), c(1)]),
  land_swing: clip(0.6, [k(0, "release"), k(0.22, "brace", "sweep"), k(0.55, "land"), k(1, "idle")], [b(0, { ...airReady, uar: [0.2, 0.9, 0.3], far: [0, 1, 0.2] }), b(0.22, knees(0.65, { lean: 0.28, ual: [0.8, -0.4, -0.45], fal: [0.7, -0.3, -0.65] })), b(0.6, knees(0.3, { lean: 0.1 })), b(1, stand)], [c(0), c(0.22, 0.36, -0.18, -0.06), c(0.6, 0.14, -0.05, -0.02), c(1)]),
  land_wall: clip(0.55, [k(0, "wall"), k(0.25, "wide"), k(0.6, "land"), k(1, "idle")], [b(0, { ...airReady, yaw: -0.5 }), b(0.25, knees(0.55, { yaw: -0.25, tilt: 0.12 })), b(0.65, knees(0.2)), b(1, stand)], [c(0), c(0.25, 0.3, -0.12, 0.09), c(0.65, 0.1, -0.03, 0.02), c(1)]),
  land_precision: clip(0.7, [k(0, "brace"), k(0.15, "wide"), k(0.4, "crossChest"), k(0.75, "guard"), k(1, "idle")], [b(0, { ...airReady, thl: [0.02, -1, 0.05], thr: [0.02, -1, 0.05] }), b(0.25, knees(0.6, { ual: [0.95, -0.25, 0.1], fal: [0.95, -0.1, 0.2], uar: [0.95, -0.25, 0.1], far: [0.95, -0.1, 0.2] })), b(0.55, knees(0.45)), b(1, stand)], [c(0), c(0.25, 0.3, -0.2), c(0.55, 0.22, -0.08), c(1)]),

  dash: clip(0.48, [k(0, "chamber"), k(0.2, "back"), k(0.65, "back"), k(1, "fall")], [b(0, tuck), b(0.22, lunge), b(0.65, lunge), b(1, airReady)], [c(0), c(0.2, 0.06, -0.06), c(1)]),
  dash2: clip(0.62, [k(0, "crossChest"), k(0.25, "wide"), k(0.55, "lead", "back"), k(1, "fall")], [b(0, tuck), b(0.3, { ...spread, yaw: 2.6, lean: 0.4 }), b(0.6, { ...superFly, yaw: 6.28 }), b(1, { ...airReady, yaw: 6.28 })], [c(0), c(0.3, 0, -0.05, 0.22), c(0.6, 0, -0.03, -0.1), c(1)]),
  walllaunch: clip(0.65, [k(0, "brace"), k(0.14, "push"), k(0.4, "back"), k(0.7, "lead", "sweep"), k(1, "fall")], [b(0, knees(0.9, { lean: 0.2 })), b(0.18, lunge), b(0.55, superFly), b(1, airReady)], [c(0), c(0.12, 0.18, -0.12), c(0.35, -0.08, 0.1), c(1)]),
  recover: clip(0.6, [k(0, "fall"), k(0.18, "raise"), k(0.45, "wide"), k(1, "fall")], [b(0, airReady), b(0.2, raised), b(0.5, tuck), b(1, airReady)], [c(0), c(0.2, 0.1, 0.1), c(0.5, 0, -0.08), c(1)]),
  skyrush: clip(3, [k(0, "chamber"), k(0.05, "crossChest"), k(0.12, "lead", "back"), k(0.5, "lead", "back"), k(0.62, "back", "lead"), k(0.9, "lead"), k(1, "fall")], [b(0, tuck), b(0.1, superFly), b(0.5, superFly), b(0.62, { ...superFly, uar: [0.2, -0.85, -0.45], far: [0.1, -0.85, -0.5], ual: [0.1, 0.9, 0.42], fal: [0, 0.95, 0.3] }), b(0.9, superFly), b(1, airReady)], [c(0), c(0.05, 0.1, -0.1), c(0.14, 0, 0.04), c(0.62, 0, 0, 0.08), c(1)]),

  jab: clip(0.3, [k(0, "guard"), k(0.14, "guard", "chamber"), k(0.38, "guard", "jabOut"), k(0.6, "guard", "jabOut"), k(1, "guard")], [b(0, guard), b(0.15, hookWind), b(0.42, jab), b(1, guard)], [c(0), c(0.38, 0, 0.012, 0.012), c(1)]),
  cross: clip(0.34, [k(0, "guard"), k(0.18, "chamber", "guard"), k(0.42, "crossOut", "guard"), k(0.62, "crossOut", "guard"), k(1, "guard")], [b(0, guard), b(0.18, { ...guard, sp: [0.1, -0.35, 0] }), b(0.45, cross), b(1, guard)], [c(0), c(0.42, 0, 0.016, -0.02), c(1)]),
  hook: clip(0.4, [k(0, "guard"), k(0.22, "guard", "hookWind"), k(0.46, "guard", "hookOut"), k(0.68, "chamber", "hookOut"), k(1, "guard")], [b(0, guard), b(0.24, hookWind), b(0.5, hook), b(1, guard)], [c(0), c(0.22, 0, 0, -0.03), c(0.48, 0, 0, 0.05), c(1)]),
  uppercut: clip(0.46, [k(0, "guard"), k(0.28, "upperLow", "guard"), k(0.52, "upperHigh", "guard"), k(0.7, "upperHigh", "guard"), k(1, "guard")], [b(0, guard), b(0.3, upLow), b(0.55, upHigh), b(1, guard)], [c(0), c(0.28, 0.14, -0.08), c(0.55, -0.06, 0.1), c(1)]),
  finisher: clip(0.66, [k(0, "guard"), k(0.3, "overhead"), k(0.5, "smash"), k(0.7, "smash"), k(1, "guard")], [b(0, guard), b(0.3, overhead), b(0.5, smash), b(0.72, smash), b(1, guard)], [c(0), c(0.3, -0.05, 0.12), c(0.5, 0.28, -0.2), c(1)]),
  heavy: clip(0.72, [k(0, "guard"), k(0.34, "windup", "brace"), k(0.5, "slam", "guard"), k(0.68, "slam", "guard"), k(1, "guard")], [b(0, guard), b(0.35, { ...guard, sp: [-0.05, -0.75, 0], uar: [0.6, -0.15, -0.72], far: [-0.12, 0.62, 0.75] }), b(0.52, { ...cross, lean: 0.25, sp: [0.4, 0.7, 0] }), b(0.7, cross), b(1, guard)], [c(0), c(0.34, 0, 0.04, -0.06), c(0.52, 0.12, -0.08, 0.07), c(1)]),
  counter: clip(0.62, [k(0, "guard"), k(0.2, "crossChest", "guard"), k(0.34, "hookWind", "push"), k(0.55, "crossOut", "chamber"), k(0.72, "crossOut", "chamber"), k(1, "guard")], [b(0, slip), b(0.26, { ...slip, tilt: -0.2 }), b(0.55, { ...cross, lean: 0.2, sp: [0.3, 0.85, 0] }), b(0.74, cross), b(1, guard)], [c(0), c(0.2, 0.3, 0, 0.14), c(0.55, 0.05, -0.05, -0.08), c(1)]),
  dodge: clip(0.5, [k(0, "guard"), k(0.3, "crossChest", "wide"), k(0.7, "guard"), k(1, "idle")], [b(0, guard), b(0.35, slip), b(1, guard)], [c(0), c(0.35, 0.34, 0, 0.13), c(1)]),
  dive: clip(0.8, [k(0, "wide"), k(0.25, "overhead"), k(0.45, "overhead"), k(0.6, "smash"), k(0.82, "plant", "sweep"), k(1, "guard")], [b(0, airReady), b(0.28, overhead), b(0.5, { ...overhead, lean: 0.6 }), b(0.65, smash), b(0.85, hero), b(1, guard)], [c(0), c(0.28, -0.08, 0.14), c(0.6, 0.45, -0.45), c(0.85, 0.4, -0.2), c(1)]),
  impact: clip(1, [k(0, "plant", "sweep"), k(0.3, "plant", "sweep"), k(0.55, "upperLow"), k(0.75, "wide"), k(1, "guard")], [b(0, hero), b(0.3, hero), b(0.55, upLow), b(0.75, spread), b(1, guard)], [c(0, 0.6, -0.4), c(0.3, 0.8, -0.35), c(0.75, -0.04, 0.06), c(1)]),

  web: clip(0.34, [k(0, "chamber", "idle"), k(0.3, "one", "idle"), k(0.7, "one", "idle"), k(1, "idle")], [b(0, guard), b(0.3, webOne), b(0.7, webOne), b(1, stand)]),
  multiweb: clip(0.95, [k(0, "crossChest"), k(0.2, "web"), k(0.38, "fling"), k(0.52, "crossChest"), k(0.66, "web"), k(0.82, "fling"), k(1, "guard")], [b(0, crossed), b(0.25, webBoth), b(0.42, { ...spread, curl: 0.9 }), b(0.55, crossed), b(0.72, webBoth), b(0.86, { ...spread, curl: 0.9 }), b(1, guard)], [c(0), c(0.2, 0.06, -0.03), c(0.4, 0, 0.02, 0.03), c(0.82, 0, 0.02, -0.03), c(1)]),
  trap: clip(0.75, [k(0, "chamber", "guard"), k(0.28, "overhead", "guard"), k(0.52, "drop", "guard"), k(0.75, "drop", "brace"), k(1, "guard")], [b(0, guard), b(0.25, { ...webOne, uar: [0.3, 0.6, -0.3], far: [0, 0.95, -0.2] }), b(0.52, throwLow), b(0.75, throwLow), b(1, guard)], [c(0), c(0.28, 0, 0.06), c(0.55, 0.3, -0.3), c(1)]),
  burst: clip(0.85, [k(0, "crossChest"), k(0.3, "crossChest"), k(0.45, "wide"), k(0.72, "wide"), k(1, "guard")], [b(0, crossed), b(0.32, crossed), b(0.46, spread), b(0.72, spread), b(1, guard)], [c(0), c(0.3, 0.2, -0.08), c(0.45, -0.05, 0.08), c(1)]),
  tempest: clip(1.7, [k(0, "crossChest"), k(0.14, "chamber"), k(0.26, "fling", "back"), k(0.4, "back", "fling"), k(0.54, "fling", "back"), k(0.66, "back", "fling"), k(0.78, "web"), k(0.88, "wide"), k(1, "guard")], [b(0, crossed), b(0.14, { ...tuck, lean: 0 }), b(0.3, { ...spread, yaw: 1.8, y: 0.3 }), b(0.55, { ...spread, yaw: 4.6, y: 0.5 }), b(0.75, { ...spread, yaw: 6.28, y: 0.35 }), b(0.86, { ...webBoth, yaw: 6.28 }), b(1, { ...guard, yaw: 6.28 })], [c(0), c(0.14, 0.25, -0.08), c(0.4, -0.35, -0.1, 0.16), c(0.66, -0.4, -0.12, -0.16), c(0.88, 0.1, 0), c(1)]),
  aegis: clip(1.2, [k(0, "crossChest"), k(0.25, "plant"), k(0.45, "upperLow"), k(0.65, "raise"), k(0.82, "raise"), k(1, "guard")], [b(0, crossed), b(0.28, smash), b(0.45, upLow), b(0.65, raised), b(0.82, raised), b(1, guard)], [c(0), c(0.26, 0.5, -0.35), c(0.66, -0.05, 0.2), c(1)]),
  downed: clip(1, [k(0, "brace"), k(0.3, "plant", "brace"), k(1, "plant", "brace")], [b(0, knees(0.5)), b(0.4, kneel), b(1, kneel)], [c(0), c(0.35, 0.8, -0.35, 0.12), c(1, 0.8, -0.3, 0.1)]),
} satisfies Record<string, Clip>;

export type ClipName = keyof typeof CLIPS;
export const isClip = (s: string): s is ClipName => Object.prototype.hasOwnProperty.call(CLIPS, s);

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Surrounding keys and the eased blend between them. */
export function span<T extends { at: number }>(keys: T[], u: number): [T, T, number] {
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1].at <= u) i++;
  const a = keys[i], z = keys[i + 1] ?? a;
  return [a, z, smooth(Math.max(0, Math.min(1, (u - a.at) / (z.at - a.at || 1))))];
}

const mix = (a: V3, z: V3, t: number): V3 => [a[0] + (z[0] - a[0]) * t, a[1] + (z[1] - a[1]) * t, a[2] + (z[2] - a[2]) * t];

/** First-person pose of one arm at progress `u`. */
export function sampleArm(name: ClipName, u: number, side: "r" | "l"): ArmPose {
  const [a, z, t] = span(CLIPS[name].arms, u);
  const p = P[a[side]] as ArmPose, q = P[z[side]] as ArmPose;
  return {
    wrist: mix(p.wrist, q.wrist, t), dir: mix(p.dir, q.dir, t), up: mix(p.up, q.up, t), elbow: mix(p.elbow, q.elbow, t),
    curls: p.curls.map((c, i) => mix(c, q.curls[i], t)), spread: p.spread + (q.spread - p.spread) * t,
  };
}

export function sampleCam(name: ClipName, u: number) {
  const [a, z, t] = span(CLIPS[name].cam, u);
  const at = (k: "dip" | "pitch" | "roll") => (a[k] ?? 0) + ((z[k] ?? 0) - (a[k] ?? 0)) * t;
  return { dip: at("dip"), pitch: at("pitch"), roll: at("roll") };
}
