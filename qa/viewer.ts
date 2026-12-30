// Studio viewer for QA screenshots: hero turntable, animation sheet, wardrobes, vehicles, first-person arms.
import * as THREE from "three";
import { HumanAnimator, type Anim } from "../src/game/character/animator";
import { Arms } from "../src/game/character/armRig";
import { civilianLook, CRIMINAL_LOOKS, heroGeometry, POLICE_LOOKS, skinned } from "../src/game/character/human";
import type { PoseName } from "../src/game/character/handPoses";
import { createSuitMaterial } from "../src/game/character/suitMaterial";
import { Person } from "../src/game/npc/person";
import { makeVehicle, VEHICLES, type VehicleType } from "../src/game/world/traffic";
import type { SuitId } from "../src/shared/protocol";

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.style.margin = "0";
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8d9bab);
scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x6b5a48, 1.5));
const sun = new THREE.DirectionalLight(0xfff1dd, 2.4);
sun.position.set(2, 3, 4);
scene.add(sun);
const rim = new THREE.DirectionalLight(0x99bbff, 1.4);
rim.position.set(-3, 2, -3);
scene.add(rim);
const stage = new THREE.Group();
scene.add(stage);
const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 200);

function hero(anim: Anim, turn: number, x = 0, y = 0, suit: SuitId = "tidewater", progress = 0.45) {
  const g = heroGeometry();
  const m = createSuitMaterial(suit);
  const b = skinned(g.body, m.material, 0);
  const v = new THREE.SkinnedMesh(g.visor, m.visor);
  v.bind(b.mesh.skeleton, b.mesh.bindMatrix);
  b.mesh.frustumCulled = v.frustumCulled = false;
  new HumanAnimator(b.bones, 0).update(0, anim, 1.2, { dist: 0.4, speed: 4, progress, hand: 1, lookYaw: 0 });
  const h = new THREE.Group();
  h.add(b.mesh, v);
  h.rotation.y = turn;
  h.position.set(x, y, 0);
  stage.add(h);
}

function frame(w: number, h: number, pos: number[], at: number[], fov = 30) {
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.fov = fov;
  camera.position.set(pos[0], pos[1], pos[2]);
  camera.lookAt(at[0], at[1], at[2]);
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
}

const shots: Record<string, () => void> = {
  turntable() {
    [0, Math.PI / 4, Math.PI / 2, Math.PI].forEach((a, i) => hero("idle", a, (i - 1.5) * 0.95));
    frame(1200, 700, [0, 1.05, 4.6], [0, 0.93, 0], 27);
  },
  closeup() {
    hero("idle", 0.35, -0.3);
    hero("idle", -1.25, 0.3);
    frame(1200, 700, [0, 1.55, 1.75], [0, 1.45, 0], 27);
  },
  suits() {
    (["tidewater", "nightshade", "solar", "verdant"] as SuitId[]).forEach((s, i) => hero("idle", 0.3, (i - 1.5) * 0.9, 0, s));
    frame(1200, 700, [0, 1.05, 4.6], [0, 0.93, 0], 27);
  },
  poses() {
    const list: Anim[] = ["walk", "run", "swing", "wall", "jump", "fall", "zip", "perch", "guard", "punchR", "kick", "dodge", "stagger", "down", "surrender", "arrested"];
    list.forEach((a, i) => hero(a, a === "walk" || a === "run" || a === "kick" ? 1.3 : 0.6, ((i % 8) - 3.5) * 1.25, i < 8 ? 2.35 : 0));
    frame(1500, 750, [0, 2.3, 12.4], [0, 2.1, 0], 25);
  },
  people() {
    const looks = [...Array.from({ length: 8 }, (_, i) => civilianLook(i)), ...POLICE_LOOKS, ...CRIMINAL_LOOKS];
    const anims: Anim[] = ["idle", "walk", "phone", "talk", "sit", "wave", "idle", "idle"];
    looks.forEach((l, i) => {
      const p = new Person(l);
      p.animate(0.016, i < 8 ? anims[i] : i < 11 ? "idle" : "guard", 1, { seed: i, lookYaw: 0 }, 2);
      p.group.position.set(((i % 8) - 3.5) * 0.9, i < 8 ? 2.1 : 0, 0);
      p.group.rotation.y = 0.2;
      stage.add(p.group);
    });
    frame(1500, 850, [0, 2.3, 9.6], [0, 1.95, 0], 26);
  },
  faces() {
    [civilianLook(0), civilianLook(3), POLICE_LOOKS[0], CRIMINAL_LOOKS[0]].forEach((l, i) => {
      const p = new Person(l);
      p.animate(0.016, "idle", 1, { lookYaw: 0 }, 1);
      p.group.position.set((i - 1.5) * 0.55, 1.6 - 1.68 * (l.variant >= 4 ? 0.93 : 1), 0);
      stage.add(p.group);
    });
    frame(1200, 450, [0, 1.6, 2.2], [0, 1.52, 0], 24);
  },
  vehicles() {
    (Object.keys(VEHICLES) as VehicleType[]).forEach((t, i) => {
      const v = makeVehicle(t, t === "taxi" ? 0xf2b705 : t === "sedan" ? 0x8a1c1c : t === "bus" ? 0x2a7f86 : 0xe8e8e4);
      v.group.position.set((i % 4) * 7.2 - 11, i < 4 ? 0 : 0, i < 4 ? -4 : 3);
      v.group.rotation.y = -0.5;
      stage.add(v.group);
    });
    const p = new Person(civilianLook(1));
    p.group.position.set(12, 0, 3.5);
    stage.add(p.group);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 30).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x3a3c40 }));
    stage.add(floor);
    frame(1500, 750, [2, 9, 27], [0, 0.5, 0], 36);
  },
};

function arms(pose: PoseName) {
  const a = new Arms("tidewater");
  a.override = pose;
  const zero = new THREE.Vector2();
  a.update(1, { state: "idle", time: 0, speed: 0, bob: 0, swingHand: 1, anchorDir: null, castL: 0, castR: 0, punch: 0, punchHand: 1, trick: 0, interact: 0, landing: 0, released: 0, wall: null, lookVel: zero }, 16 / 9);
  stage.add(a.group);
  camera.near = 0.01;
  frame(960, 540, [0, 0, 0], [0, 0, -1], 66);
}

Object.assign(window, {
  shot(name: string) {
    stage.clear();
    if (name.startsWith("arms-")) arms(name.slice(5) as PoseName);
    else shots[name]();
  },
});
document.title = "ready";
