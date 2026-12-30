import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { HumanAnimator, type Anim } from "../src/game/character/animator";
import { Arms, MAX_WRIST_BEND } from "../src/game/character/armRig";
import { BONE, BONE_NAMES, civilianLook, createRig, CRIMINAL_LOOKS, heroArmGeometry, heroGeometry, humanData, lookGeometry, POLICE_LOOKS, VARIANT_NAMES, variantInfo } from "../src/game/character/human";
import { POSES, type PoseName } from "../src/game/character/handPoses";

const finite = (a: ArrayLike<number>) => Array.from(a).every(Number.isFinite);

test("human base: humanoid skeleton with five three-jointed fingers per hand and valid skinning", () => {
  for (const side of ["l", "r"]) for (const f of ["thumb", "index", "middle", "ring", "pinky"]) for (const j of [1, 2, 3]) assert.ok(`${f}_0${j}_${side}` in BONE);
  const d = humanData();
  for (let v = 0; v < d.skinWeight.length / 4; v++) {
    const sum = d.skinWeight[v * 4] + d.skinWeight[v * 4 + 1] + d.skinWeight[v * 4 + 2] + d.skinWeight[v * 4 + 3];
    assert.ok(Math.abs(sum - 1) < 1e-3);
    for (let k = 0; k < 4; k++) assert.ok(d.skinIndex[v * 4 + k] < BONE_NAMES.length);
  }
});

test("body variants have believable human proportions", () => {
  VARIANT_NAMES.forEach((_, i) => {
    const v = variantInfo(i);
    const y = (b: string) => v.heads[BONE[b]][1];
    assert.ok(v.height >= 1.6 && v.height <= 1.9);
    assert.ok(y("head") > y("neck_01") && y("neck_01") > y("spine_02") && y("pelvis") > y("calf_l") && y("calf_l") > y("foot_l"));
    const leg = y("thigh_l") / v.height;
    assert.ok(leg > 0.44 && leg < 0.58, `leg ratio ${leg}`);
  });
});

test("hero, arms and every wardrobe build finite geometry with all LODs", () => {
  const hero = heroGeometry();
  assert.ok(finite(hero.body.getAttribute("position").array) && finite(hero.visor.getAttribute("position").array));
  for (const side of ["l", "r"] as const) assert.ok(heroArmGeometry(side).index!.count > 3000, "arm cut from the hero mesh");
  for (const look of [...Array.from({ length: 8 }, (_, i) => civilianLook(i)), ...POLICE_LOOKS, ...CRIMINAL_LOOKS]) {
    const lods = lookGeometry(look);
    assert.equal(lods.length, 3);
    assert.ok(lods[0].index!.count > lods[1].index!.count && lods[1].index!.count > lods[2].index!.count);
    assert.ok(finite(lods[0].getAttribute("position").array));
  }
});

test("every body animation yields finite, unit bone rotations", () => {
  const bones = createRig(0);
  const anim = new HumanAnimator(bones, 0);
  const all: Anim[] = ["idle", "walk", "run", "talk", "phone", "sit", "wave", "react", "look", "flee", "steal", "guard", "windup", "punchL", "punchR", "kick", "dodge", "stagger", "down", "surrender", "webbed", "arrested", "arrest", "swing", "wall", "jump", "fall", "land", "zip", "trick", "perch"];
  for (const a of all) for (let i = 0; i < 10; i++) {
    anim.update(0.1, a, i * 0.37, { dist: i * 0.4, speed: 4, progress: i / 9, hand: (i % 2) as 0 | 1 });
    for (const b of bones) assert.ok(finite(b.quaternion.toArray()) && Math.abs(b.quaternion.length() - 1) < 1e-3, `${a} ${b.name}`);
  }
});

// DOM-free: the suit material only compiles shaders inside a WebGL renderer
test("first-person arms keep the wrist attached and inside anatomical bend in every pose", () => {
  const arms = new Arms("tidewater");
  const look = new THREE.Vector2();
  for (const name of Object.keys(POSES) as PoseName[]) {
    arms.override = name;
    for (let i = 0; i < 30; i++) arms.update(0.1, { state: "idle", time: 0, speed: 0, bob: 0, swingHand: 1, anchorDir: null, castL: 0, castR: 0, punch: 0, punchHand: 1, trick: 0, interact: 0, landing: 0, released: 0, wall: null, lookVel: look }, 16 / 9);
    arms.group.updateMatrixWorld(true);
    for (const arm of [arms.left, arms.right]) {
      const hand = arm.bones[BONE[arm.side === -1 ? "hand_l" : "hand_r"]].getWorldPosition(new THREE.Vector3());
      assert.ok(hand.distanceTo(arm.solved.wrist) < 1e-3, `${name}: hand detached by ${hand.distanceTo(arm.solved.wrist)}`);
      const elbow = arm.bones[BONE[arm.side === -1 ? "lowerarm_l" : "lowerarm_r"]].getWorldPosition(new THREE.Vector3());
      assert.ok(elbow.distanceTo(arm.solved.elbow) < 1e-3, `${name}: elbow`);
      assert.ok(arm.solved.bend <= MAX_WRIST_BEND + 1e-6);
      assert.ok(Math.sign(hand.x) === arm.side, `${name}: hands stay on their own side`);
    }
  }
});
