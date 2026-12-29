/** Dev-only hand inspection page: renders the arm rig in every pose from several angles. */
import * as THREE from "three";
import { Arms } from "../src/game/character/armRig";
import { POSES, type PoseName } from "../src/game/character/handPoses";

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(1280, 720);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.style.margin = "0";
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8ea8c0);
scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x55493c, 1.5));
const sun = new THREE.DirectionalLight(0xfff0d8, 2.4);
sun.position.set(2, 3, 1);
scene.add(sun);
const fill = new THREE.DirectionalLight(0xbfd4ff, 0.9);
fill.position.set(-1, -2, -0.5);
scene.add(fill);
const arms = new Arms("tidewater");
scene.add(arms.group);
const camera = new THREE.PerspectiveCamera(66, 16 / 9, 0.01, 20);

const state = { state: "idle" as const, time: 0, speed: 0, bob: 0, swingHand: 1 as const, anchorDir: null, castL: 0, castR: 0, punch: 0, punchHand: 1 as const, trick: 0, interact: 0, landing: 0, released: 0, wall: null, lookVel: { x: 0, y: 0 } };
(window as unknown as { shot: (p: PoseName, view: string) => void }).shot = (p, view) => {
  arms.override = p;
  for (let i = 0; i < 90; i++) arms.update(1 / 30, state, 16 / 9);
  camera.fov = 66;
  camera.position.set(0, 0, 0);
  camera.rotation.set(0, 0, 0);
  const look = new THREE.Vector3(...POSES[p].wrist);
  if (view === "top") { camera.position.set(0.19, 0.3, -0.38); camera.lookAt(look); camera.fov = 45; }
  if (view === "side") { camera.position.set(0.7, -0.1, -0.35); camera.lookAt(look); camera.fov = 40; }
  if (view === "palm") { camera.position.set(0.12, -0.55, -0.45); camera.lookAt(look); camera.fov = 40; }
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
};
// contact sheet: every pose from the first-person camera
(window as unknown as { sheet: () => void }).sheet = () => {
  renderer.setScissorTest(true);
  renderer.setSize(1600, 1400);
  Object.keys(POSES).forEach((name, i) => {
    arms.override = name as PoseName;
    for (let k = 0; k < 90; k++) arms.update(1 / 30, state, 16 / 9);
    camera.position.set(0, 0, 0);
    camera.rotation.set(-0.16, 0, 0);
    camera.fov = 52;
    camera.updateProjectionMatrix();
    const x = (i % 4) * 400, y = 1400 - (Math.floor(i / 4) + 1) * 280;
    renderer.setViewport(x + 2, y + 2, 396, 276);
    renderer.setScissor(x + 2, y + 2, 396, 276);
    renderer.render(scene, camera);
    const tag = document.createElement("div");
    tag.textContent = name;
    tag.style.cssText = `position:absolute;left:${x + 10}px;top:${Math.floor(i / 4) * 280 + 8}px;font:bold 16px sans-serif`;
    document.body.appendChild(tag);
  });
};
document.title = "ready";
