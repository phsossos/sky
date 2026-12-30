/** A rendered, animated person with distance LOD; instances are pooled per wardrobe. */
import * as THREE from "three";
import { HumanAnimator, type Anim, type AnimParams } from "../character/animator";
import { lookGeometry, skinned, type Look } from "../character/human";

const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.02 });
material.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nattribute vec4 hairC; attribute vec4 maskC; attribute vec4 neckC; varying vec4 vHair; varying vec4 vMask; varying vec4 vNeck;")
    .replace("#include <begin_vertex>", "#include <begin_vertex>\nvHair = hairC; vMask = maskC; vNeck = neckC;");
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", "#include <common>\nvarying vec4 vHair; varying vec4 vMask; varying vec4 vNeck;")
    .replace("#include <color_fragment>", "#include <color_fragment>\nif (vNeck.a > 0.0) diffuseColor.rgb = vNeck.rgb;\nif (vHair.a > 0.0) diffuseColor.rgb = vHair.rgb;\nif (vMask.a > 0.0) diffuseColor.rgb = vMask.rgb;");
};

export class Person {
  readonly group = new THREE.Group();
  private mesh: THREE.SkinnedMesh;
  private geos: THREE.BufferGeometry[];
  private animator: HumanAnimator;
  private lod = 1;
  private pending = 0;
  private skip = 0;
  dist = 0;

  constructor(readonly look: Look) {
    this.geos = lookGeometry(look);
    const built = skinned(this.geos[1], material, look.variant);
    this.mesh = built.mesh;
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.5);
    this.animator = new HumanAnimator(built.bones, look.variant);
    this.group.add(this.mesh);
    this.group.scale.setScalar(look.scale ?? 1);
    this.animator.update(0, "idle", 0);
  }

  /** `distance` picks geometry detail and animation rate. */
  animate(dt: number, anim: Anim, time: number, params: AnimParams, distance: number, quality = 1) {
    const lod = distance < 11 * quality ? 0 : distance < 34 * quality ? 1 : 2;
    if (lod !== this.lod) this.mesh.geometry = this.geos[(this.lod = lod)];
    this.mesh.castShadow = distance < 30 * quality;
    this.pending += dt;
    const every = distance < 28 ? 1 : distance < 55 ? 3 : 7;
    if (++this.skip < every) return;
    this.skip = 0;
    this.animator.update(this.pending, anim, time, { ...params, dist: this.dist });
    this.pending = 0;
  }
}

export class PersonPool {
  private free = new Map<Look, Person[]>();
  constructor(private parent: THREE.Object3D) {}

  acquire(look: Look) {
    const p = this.free.get(look)?.pop() ?? new Person(look);
    p.group.visible = true;
    this.parent.add(p.group);
    return p;
  }

  release(p: Person) {
    this.parent.remove(p.group);
    let list = this.free.get(p.look);
    if (!list) this.free.set(p.look, (list = []));
    list.push(p);
  }
}
