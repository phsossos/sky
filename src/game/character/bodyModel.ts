/** The hero seen from outside: main menu and other players in multiplayer. */
import * as THREE from "three";
import type { MoveState, SuitId } from "@/shared/protocol";
import { CLIPS, isClip } from "./actions";
import { HumanAnimator, type Anim } from "./animator";
import { heroGeometry, skinned } from "./human";
import { applySuit, createSuitMaterial, type SuitUniforms } from "./suitMaterial";

const ANIM: Record<MoveState, Anim> = {
  idle: "idle", walk: "walk", sprint: "run", jump: "jump", fall: "fall", swing: "swing",
  wall: "wall", wallrun: "wall", zip: "zip", punch: "punchR", trick: "trick", perch: "perch",
  // every clip-driven state uses the clip of the same name
  ...(Object.fromEntries(Object.keys(CLIPS).map((k) => [k, k])) as Record<keyof typeof CLIPS, Anim>),
};

export class HeroBody {
  readonly group = new THREE.Group();
  private uniforms: SuitUniforms;
  private animator: HumanAnimator;
  private dist = 0;
  private attackStart = -1;
  private stateStart = 0;
  private last: Anim = "idle";
  private lastT = 0;
  /** set by combat messages: a short one-shot animation that overrides movement */
  action: { anim: Anim; until: number; length: number } | null = null;

  constructor(suit: SuitId) {
    const geo = heroGeometry();
    const { material, visor, uniforms } = createSuitMaterial(suit);
    this.uniforms = uniforms;
    const body = skinned(geo.body, material, 0);
    const lens = new THREE.SkinnedMesh(geo.visor, visor);
    lens.bind(body.mesh.skeleton, body.mesh.bindMatrix);
    body.mesh.castShadow = body.mesh.receiveShadow = true;
    body.mesh.frustumCulled = lens.frustumCulled = false;
    this.animator = new HumanAnimator(body.bones, 0);
    // the game's yaw 0 looks down -Z; the model is authored facing +Z
    const turn = new THREE.Group();
    turn.rotation.y = Math.PI;
    turn.add(body.mesh, lens);
    this.group.add(turn);
    this.animator.update(0, "idle", 0);
  }

  setSuit(id: SuitId) {
    applySuit(this.uniforms, id);
  }

  animate(dt: number, state: MoveState | "menu", time: number, speed: number, hand: 0 | 1 = 1) {
    let anim: Anim = state === "menu" ? "perch" : ANIM[state];
    const act = this.action && time < this.action.until ? this.action : null;
    if (act) anim = act.anim;
    if (anim !== this.last) { this.last = anim; this.stateStart = time; }
    if (act && this.attackStart !== act.until) this.attackStart = act.until;
    this.dist += speed * dt * (speed > 8 ? 0.62 : 1);
    this.lastT = time;
    const progress = act ? 1 - (act.until - time) / act.length : isClip(anim) ? Math.min(1, (time - this.stateStart) / CLIPS[anim].dur) : anim === "trick" ? Math.min(1, (time - this.stateStart) / 0.75) : anim === "punchR" ? ((time - this.stateStart) / 0.32) % 1 : 0;
    this.animator.update(dt, anim, this.lastT, { dist: this.dist, speed, hand, progress, seed: 1 });
  }
}
