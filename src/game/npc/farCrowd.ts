/**
 * The distant half of the city's population: instanced, individually coloured and sized walkers on
 * the pavements. Two draw calls for hundreds of people; full characters take over up close.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { BLOCKS, PITCH, rng } from "../world/cityData";
import { line, WALK_OFFSET } from "@/shared/nav";

const NEAR = 70;
const FAR = 260;

export class FarCrowd {
  readonly group = new THREE.Group();
  private bodies: THREE.InstancedMesh;
  private heads: THREE.InstancedMesh;
  private walkers: { x: number; z: number; axis: 0 | 1; dir: number; speed: number; size: number; phase: number }[] = [];
  private r = rng(991);
  private o = new THREE.Object3D();
  private acc = 0;
  private cx = 1e9;
  private cz = 1e9;

  constructor(private capacity = 320) {
    const profile = (pts: [number, number][]) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), 7);
    const torso = profile([[0, 0.82], [0.2, 0.88], [0.17, 1.1], [0.24, 1.38], [0.09, 1.5], [0, 1.52]]).scale(1, 1, 0.66);
    const legs = [-0.1, 0.1].map((x) => profile([[0, 0], [0.065, 0.02], [0.075, 0.45], [0.1, 0.9], [0, 0.92]]).translate(x, 0, 0));
    this.bodies = new THREE.InstancedMesh(mergeGeometries([torso, ...legs])!, new THREE.MeshStandardMaterial({ roughness: 0.85 }), capacity);
    this.heads = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.12, 1).translate(0, 1.64, 0), new THREE.MeshStandardMaterial({ roughness: 0.7 }), capacity);
    const clothes = [0x2b3a55, 0x7a2f2a, 0x39513d, 0x9a8a6a, 0x24262b, 0xc8c4ba, 0x51386b, 0x2f6f7a, 0xb5762f];
    const skin = [0xf0c9a8, 0xd9a577, 0xb07b52, 0x8a5a39, 0x5d3a26];
    const c = new THREE.Color();
    for (let i = 0; i < capacity; i++) {
      this.bodies.setColorAt(i, c.set(clothes[Math.floor(this.r() * clothes.length)]));
      this.heads.setColorAt(i, c.set(skin[Math.floor(this.r() * skin.length)]));
    }
    this.bodies.frustumCulled = this.heads.frustumCulled = false;
    this.group.add(this.bodies, this.heads);
  }

  private place(w: FarCrowd["walkers"][number], x: number, z: number) {
    const a = this.r() * Math.PI * 2, d = NEAR + this.r() * (FAR - NEAR);
    const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
    w.axis = this.r() < 0.5 ? 0 : 1;
    const snap = (v: number) => line(Math.max(1, Math.min(BLOCKS - 1, Math.round((v + (BLOCKS * PITCH) / 2) / PITCH)))) + (this.r() < 0.5 ? -1 : 1) * (WALK_OFFSET + (this.r() - 0.5));
    w.x = w.axis === 0 ? px : snap(px);
    w.z = w.axis === 0 ? snap(pz) : pz;
  }

  /** `share` is the fraction of capacity to use (graphics preset). */
  update(dt: number, camera: THREE.Vector3, share: number, clear: { x: number; z: number; r: number } | null) {
    const count = Math.round(this.capacity * Math.max(0, Math.min(1, share)));
    this.bodies.count = this.heads.count = count;
    // ten updates a second is plenty at this distance
    if ((this.acc += dt) < 0.1 && this.walkers.length >= count) return;
    const step = this.acc;
    this.acc = 0;
    const jumped = Math.hypot(camera.x - this.cx, camera.z - this.cz) > 150;
    this.cx = camera.x;
    this.cz = camera.z;
    while (this.walkers.length < count) {
      const w = { x: 0, z: 0, axis: 0 as 0 | 1, dir: this.r() < 0.5 ? 1 : -1, speed: 0.9 + this.r() * 0.9, size: 0.9 + this.r() * 0.18, phase: this.r() * 6 };
      this.place(w, camera.x, camera.z);
      this.walkers.push(w);
    }
    for (let i = 0; i < count; i++) {
      const w = this.walkers[i];
      let d = Math.hypot(w.x - camera.x, w.z - camera.z);
      if (jumped || d > FAR + 20) { this.place(w, camera.x, camera.z); d = Math.hypot(w.x - camera.x, w.z - camera.z); }
      const fleeing = clear && Math.hypot(w.x - clear.x, w.z - clear.z) < clear.r;
      const v = w.dir * w.speed * (fleeing ? 3 : 1) * step;
      if (w.axis === 0) w.x += v; else w.z += v;
      w.phase += step * w.speed * (fleeing ? 14 : 6);
      this.o.position.set(w.x, Math.abs(Math.sin(w.phase)) * 0.05, w.z);
      this.o.rotation.set(0, w.axis === 0 ? (w.dir * Math.PI) / 2 : w.dir > 0 ? 0 : Math.PI, Math.sin(w.phase) * 0.05);
      // hidden up close, where detailed pedestrians are simulated
      this.o.scale.setScalar(d < NEAR - 10 ? 0 : w.size);
      this.o.updateMatrix();
      this.bodies.setMatrixAt(i, this.o.matrix);
      this.heads.setMatrixAt(i, this.o.matrix);
    }
    this.bodies.instanceMatrix.needsUpdate = this.heads.instanceMatrix.needsUpdate = true;
  }
}
