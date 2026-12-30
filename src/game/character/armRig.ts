import * as THREE from "three";
import type { MoveState, SuitId } from "@/shared/protocol";
import { sampleArm, type ClipName } from "./actions";
import { handFrame } from "./animator";
import { BONE, heroArmGeometry, skinned, variantInfo } from "./human";
import { POSES, type ArmPose, type PoseName, type V3 } from "./handPoses";
import { applySuit, createSuitMaterial, type SuitUniforms } from "./suitMaterial";

/** Same safety limit the original solver used: the glove can never fold back over the forearm. */
export const MAX_WRIST_BEND = 1.15;

const basis = (dir: THREE.Vector3, up: THREE.Vector3, out: THREE.Quaternion) => {
  const x = bx.copy(dir).normalize();
  const y = by.copy(up).addScaledVector(x, -up.dot(x));
  if (y.lengthSq() < 1e-6) y.set(0, 1, 0).addScaledVector(x, -x.y);
  y.normalize();
  return out.setFromRotationMatrix(bm.makeBasis(x, y, bz.crossVectors(x, y)));
};
const bx = new THREE.Vector3(), by = new THREE.Vector3(), bz = new THREE.Vector3(), bm = new THREE.Matrix4();

/**
 * Two-bone IK for the hero's own arm. Everything is solved in model space (+Z forward);
 * pose targets arrive in camera space and are rotated half a turn about Y.
 */
export class Arm {
  readonly group = new THREE.Group();
  readonly bones: THREE.Bone[];
  readonly mesh: THREE.SkinnedMesh;
  readonly uniforms: SuitUniforms;
  readonly emitter = new THREE.Object3D();
  /** last solved values, in camera space, for tests and debugging */
  readonly solved = { shoulder: new THREE.Vector3(), elbow: new THREE.Vector3(), wrist: new THREE.Vector3(), bend: 0, l1: 0, l2: 0 };
  private wrist = new THREE.Vector3();
  private handQ = new THREE.Quaternion();
  private elbow = new THREE.Vector3();
  private curls: number[] = new Array(15).fill(0.3);
  private frame: ReturnType<typeof handFrame>;
  private restUpper = new THREE.Quaternion();
  private restFore = new THREE.Quaternion();
  private restHand = new THREE.Quaternion();
  private clavicle: THREE.Vector3;
  private tq = new THREE.Quaternion();
  private q1 = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();
  private v1 = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private up = new THREE.Vector3();
  private initialised = false;
  private suffix: "l" | "r";

  constructor(readonly side: 1 | -1, suit: SuitId) {
    this.suffix = side === -1 ? "l" : "r";
    const { material, uniforms } = createSuitMaterial(suit);
    this.uniforms = uniforms;
    const built = skinned(heroArmGeometry(this.suffix), material, 0);
    this.bones = built.bones;
    this.mesh = built.mesh;
    this.mesh.frustumCulled = false;
    this.group.rotation.y = Math.PI;
    this.group.add(this.mesh);
    const heads = variantInfo(0).heads;
    const at = (n: string) => new THREE.Vector3(...(heads[BONE[`${n}_${this.suffix}`]] as unknown as [number, number, number]));
    const s = at("upperarm"), e = at("lowerarm"), w = at("hand");
    this.clavicle = at("clavicle");
    this.solved.l1 = e.distanceTo(s);
    this.solved.l2 = w.distanceTo(e);
    this.frame = handFrame(0, this.suffix);
    basis(e.clone().sub(s), new THREE.Vector3(0, 0, -1), this.restUpper).invert();
    basis(w.clone().sub(e), this.frame.dorsal, this.restFore).invert();
    basis(this.frame.dir, this.frame.dorsal, this.restHand).invert();
    this.buildEmitter();
  }

