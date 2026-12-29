import * as THREE from "three";
import type { MoveState, SuitId } from "@/shared/protocol";
import { basisQuat, createSolution, solveArm } from "./armSolver";
import { buildHandGeometry, fingerLayout, handBones, type HandGeometry, type V3 } from "./handGeometry";
import { POSES, type ArmPose, type PoseName } from "./handPoses";
import { applySuit, createSuitMaterial, type SuitUniforms } from "./suitMaterial";

export function toBufferGeometry(g: HandGeometry) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(g.positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(g.normals, 3));
  geo.setAttribute("patternPos", new THREE.BufferAttribute(g.patternPos, 3));
  geo.setAttribute("patternNormal", new THREE.BufferAttribute(g.patternNormal, 3));
  geo.setAttribute("region", new THREE.BufferAttribute(g.region, 2));
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(g.skinIndex, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(g.skinWeight, 4));
  geo.setIndex(new THREE.BufferAttribute(g.indices, 1));
  return geo;
}

/** One skinned arm: 19 bones, pose targets are damped every frame so nothing can snap. */
export class Arm {
  readonly group = new THREE.Group();
  readonly bones: THREE.Bone[] = [];
  readonly mesh: THREE.SkinnedMesh;
  readonly uniforms: SuitUniforms;
  readonly emitter = new THREE.Object3D();
  private wrist = new THREE.Vector3();
  private handQ = new THREE.Quaternion();
  private elbow = new THREE.Vector3();
  private curls: number[] = new Array(15).fill(0.3);
  private spread = 0;
  private solution = createSolution();
  private curlAxes: THREE.Vector3[] = [];
  private tq = new THREE.Quaternion();
  private sq = new THREE.Quaternion();
  private v1 = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private initialised = false;

  constructor(readonly side: 1 | -1, suit: SuitId, cell?: number) {
    const geo = toBufferGeometry(buildHandGeometry(side, cell));
    const { material, uniforms } = createSuitMaterial(suit);
    this.uniforms = uniforms;
    const defs = handBones(side);
    for (const d of defs) {
      const b = new THREE.Bone();
      b.name = d.name;
      const p = d.parent >= 0 ? defs[d.parent].pos : [0, 0, 0];
      b.position.set(d.pos[0] - p[0], d.pos[1] - p[1], d.pos[2] - p[2]);
      if (d.parent >= 0) this.bones[d.parent].add(b);
      this.bones.push(b);
    }
    this.mesh = new THREE.SkinnedMesh(geo, material);
    this.mesh.add(this.bones[0]);
    this.mesh.updateMatrixWorld(true);
    this.mesh.bind(new THREE.Skeleton(this.bones));
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);

    fingerLayout(side).forEach((f, i) => {
      const dir = new THREE.Vector3(...f.dir);
      const toward = i === 0 ? new THREE.Vector3(0.62 * side, -0.78, -0.05) : new THREE.Vector3(0, -1, 0);
      this.curlAxes.push(new THREE.Vector3().crossVectors(dir, toward).normalize());
    });

    this.buildEmitter(side);
  }

  /** Wrist-mounted line emitter: strap plus a low-profile nozzle on the inner wrist. */
  private buildEmitter(side: 1 | -1) {
    const metal = new THREE.MeshStandardMaterial({ color: 0x20252c, roughness: 0.32, metalness: 0.85 });
    const trim = new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.25, metalness: 0.9 });
    const g = new THREE.Group();
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.0289, 0.0024, 10, 48), metal);
    strap.scale.set(1.02, 0.775, 1.8);
    g.add(strap);
    const shape = new THREE.Shape();
    shape.moveTo(-0.011, 0.016);
    shape.quadraticCurveTo(0, 0.022, 0.011, 0.016);
    shape.lineTo(0.007, -0.018);
    shape.quadraticCurveTo(0, -0.023, -0.007, -0.018);
    shape.closePath();
    const pod = new THREE.Mesh(
      new THREE.ExtrudeGeometry(shape, { depth: 0.006, bevelThickness: 0.0025, bevelSize: 0.0022, bevelSegments: 3 }),
      metal,
    );
    pod.rotation.x = Math.PI / 2;
    pod.position.set(0, -0.021, 0.012);
    g.add(pod);
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0046, 0.012, 16), trim);
    nozzle.rotation.x = -Math.PI / 2;
    nozzle.position.set(0, -0.0262, -0.011);
    g.add(nozzle);
    g.position.set(0, 0, 0.006);
    this.emitter.position.set(0.001 * side, -0.027, -0.016);
    // wrist = hand bone, so the device follows the glove exactly
    this.bones[3].add(g, this.emitter);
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
    basisQuat(this.v1.set(pose.dir[0] * s, pose.dir[1], pose.dir[2]), this.v2.set(pose.up[0] * s, pose.up[1], pose.up[2]), this.tq);
    this.handQ.slerp(this.tq, k);
    this.v1.set(pose.elbow[0] * s * aspectScale, pose.elbow[1], pose.elbow[2]);
    this.elbow.lerp(this.v1, k);
    const kf = 1 - Math.exp(-16 * dt);
    for (let i = 0; i < 15; i++) this.curls[i] += (pose.curls[Math.floor(i / 3)][i % 3] - this.curls[i]) * kf;
    this.spread += (pose.spread - this.spread) * kf;

    const sol = solveArm(this.wrist, this.handQ, this.elbow, this.v2.set(0.45 * s, 0.9, 0.1), this.solution);
    this.bones[0].position.copy(sol.root);
    this.bones[0].quaternion.copy(sol.rootQuat);
    this.bones[1].quaternion.copy(sol.twistA);
    this.bones[2].quaternion.copy(sol.twistB);
    this.bones[3].quaternion.copy(sol.hand);
    for (let f = 0; f < 5; f++) {
      // fan fingers apart about the dorsal axis (negative yaw moves a finger toward +x)
      const fan = f === 0 ? 0.28 : (f - 2.5) * 0.085;
      this.sq.setFromAxisAngle(this.v1.set(0, 1, 0), (f === 0 ? 1 : -1) * fan * this.spread * s);
      for (let j = 0; j < 3; j++) {
        const bone = this.bones[4 + f * 3 + j];
        bone.quaternion.setFromAxisAngle(this.curlAxes[f], this.curls[f * 3 + j]);
        if (j === 0) bone.quaternion.premultiply(this.sq);
      }
    }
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
  trick: number;
  interact: number;
  landing: number;
  released: number;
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
      if (s.released > 0) name = "release";
      if (s.landing > 0) { name = "land"; rate = 16; }
      if (s.trick > 0) name = "trick";
      if (s.interact > 0 && idx === 1 && name !== "wall") name = "interact";
      const casting = idx === 0 ? s.castL : s.castR;
      if (casting > 0) { name = s.castL > 0 && s.castR > 0 ? "castBoth" : "cast"; rate = 22; }
      if (s.punch > 0) { name = idx === s.punchHand ? "punch" : "guard"; rate = 24; }
      if (this.override) name = this.override;

      const p = clonePose(POSES[name]);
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
