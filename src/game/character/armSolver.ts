import * as THREE from "three";
import { FOREARM_LEN } from "./handGeometry";

export const MAX_WRIST_BEND = 0.6; // radians between forearm axis and hand axis
export const MAX_FOREARM_TWIST = 1.55;
export const TWIST_A = 0.4;
export const TWIST_B = 0.35;

export interface ArmSolution {
  root: THREE.Vector3; // elbow position
  rootQuat: THREE.Quaternion;
  twistA: THREE.Quaternion;
  twistB: THREE.Quaternion;
  hand: THREE.Quaternion;
  bend: number;
  twist: number;
}

export const createSolution = (): ArmSolution => ({
  root: new THREE.Vector3(),
  rootQuat: new THREE.Quaternion(),
  twistA: new THREE.Quaternion(),
  twistB: new THREE.Quaternion(),
  hand: new THREE.Quaternion(),
  bend: 0,
  twist: 0,
});

const FWD = new THREE.Vector3(0, 0, -1);
const m = new THREE.Matrix4();
const x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3();
const f = new THREE.Vector3(), hf = new THREE.Vector3(), ax = new THREE.Vector3(), hu = new THREE.Vector3();
const q = new THREE.Quaternion(), rel = new THREE.Quaternion(), t = new THREE.Quaternion(), tinv = new THREE.Quaternion(), s = new THREE.Quaternion();
const identity = new THREE.Quaternion();

/** Orientation whose -Z is `fwd` and +Y is as close to `up` as possible. */
export function basisQuat(fwd: THREE.Vector3, up: THREE.Vector3, out: THREE.Quaternion) {
  z.copy(fwd).normalize().negate();
  y.copy(up).addScaledVector(z, -up.dot(z));
  if (y.lengthSq() < 1e-6) y.set(1, 0, 0).addScaledVector(z, -z.x);
  y.normalize();
  x.crossVectors(y, z);
  return out.setFromRotationMatrix(m.makeBasis(x, y, z));
}

const scaleAngle = (quat: THREE.Quaternion, k: number, out: THREE.Quaternion) => {
  let angle = 2 * Math.atan2(quat.z * -1, quat.w);
  if (angle > Math.PI) angle -= Math.PI * 2;
  if (angle < -Math.PI) angle += Math.PI * 2;
  return out.setFromAxisAngle(FWD, angle * k);
};

/**
 * Place the wrist at `wrist` with orientation `handQuat`, choosing an elbow near `elbowHint`
 * such that the wrist never bends more than MAX_WRIST_BEND.
 */
export function solveArm(
  wrist: THREE.Vector3,
  handQuat: THREE.Quaternion,
  elbowHint: THREE.Vector3,
  upHint: THREE.Vector3,
  out: ArmSolution,
) {
  hf.copy(FWD).applyQuaternion(handQuat);
  f.subVectors(wrist, elbowHint).normalize();
  let bend = hf.angleTo(f);
  if (bend > MAX_WRIST_BEND) {
    ax.crossVectors(hf, f);
    if (ax.lengthSq() < 1e-8) ax.set(1, 0, 0).cross(hf);
    ax.normalize();
    f.copy(hf).applyAxisAngle(ax, MAX_WRIST_BEND);
    bend = MAX_WRIST_BEND;
  }
  // forearm roll: blend the hint with the back of the hand so twist stays moderate
  hu.set(0, 1, 0).applyQuaternion(handQuat).multiplyScalar(0.5).add(upHint);
  basisQuat(f, hu, out.rootQuat);

  rel.copy(out.rootQuat).invert().multiply(handQuat);
  let twist = 2 * Math.atan2(-rel.z, rel.w);
  if (twist > Math.PI) twist -= Math.PI * 2;
  if (twist < -Math.PI) twist += Math.PI * 2;
  if (Math.abs(twist) > MAX_FOREARM_TWIST) {
    const excess = twist - Math.sign(twist) * MAX_FOREARM_TWIST;
    out.rootQuat.multiply(q.setFromAxisAngle(FWD, excess));
    rel.copy(out.rootQuat).invert().multiply(handQuat);
    twist = Math.sign(twist) * MAX_FOREARM_TWIST;
  }
  // swing-twist: rel = swing * twist
  t.set(0, 0, rel.z, rel.w);
  if (t.lengthSq() < 1e-8) t.copy(identity);
  t.normalize();
  tinv.copy(t).invert();
  s.copy(rel).multiply(tinv);

  scaleAngle(t, TWIST_A, out.twistA);
  scaleAngle(t, TWIST_B, out.twistB);
  scaleAngle(t, TWIST_A + TWIST_B, q).invert();
  out.hand.copy(q).multiply(s).multiply(t);
  out.root.copy(wrist).addScaledVector(f, -FOREARM_LEN);
  out.bend = bend;
  out.twist = twist;
  return out;
}