  /** Wrist-mounted line emitter on the inner wrist. */
  private buildEmitter() {
    const metal = new THREE.MeshStandardMaterial({ color: 0x20252c, roughness: 0.32, metalness: 0.85 });
    const trim = new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.25, metalness: 0.9 });
    const palm = this.frame.dorsal.clone().negate();
    const g = new THREE.Group();
    const pod = new THREE.Mesh(new THREE.CapsuleGeometry(0.008, 0.028, 4, 10), metal);
    pod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), this.frame.dir);
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0042, 0.012, 12), trim);
    nozzle.quaternion.copy(pod.quaternion);
    nozzle.position.copy(this.frame.dir).multiplyScalar(0.024);
    g.add(pod, nozzle);
    g.position.copy(palm).multiplyScalar(0.031).addScaledVector(this.frame.dir, -0.012);
    this.emitter.position.copy(g.position).addScaledVector(this.frame.dir, 0.034);
    this.bones[BONE[`hand_${this.suffix}`]].add(g, this.emitter);
  }

  setSuit(id: SuitId) {
    applySuit(this.uniforms, id);
  }

  /** Damp toward a pose (already mirrored for this arm) and solve the arm. */
  update(dt: number, pose: ArmPose, rate: number, aspectScale = 1) {
    const k = this.initialised ? 1 - Math.exp(-rate * dt) : 1;
    this.initialised = true;
    const s = this.side;
    this.v1.set(pose.wrist[0] * s * aspectScale, pose.wrist[1], pose.wrist[2]);
    this.wrist.lerp(this.v1, k);
    this.v1.set(pose.elbow[0] * s * aspectScale, pose.elbow[1], pose.elbow[2]);
    this.elbow.lerp(this.v1, k);
    basis(this.v1.set(pose.dir[0] * s, pose.dir[1], pose.dir[2]), this.v2.set(pose.up[0] * s, pose.up[1], pose.up[2]), this.tq);
    this.handQ.slerp(this.tq, k);
    const kf = 1 - Math.exp(-16 * dt);
    for (let i = 0; i < 15; i++) this.curls[i] += (pose.curls[Math.floor(i / 3)][i % 3] - this.curls[i]) * kf;

    const { l1, l2 } = this.solved;
    const W = this.solved.wrist.copy(this.wrist);
    const S = this.solved.shoulder.set(s * 0.21, -0.27, 0.05);
    // the shoulder is off screen, so it may slide to keep the wrist exactly on target
    const toW = this.v1.copy(W).sub(S);
    let d = toW.length();
    const maxD = (l1 + l2) * 0.985, minD = (l1 + l2) * 0.62;
    if (d > maxD || d < minD) {
      const want = d > maxD ? maxD : minD;
      S.copy(W).addScaledVector(toW, -want / d);
      d = want;
    }
    const axis = this.v1.copy(W).sub(S).normalize();
    const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
    const pole = this.v2.copy(this.elbow).sub(S);
    pole.addScaledVector(axis, -pole.dot(axis)).normalize();
    const E = this.solved.elbow.copy(S).addScaledVector(axis, a).addScaledVector(pole, h);

    // hand frame in camera space, with the wrist bend clamped toward the forearm
    const fore = this.v1.copy(W).sub(E).normalize();
    basis(this.dir.copy(fore), this.up.set(0, 1, 0), this.q1);
    this.dir.set(1, 0, 0).applyQuaternion(this.handQ);
    this.up.set(0, 1, 0).applyQuaternion(this.handQ);
    const bend = fore.angleTo(this.dir);
    if (bend > MAX_WRIST_BEND) {
      this.q1.setFromUnitVectors(this.dir, fore);
      this.q2.identity().slerp(this.q1, (bend - MAX_WRIST_BEND) / bend);
      this.dir.applyQuaternion(this.q2);
      this.up.applyQuaternion(this.q2);
    }
    this.solved.bend = Math.min(bend, MAX_WRIST_BEND);

    // camera -> model space
    const m = (v: THREE.Vector3) => v.set(-v.x, v.y, -v.z);
    const Sm = m(S.clone()), Em = m(E.clone()), Wm = m(W.clone());
    const dirM = m(this.dir.clone()), upM = m(this.up.clone());
    const qu = basis(this.v1.copy(Em).sub(Sm), this.v2.set(-0.4 * s, -0.5, -0.75), this.q1).multiply(this.restUpper).clone();
    // forearm roll follows the back of the hand, so the wrist never candy-wraps
    const qf = basis(this.v1.copy(Wm).sub(Em), upM, this.q1).multiply(this.restFore).clone();
    const qh = basis(dirM, upM, this.q1).multiply(this.restHand).clone();
    const b = this.bones;
    b[BONE[`upperarm_${this.suffix}`]].position.copy(Sm).sub(this.clavicle);
    b[BONE[`upperarm_${this.suffix}`]].quaternion.copy(qu);
    b[BONE[`lowerarm_${this.suffix}`]].quaternion.copy(qu).invert().multiply(qf);
    b[BONE[`hand_${this.suffix}`]].quaternion.copy(qf).invert().multiply(qh);
    this.frame.fingers.forEach((f, i) => {
      for (let j = 0; j < 3; j++) b[BONE[`${f.name}_0${j + 1}_${this.suffix}`]].quaternion.setFromAxisAngle(f.axis, this.curls[i * 3 + j] * (i === 0 ? 0.7 : 1));
    });
  }
}

export interface ArmsState {
  state: MoveState;
  time: number;
  speed: number;
  bob: number;
  swingHand: 0 | 1; // 0 = left
  anchorDir: THREE.Vector3 | null; // camera space
  castL: number; // seconds remaining of cast gesture
  castR: number;
  punch: number;
  punchHand: 0 | 1;
  /** remaining time of a heavy two-handed strike */
  heavy?: number;
  /** suspects close by: keep the fists up */
  ready?: boolean;
  trick: number;
  interact: number;
  landing: number;
  released: number;
  /** a running keyframed action and its progress */
  clip?: { name: ClipName; u: number } | null;
  /** wall contact targets in camera space, [left, right] */
  wall: { pos: THREE.Vector3; dir: THREE.Vector3; up: THREE.Vector3 }[] | null;
  lookVel: { x: number; y: number };
}

const clonePose = (p: ArmPose): ArmPose => ({
  wrist: [...p.wrist], dir: [...p.dir], up: [...p.up], elbow: [...p.elbow],
  curls: p.curls.map((c) => [...c] as V3), spread: p.spread,
});

export class Arms {
  readonly group = new THREE.Group();
  readonly left: Arm;
  readonly right: Arm;
  /** QA hook: force both arms into one pose */
  override: PoseName | null = null;
  private sway = new THREE.Vector2();

  constructor(suit: SuitId) {
    this.left = new Arm(-1, suit);
    this.right = new Arm(1, suit);
    this.group.add(this.left.group, this.right.group);
  }

  setSuit(id: SuitId) {
    this.left.setSuit(id);
    this.right.setSuit(id);
  }

  update(dt: number, s: ArmsState, aspect: number) {
    const aspectScale = Math.max(0.55, Math.min(1.12, aspect / 1.7));
    for (const arm of [this.left, this.right]) {
      const idx = arm.side === -1 ? 0 : 1;
      let name: PoseName = "idle";
      let rate = 11;
      if (s.state === "walk") name = "walk";
      else if (s.state === "sprint") name = "sprint";
      else if (s.state === "jump") name = "jump";
      else if (s.state === "fall") name = "fall";
      else if (s.state === "swing") name = idx === s.swingHand ? "swingHold" : "swingFree";
      else if (s.state === "wall" || s.state === "wallrun") name = "wall";
      else if (s.state === "zip") name = "zip";
      else if (s.state === "perch") name = "perch";
      if (s.ready && (name === "idle" || name === "walk" || name === "sprint")) name = "guard";
      if (s.released > 0) name = "release";
      if (s.landing > 0) { name = "land"; rate = 16; }
      if (s.trick > 0) name = "trick";
      if (s.interact > 0 && idx === 1 && name !== "wall") name = "interact";
      const casting = idx === 0 ? s.castL : s.castR;
      if (casting > 0) { name = s.castL > 0 && s.castR > 0 ? "castBoth" : "cast"; rate = 22; }
      if (s.punch > 0) { name = idx === s.punchHand ? "punch" : "guard"; rate = 24; }
      if ((s.heavy ?? 0) > 0) { name = s.heavy! > 0.3 ? "windup" : "slam"; rate = 24; }
      if (this.override) name = this.override;

      if (s.clip && !this.override) rate = 28;
      const p = s.clip && !this.override ? sampleArm(s.clip.name, s.clip.u, arm.side === 1 ? "r" : "l") : clonePose(POSES[name]);
      if (s.clip && !this.override) name = "idle";
      const t = s.time;
      const ph = arm.side === 1 ? 0 : Math.PI;
      // breathing and locomotion cycles
      p.wrist[1] += Math.sin(t * 1.7 + ph * 0.3) * 0.0035;
      if (name === "walk") {
        p.wrist[2] += Math.sin(s.bob + ph) * 0.028;
        p.wrist[1] += Math.abs(Math.cos(s.bob)) * 0.012;
      } else if (name === "sprint") {
        const c = Math.sin(s.bob + ph);
        p.wrist[2] += c * 0.085;
        p.wrist[1] += c * 0.055;
        p.elbow[2] += c * 0.07;
      } else if (name === "fall") {
        p.wrist[0] += Math.sin(t * 9 + ph) * 0.006;
        p.wrist[1] += Math.cos(t * 11 + ph) * 0.007;
      } else if (name === "swingHold" && s.anchorDir) {
        // reach along the line, kept inside the view
        const a = s.anchorDir;
        p.wrist[0] += Math.max(-0.07, Math.min(0.07, a.x * arm.side * 0.09));
        p.wrist[1] += Math.max(-0.1, Math.min(0.05, a.y * 0.07 - 0.02));
        const forward = Math.max(0.35, -a.z);
        const d = new THREE.Vector3(a.x * arm.side, a.y, -forward).normalize();
        p.dir = [d.x * 0.6 - 0.06, d.y * 0.6 + 0.28, d.z * 0.6 - 0.35];
        p.wrist[1] += Math.sin(t * 3.1) * 0.006;
      } else if (name === "wall" && s.wall && !this.override) {
        const w = s.wall[idx];
        // contact targets arrive in camera space; store un-mirrored for Arm.update
        p.wrist = [(w.pos.x * arm.side) / aspectScale, w.pos.y, w.pos.z];
        p.dir = [w.dir.x * arm.side, w.dir.y, w.dir.z];
        p.up = [w.up.x * arm.side, w.up.y, w.up.z];
        p.elbow = [p.wrist[0] + 0.12, p.wrist[1] - 0.3, p.wrist[2] + 0.2];
        rate = 20;
      }
      // weapon-style inertia when the view turns
      this.sway.x += (s.lookVel.x - this.sway.x) * Math.min(1, dt * 5);
      this.sway.y += (s.lookVel.y - this.sway.y) * Math.min(1, dt * 5);
      if (name !== "wall") {
        p.wrist[0] += Math.max(-0.02, Math.min(0.02, this.sway.x * 0.004)) * arm.side;
        p.wrist[1] += Math.max(-0.02, Math.min(0.02, -this.sway.y * 0.004));
      }
      arm.update(dt, p, rate, aspectScale);
    }
  }
}
