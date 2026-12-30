/** Draws the authoritative major-event snapshot: aliens, bosses, telegraphs, fleet and props. */
import * as THREE from "three";
import { COURSES } from "@/shared/rpg/courses";
import { BOSS_ID, LIMB_BASE, type AlienKind, type BossView, type EnemyView, type Hazard, type WorldView } from "@/shared/rpg/types";
import type { Anim } from "../character/animator";
import { CLIPS, type ClipName } from "../character/actions";
import { POLICE_LOOKS, type Look } from "../character/human";
import { Person } from "../npc/person";
import type { Effects } from "./vfx";
import { alienModel, animateAlien, animateSiege, attackCraft, drone, horn, landingCraft, lathe, MAT, mothership, rigOf, shell, siegeModel, slab, windskiff, type Rig } from "./models";

export interface Target {
  id: number;
  pos: THREE.Vector3;
  hp: number;
  boss: boolean;
  /** can be hit by strikes, or only by web */
  webOnly: boolean;
}

const HEIGHT: Record<AlienKind, number> = { scout: 1.8, infantry: 2.2, heavy: 3, drone: 0.6, commander: 2.9 };

const ARCHITECT: Look = { variant: 3, skin: 0xc79a7b, hair: 0xd8d4cc, hairStyle: "short", top: 0x2b2f36, bottom: 0x1c1f25, shoes: 0x0e0e10, sleeves: "long", jacket: 0x8a7f66, gloves: 0x3a2b20, belt: 0x6b4a22, mask: 0x1d5b63, scale: 1.14 };
const REAVER: Look = { variant: 1, skin: 0x9a6a4f, hair: 0x16161a, hairStyle: "bald", top: 0x222a5e, bottom: 0x171c3d, shoes: 0xa85a38, sleeves: "long", jacket: 0x2c356f, gloves: 0xa85a38, belt: 0xa85a38, hat: { color: 0x222a5e, kind: "beanie" }, mask: 0xc07a48, scale: 1.14 };

function webWrap(radius: number, height: number, turns = 9) {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 120; i++) {
    const t = i / 120, a = t * Math.PI * 2 * turns;
    const r = radius * (0.85 + Math.sin(t * Math.PI) * 0.25);
    pts.push(new THREE.Vector3(Math.cos(a) * r, t * height + Math.sin(a * 2.3) * 0.06, Math.sin(a) * r));
  }
  return new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 240, 0.015, 4), new THREE.MeshStandardMaterial({ color: 0xf2f4f8, roughness: 0.35, emissive: 0x3a424a }));
}

interface Enemy { view: EnemyView; rig: Rig; bar: THREE.Sprite; wrap: THREE.Mesh | null; state: string; since: number; moved: number; kind: AlienKind; lod: number }
interface Arm { segments: THREE.Mesh[]; claw: THREE.Group; tip: THREE.Vector3; wrap: THREE.Mesh }
interface BossActor {
  id: BossView["id"];
  root: THREE.Group;
  rig: Rig | null;
  person: Person | null;
  limbs: Arm[];
  glider: THREE.Group | null;
  shield: THREE.Mesh;
  state: string;
  since: number;
  moved: number;
  stage: number;
}
interface Telegraph { group: THREE.Group; fill: THREE.Mesh; edge: THREE.Mesh; orb: THREE.Mesh | null; h: Hazard; left: number }

export class EventView {
  readonly group = new THREE.Group();
  view: WorldView | null = null;
  /** 0..1 how far the sky has turned */
  omen = 0;
  private enemies = new Map<number, Enemy>();
  private pool = new Map<AlienKind, Rig[]>();
  private boss: BossActor | null = null;
  private allies: { person: Person; shot: number }[] = [];
  private tele = new Map<number, Telegraph>();
  private relays: THREE.Group[] = [];
  private deploys = new Map<number, THREE.Object3D>();
  private mother = mothership();
  private craft: THREE.Group[] = [];
  private landers: Rig[] = [];
  private scouts: THREE.Group[] = [];
  private rings: THREE.Mesh[][] = [];
  private landedWave = 0;
  private landT = 99;
  private tmp = new THREE.Vector3();
  private telegraphMat = new THREE.MeshBasicMaterial({ color: 0xff4a32, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide });
  private edgeMat = new THREE.MeshBasicMaterial({ color: 0xffb13b, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide });
  private orbMat = new THREE.MeshBasicMaterial({ color: 0xff55b8 });
  private barMat = new THREE.SpriteMaterial({ color: 0xff5a3c, depthTest: false });

  constructor(private effects: Effects) {
    this.mother.visible = false;
    this.group.add(this.mother);
    const craft = attackCraft();
    for (let i = 0; i < 6; i++) {
      const c = i ? craft.clone(true) : craft;
      c.scale.setScalar(1.6);
      c.visible = false;
      this.craft.push(c);
      this.group.add(c);
    }
    const lander = landingCraft();
    for (let i = 0; i < 3; i++) {
      const l = i ? lander.clone(true) : lander;
      l.visible = false;
      this.landers.push(rigOf(l));
      this.group.add(l);
    }
    const probe = drone();
    for (let i = 0; i < 8; i++) {
      const d = i ? probe.clone(true) : probe;
      d.scale.setScalar(2.4);
      d.visible = false;
      this.scouts.push(d);
      this.group.add(d);
    }
    const ringGeo = new THREE.TorusGeometry(7, 0.22, 8, 48);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x49c9ff, transparent: true, opacity: 0.4, depthWrite: false });
    const startMat = new THREE.MeshBasicMaterial({ color: 0xffc45a, transparent: true, opacity: 0.7, depthWrite: false });
    for (const c of COURSES) {
      this.rings.push(c.rings.map((p, i) => {
        const m = new THREE.Mesh(ringGeo, i ? ringMat : startMat);
        m.position.set(...p);
        const next = c.rings[i + 1] ?? c.rings[i - 1];
        m.lookAt(next[0], p[1], next[2]);
        this.group.add(m);
        return m;
      }));
    }
  }

  // ------------------------------------------------------------------ snapshot
  apply(view: WorldView) {
    this.view = view;
    const seen = new Set<number>();
    for (const v of view.enemies) {
      seen.add(v.i);
      const e = this.enemies.get(v.i);
      if (e) e.view = v;
      else this.spawnEnemy(v);
    }
    for (const [id, e] of this.enemies) if (!seen.has(id)) this.removeEnemy(id, e);

    if (!view.boss && this.boss) this.removeBoss();
    else if (view.boss && this.boss?.id !== view.boss.id) {
      if (this.boss) this.removeBoss();
      this.spawnBoss(view.boss);
    }

    const live = new Set(view.hazards.map((h) => h.i));
    for (const h of view.hazards) {
      const t = this.tele.get(h.i);
      if (!t) this.addTelegraph(h);
      else { t.h = h; t.left = h.left; }
    }
    for (const [id, t] of this.tele) if (!live.has(id)) {
      // resolved: flash where it landed
      if (t.left < 0.5 && view.phase !== "idle") {
        const at = t.h.shape === "line" ? this.tmp.set((t.h.x + t.h.tx) / 2, t.h.y + 0.5, (t.h.z + t.h.tz) / 2) : this.tmp.set(t.h.x, t.h.y + 0.5, t.h.z);
        this.effects.burst(at.clone(), Math.min(50, 12 + t.h.r * 6), t.h.shape === "shot" ? 4 : 6);
      }
      this.group.remove(t.group);
      this.tele.delete(id);
    }
    this.syncProps(view);
  }

  private syncProps(view: WorldView) {
    view.relays.forEach((r, i) => {
      let g = this.relays[i];
      if (!g) {
        const post = new THREE.Mesh(lathe([[0, 0], [0.9, 0], [0.55, 0.4], [0.22, 0.6], [0.18, 2.6], [0.55, 2.9], [0.2, 3.1], [0, 3.1]], 12), MAT.steel);
        post.castShadow = true;
        const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 1), MAT.amber);
        core.position.y = 3.5;
        core.name = "core";
        const halo = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.05, 8, 32), MAT.teal);
        halo.position.y = 3.5;
        halo.name = "halo";
        g = new THREE.Group();
        g.add(post, core, halo);
        this.relays[i] = g;
        this.group.add(g);
      }
      g.position.set(r.x, 0, r.z);
      g.userData.ready = r.ready;
    });
    this.relays.forEach((g, i) => { g.visible = i < view.relays.length; });

    const keep = new Set(view.deploys.map((d) => d.i));
    for (const d of view.deploys) {
      if (this.deploys.has(d.i)) continue;
      let o: THREE.Object3D;
      if (d.kind === "trap") {
        const pts: number[] = [];
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2, b = ((i + 1) / 10) * Math.PI * 2;
          pts.push(0, 0.25, 0, Math.cos(a) * 3, 0.05, Math.sin(a) * 3);
          for (const r of [1, 2, 3]) pts.push(Math.cos(a) * r, 0.1, Math.sin(a) * r, Math.cos(b) * r, 0.1, Math.sin(b) * r);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
        o = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xe8f6ff }));
      } else {
        o = new THREE.Group();
        const geo = new THREE.SphereGeometry(9, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2);
        o.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x3fe0ff, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false })));
        o.add(new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(9, 2)), new THREE.LineBasicMaterial({ color: 0x8ff4ff, transparent: true, opacity: 0.35 })));
      }
      o.position.set(d.x, 0, d.z);
      this.deploys.set(d.i, o);
      this.group.add(o);
    }
    for (const [id, o] of this.deploys) if (!keep.has(id)) { this.group.remove(o); this.deploys.delete(id); }
  }

  private spawnEnemy(v: EnemyView) {
    const rig = this.pool.get(v.k)?.pop() ?? rigOf(alienModel(v.k));
    rig.group.visible = true;
    rig.group.position.set(v.x, v.y, v.z);
    const bar = new THREE.Sprite(this.barMat);
    bar.renderOrder = 5;
    this.group.add(rig.group, bar);
    this.enemies.set(v.i, { view: v, rig, bar, wrap: null, state: v.s, since: 0, moved: 0, kind: v.k, lod: 0 });
    if (v.s === "arrive") this.effects.burst(new THREE.Vector3(v.x, v.y + 1, v.z), 30, 5);
  }

  private removeEnemy(id: number, e: Enemy) {
    if (e.wrap) e.rig.group.remove(e.wrap);
    this.group.remove(e.rig.group, e.bar);
    let list = this.pool.get(e.kind);
    if (!list) this.pool.set(e.kind, (list = []));
    if (list.length < 8) list.push(e.rig);
    this.enemies.delete(id);
  }

  private spawnBoss(v: BossView) {
    const root = new THREE.Group();
    let rig: Rig | null = null, person: Person | null = null, glider: THREE.Group | null = null;
    const limbs: Arm[] = [];
    if (v.id === "overlord") rig = rigOf(alienModel("overlord"));
    else if (v.id === "siege") rig = rigOf(siegeModel());
    else {
      person = new Person(v.id === "architect" ? ARCHITECT : REAVER);
      root.add(person.group);
    }
    if (rig) root.add(rig.group);
    if (v.id === "architect") {
      // back harness
      const pack = new THREE.Group();
      const add = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
        const mesh = new THREE.Mesh(g, m);
        mesh.position.set(x, y, z);
        mesh.castShadow = true;
        pack.add(mesh);
      };
      add(shell(0.36, 0.5, 0.18, 0.2), MAT.plate, 0, 1.35, -0.3);
      add(new THREE.IcosahedronGeometry(0.11, 1), MAT.amber, 0, 1.42, -0.5);
      for (const [x, y] of [[-0.3, 1.6], [0.3, 1.6], [-0.3, 1.15], [0.3, 1.15]]) add(new THREE.TorusGeometry(0.11, 0.04, 8, 16), MAT.steel, x, y, -0.34);
      pack.name = "pack";
      root.add(pack);
      const vertebra = lathe([[0, 0], [0.1, 0.02], [0.15, 0.12], [0.1, 0.22], [0.13, 0.36], [0.09, 0.45], [0, 0.46]], 10).translate(0, -0.23, 0);
      const prong = horn([[0, 0, 0.1], [0, 0.28, 0.3], [0, 0.6, 0.24], [0, 0.74, 0.04]], 0.075);
      for (let i = 0; i < 4; i++) {
        const segments = Array.from({ length: 11 }, (_, n) => {
          const m = new THREE.Mesh(vertebra, n % 3 === 2 ? MAT.copper : MAT.steel);
          m.castShadow = true;
          this.group.add(m);
          return m;
        });
        const claw = new THREE.Group();
        for (let p = 0; p < 3; p++) {
          const m = new THREE.Mesh(prong, MAT.plate);
          m.rotation.y = (p / 3) * Math.PI * 2;
          claw.add(m);
        }
        const eye = new THREE.Mesh(new THREE.IcosahedronGeometry(0.12, 1), MAT.amber);
        claw.add(eye);
        const wrap = webWrap(0.3, 0.7, 7);
        wrap.visible = false;
        claw.add(wrap);
        this.group.add(claw);
        limbs.push({ segments, claw, tip: new THREE.Vector3(v.x, 2, v.z), wrap });
      }
    }
    if (v.id === "reaver") {
      glider = windskiff();
      glider.scale.setScalar(1.15);
      this.group.add(glider);
      // flight harness: angular pauldrons and a dorsal crest
      for (const s of [-1, 1]) {
        const p = new THREE.Mesh(slab([[0, 0], [0.34 * s, 0.1], [0.42 * s, 0.34], [0.14 * s, 0.14]], 0.12), MAT.copper);
        p.position.set(s * 0.22, 1.62, -0.05);
        person!.group.add(p);
      }
      const crest = new THREE.Mesh(horn([[0, 1.98, 0], [0, 2.18, -0.16], [0, 2.14, -0.46]], 0.06), MAT.copper);
      person!.group.add(crest);
    }
    const shield = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), new THREE.MeshBasicMaterial({ color: 0xff4fc0, wireframe: true, transparent: true, opacity: 0.45 }));
    shield.visible = false;
    root.add(shield);
    root.position.set(v.x, v.y, v.z);
    this.group.add(root);
    this.boss = { id: v.id, root, rig, person, limbs, glider, shield, state: "", since: 0, moved: 0, stage: v.stage };
    this.effects.burst(new THREE.Vector3(v.x, v.y + 2, v.z), 60, 9);
  }

  private removeBoss() {
    const b = this.boss!;
    this.group.remove(b.root);
    if (b.glider) this.group.remove(b.glider);
    for (const l of b.limbs) this.group.remove(l.claw, ...l.segments);
    this.boss = null;
  }

  private addTelegraph(h: Hazard) {
    const group = new THREE.Group();
    let fill: THREE.Mesh, edge: THREE.Mesh, orb: THREE.Mesh | null = null;
    if (h.shape === "line") {
      const len = Math.hypot(h.tx - h.x, h.tz - h.z);
      fill = new THREE.Mesh(new THREE.PlaneGeometry(h.r * 2, len).rotateX(-Math.PI / 2).translate(0, 0, len / 2), this.telegraphMat);
      const rails = [-h.r, h.r].map((x) => new THREE.PlaneGeometry(0.18, len).rotateX(-Math.PI / 2).translate(x, 0.02, len / 2));
      edge = new THREE.Mesh(rails[0], this.edgeMat);
      edge.add(new THREE.Mesh(rails[1], this.edgeMat));
      group.position.set(h.x, h.y + 0.12, h.z);
      group.rotation.y = Math.atan2(h.tx - h.x, h.tz - h.z);
    } else {
      const r = h.shape === "shot" ? h.r * 0.8 : h.r;
      fill = new THREE.Mesh(new THREE.CircleGeometry(r, 40).rotateX(-Math.PI / 2), this.telegraphMat);
      edge = new THREE.Mesh(new THREE.RingGeometry(r - 0.22, r, 48).rotateX(-Math.PI / 2), this.edgeMat);
      group.position.set(h.x, h.shape === "shot" ? Math.max(0.12, h.y - 0.9) : h.y + 0.12, h.z);
    }
    group.add(fill, edge);
    if (h.shape === "shot") {
      orb = new THREE.Mesh(this.boss?.id === "architect" ? shell(0.7, 0.55, 0.6, 0.3) : new THREE.IcosahedronGeometry(0.32, 1), this.boss?.id === "architect" ? MAT.olive : this.orbMat);
      group.add(orb);
    }
    this.group.add(group);
    this.tele.set(h.i, { group, fill, edge, orb, h, left: h.left });
  }

  private updateAllies(dt: number, time: number, camera: THREE.Vector3) {
    const list = this.view?.allies ?? [];
    while (this.allies.length < list.length) {
      const person = new Person(POLICE_LOOKS[this.allies.length % POLICE_LOOKS.length]);
      this.group.add(person.group);
      this.allies.push({ person, shot: 0 });
    }
    this.allies.forEach((a, i) => {
      const v = list[i];
      const g = a.person.group;
      g.visible = !!v && Math.hypot(v.x - camera.x, v.z - camera.z) < 200;
      if (!v || !g.visible) return;
      g.position.set(v.x, 0, v.z);
      g.rotation.y = v.h;
      const foe = v.shot ? this.enemies.get(v.shot) : undefined;
      // muzzle flash and a stun bolt that lands on the alien
      if (foe && a.shot !== v.shot) {
        this.effects.sparks(this.tmp.set(v.x + Math.sin(v.h) * 0.8, 1.4, v.z + Math.cos(v.h) * 0.8), 8, 0x7fc4ff, 3);
        this.effects.sparks(foe.rig.group.position.clone().setY(foe.rig.group.position.y + 1.2), 14, 0x7fc4ff, 5);
      }
      a.shot = v.shot;
      a.person.animate(dt, v.shot ? "arrest" : "guard", time, { speed: 0, seed: i, lookYaw: 0 }, g.position.distanceTo(camera));
    });
  }

  // ------------------------------------------------------------------ targeting
  targets(): Target[] {
    const out: Target[] = [];
    for (const e of this.enemies.values()) {
      if (e.view.s === "down") continue;
      out.push({ id: e.view.i, pos: e.rig.group.position.clone().add(new THREE.Vector3(0, HEIGHT[e.kind] * 0.6, 0)), hp: e.view.hp, boss: false, webOnly: false });
    }
    const v = this.view?.boss, b = this.boss;
    if (v && b && v.state !== "defeated") {
      out.push({ id: BOSS_ID, pos: b.root.position.clone().add(new THREE.Vector3(0, v.id === "siege" ? 3 : v.id === "overlord" ? 2.4 : 1.6, 0)), hp: v.hp / v.max, boss: true, webOnly: false });
      b.limbs.forEach((l, i) => { if (!(v.limbs[i] > 0)) out.push({ id: LIMB_BASE + i, pos: l.tip.clone(), hp: 1, boss: false, webOnly: true }); });
    }
    this.view?.relays.forEach((r) => { if (r.ready) out.push({ id: r.i, pos: new THREE.Vector3(r.x, 3.5, r.z), hp: 1, boss: false, webOnly: true }); });
    return out;
  }

  // ------------------------------------------------------------------ frame
  update(dt: number, time: number, camera: THREE.Vector3, visible: boolean) {
    this.group.visible = visible;
    const v = this.view;
    const phase = v?.phase ?? "idle";
    const invading = v?.kind === "invasion" && phase !== "idle" && phase !== "victory";
    const omenTarget = invading ? 1 : v?.kind && phase !== "idle" && phase !== "victory" ? 0.3 : 0;
    this.omen += (omenTarget - this.omen) * Math.min(1, dt * 0.5);
    this.fleet(dt, time, camera);
    for (const list of this.rings) for (const m of list) m.visible = Math.hypot(m.position.x - camera.x, m.position.z - camera.z) < 420;

    for (const e of this.enemies.values()) {
      const g = e.rig.group, s = e.view;
      if (e.state !== s.s) {
        if (s.s === "attack") this.effects.burst(this.tmp.set(g.position.x + Math.sin(s.h) * 1.2, g.position.y + 1.3, g.position.z + Math.cos(s.h) * 1.2).clone(), 8, 2);
        e.state = s.s;
        e.since = time;
      }
      const k = 1 - Math.exp(-10 * dt);
      const px = g.position.x, pz = g.position.z;
      // arriving units descend in a transport beam
      const drop = s.s === "arrive" ? Math.max(0, 1 - (time - e.since) / 1.2) * 7 : 0;
      g.position.x += (s.x - g.position.x) * k;
      g.position.z += (s.z - g.position.z) * k;
      g.position.y += (s.y + drop - g.position.y) * k;
      g.rotation.y += Math.atan2(Math.sin(s.h - g.rotation.y), Math.cos(s.h - g.rotation.y)) * Math.min(1, dt * 9);
      e.moved += Math.hypot(g.position.x - px, g.position.z - pz) * (e.kind === "heavy" ? 0.6 : 1);
      const d = g.position.distanceTo(camera);
      g.visible = d < 260;
      // distant units animate at a third of the rate
      e.lod = (e.lod + 1) % (d > 60 ? 3 : 1);
      if (g.visible && e.lod === 0) animateAlien(e.rig, s.s, time, time - e.since, e.moved, dt * (d > 60 ? 3 : 1));
      if (s.s === "webbed" && !e.wrap) {
        e.wrap = webWrap(e.kind === "heavy" ? 0.85 : 0.5, HEIGHT[e.kind] * 0.75);
        if (e.kind === "drone") e.wrap.position.y = -0.3;
        g.add(e.wrap);
      } else if (s.s !== "webbed" && e.wrap) { g.remove(e.wrap); e.wrap = null; }
      e.bar.visible = g.visible && s.s !== "down" && d < 45 && s.hp < 1;
      e.bar.position.set(g.position.x, g.position.y + HEIGHT[e.kind] + 0.3, g.position.z);
      e.bar.scale.set(s.hp * 1.1, 0.07, 1);
    }

    this.updateBoss(dt, time, camera);
    this.updateAllies(dt, time, camera);

    for (const t of this.tele.values()) {
      t.left -= dt;
      const u = Math.max(0, Math.min(1, 1 - t.left / t.h.tele));
      if (t.h.shape === "line") t.fill.scale.set(1, 1, u);
      else t.fill.scale.setScalar(Math.max(0.01, u));
      t.edge.visible = t.left > 0.45 || Math.sin(time * 40) > 0;
      if (t.orb) {
        const h = t.h;
        t.orb.position.set(h.tx + (h.x - h.tx) * u - t.group.position.x, h.ty + (h.y - h.ty) * u + Math.sin(u * Math.PI) * 4 - t.group.position.y, h.tz + (h.z - h.tz) * u - t.group.position.z);
        t.orb.rotation.set(time * 7, time * 5, 0);
      }
    }

    for (const g of this.relays) {
      const core = g.getObjectByName("core")!, halo = g.getObjectByName("halo")!;
      const ready = !!g.userData.ready;
      core.scale.setScalar(ready ? 1 + Math.sin(time * 5) * 0.12 : 0.4);
      halo.visible = ready;
      halo.rotation.set(time * 1.4, time, 0);
    }
  }

  private updateBoss(dt: number, time: number, camera: THREE.Vector3) {
    const b = this.boss, v = this.view?.boss;
    if (!b || !v) return;
    if (b.state !== v.state) {
      b.state = v.state;
      b.since = time - v.t;
      if (v.state === "phasing") this.effects.burst(b.root.position.clone().add(new THREE.Vector3(0, 2, 0)), 90, 12);
      if (v.state === "defeated") this.effects.burst(b.root.position.clone().add(new THREE.Vector3(0, 2, 0)), 140, 15);
    }
    const st = time - b.since;
    const root = b.root;
    const px = root.position.x, pz = root.position.z;
    const k = 1 - Math.exp(-9 * dt);
    const lift = v.id === "architect" ? (v.state === "vulnerable" || v.state === "defeated" ? 0.1 : 1.35 + Math.sin(time * 2.2) * 0.12) : 0;
    root.position.x += (v.x - root.position.x) * k;
    root.position.z += (v.z - root.position.z) * k;
    root.position.y += (v.y + lift - root.position.y) * k;
    root.rotation.y += Math.atan2(Math.sin(v.h - root.rotation.y), Math.cos(v.h - root.rotation.y)) * Math.min(1, dt * 8);
    b.moved += Math.hypot(root.position.x - px, root.position.z - pz);
    b.shield.visible = v.shield;
    b.shield.position.y = 2.2;
    b.shield.scale.setScalar(v.id === "overlord" ? 3.4 : 2.6);
    b.shield.rotation.set(time * 0.3, time * 0.5, 0);

    if (b.rig) {
      if (v.id === "siege") animateSiege(b.rig, v.state, v.attack, time, st, b.moved, dt);
      else animateAlien(b.rig, v.state, time, st, b.moved, dt, v.attack);
    }
    if (b.person) {
      let anim: Anim = "guard";
      let clip: ClipName | null = null;
      let u = 0;
      if (v.state === "intro") anim = "wave";
      else if (v.state === "telegraph") { clip = v.id === "architect" ? (v.attack === "sweep" ? "burst" : "trap") : v.attack === "volley" ? "multiweb" : "heavy"; u = Math.min(0.42, st / 1.4); }
      else if (v.state === "attack") { clip = v.id === "architect" ? "finisher" : v.attack === "gale" ? "burst" : "heavy"; u = Math.min(1, 0.45 + st); }
      else if (v.state === "vulnerable" || v.state === "defeated") { clip = "downed"; u = Math.min(1, st); }
      else if (v.state === "phasing") anim = "stagger";
      else if (v.id === "reaver" && !v.grounded) anim = "guard";
      else anim = v.id === "architect" ? "idle" : "walk";
      if (clip) { anim = clip; u = Math.min(u, CLIPS[clip] ? 1 : 0); }
      b.person.dist += Math.hypot(root.position.x - px, root.position.z - pz);
      b.person.animate(dt, anim, time, { speed: 2, seed: 3, progress: u, lookYaw: 0 }, root.position.distanceTo(camera) * 0.3);
    }

    if (b.glider) {
      const g = b.glider;
      const wrecked = v.grounded && v.stage === 3;
      if (v.grounded) {
        // parked, or lying broken after the final phase
        this.tmp.set(root.position.x + (wrecked ? 5 : 2.4), wrecked ? 0.35 : 0.5, root.position.z - 2);
        g.position.lerp(this.tmp, k);
        g.rotation.z += ((wrecked ? 0.6 : 0.15) - g.rotation.z) * k;
        g.rotation.x += ((wrecked ? -0.3 : 0) - g.rotation.x) * k;
        if (wrecked && Math.random() < dt * 8) this.effects.burst(g.position.clone(), 3, 2);
      } else {
        g.position.set(root.position.x, root.position.y - 0.12 + Math.sin(time * 3) * 0.06, root.position.z);
        g.rotation.y = root.rotation.y;
        const lateral = (root.position.x - px) * Math.cos(v.h) - (root.position.z - pz) * Math.sin(v.h);
        g.rotation.z += (Math.max(-0.5, Math.min(0.5, -lateral * 2.4)) - g.rotation.z) * k;
        g.rotation.x += ((v.state === "attack" ? 0.22 : -0.05) - g.rotation.x) * k;
        for (const s of [-1, 1]) this.effects.burst(this.tmp.set(s * 0.82, -0.14, -1.55).applyEuler(g.rotation).add(g.position).clone(), 1, 0.6);
      }
    }
    if (b.limbs.length) this.updateLimbs(b, v, dt, time, st);
  }

  /** Four independent mechanical limbs: two carry the body, two hunt. */
  private updateLimbs(b: BossActor, v: BossView, dt: number, time: number, st: number) {
    const root = b.root;
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), root.rotation.y);
    const local = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyQuaternion(q).add(root.position);
    const marks = [...this.tele.values()].filter((t) => t.h.shape !== "ring");
    const up = new THREE.Vector3(0, 1, 0);
    b.limbs.forEach((l, i) => {
      const side = i % 2 ? 1 : -1, weapon = i < 2;
      const mount = local(side * 0.3, weapon ? 1.6 : 1.15, -0.34);
      let want: THREE.Vector3;
      let rate = 6;
      const pinned = v.limbs[i] > 0;
      const floor = v.y + 0.15;
      if (pinned || v.state === "vulnerable" || v.state === "defeated") {
        want = local(side * (weapon ? 2.6 : 1.7), 0, weapon ? 1.2 : -1.6);
        want.y = floor;
        rate = 8;
      } else if (!weapon) {
        const step = v.state === "move" ? Math.sin(time * 6 + (side > 0 ? Math.PI : 0)) : 0;
        want = local(side * 2.3, 0, -0.6 + step * 0.8);
        want.y = floor + Math.max(0, step) * 0.5;
      } else if (v.state === "telegraph") {
        const mark = marks[i % Math.max(1, marks.length)]?.h;
        if (v.attack === "sweep") want = local(side * 4.5, 2.2, -1.5);
        else {
          want = mark ? new THREE.Vector3(mark.x, 0, mark.z).sub(root.position).multiplyScalar(0.25).add(local(side * 1.5, 0, 0)) : local(side * 2, 0, 1);
          want.y = root.position.y + 4 + Math.sin(st * 9) * 0.15;
        }
      } else if (v.state === "attack") {
        rate = 22;
        if (v.attack === "sweep") {
          const a = st * 13 + (side > 0 ? Math.PI : 0);
          want = new THREE.Vector3(root.position.x + Math.cos(a) * 8, floor + 1, root.position.z + Math.sin(a) * 8);
        } else {
          const d = v.attack === "pincer" ? 9 : 5;
          want = local(side * (v.attack === "pincer" ? 2.4 : 0.9), 0, d);
          want.y = floor;
        }
      } else {
        want = local(side * (2.4 + Math.sin(time * 1.7 + i) * 0.3), 2.3 + Math.sin(time * 2.3 + i * 2) * 0.4, 1.1);
      }
      l.tip.lerp(want, 1 - Math.exp(-rate * dt));
      const bend = mount.clone().lerp(l.tip, 0.4);
      bend.y = Math.max(mount.y, l.tip.y) + 1.5;
      bend.addScaledVector(new THREE.Vector3(side, 0, 0).applyQuaternion(q), 1.1);
      const curve = new THREE.QuadraticBezierCurve3(mount, bend, l.tip);
      const length = curve.getLength();
      l.segments.forEach((m, n) => {
        const u = (n + 0.5) / l.segments.length;
        curve.getPointAt(u, m.position);
        m.quaternion.setFromUnitVectors(up, curve.getTangentAt(u));
        const thick = 1.15 - u * 0.5;
        m.scale.set(thick, length / l.segments.length / 0.42, thick);
      });
      l.claw.position.copy(l.tip);
      l.claw.quaternion.setFromUnitVectors(up, curve.getTangentAt(1));
      l.claw.rotateY(v.state === "telegraph" ? time * 6 : 0);
      l.wrap.visible = pinned;
    });
  }

  private fleet(dt: number, time: number, camera: THREE.Vector3) {
    const v = this.view;
    const on = !!v && v.kind === "invasion" && v.phase !== "idle";
    const arrive = !on ? 0 : v.phase === "warning" ? Math.min(0.25, v.t / 28) : v.phase === "approaching" ? 0.25 + Math.min(0.75, v.t / 14) : 1;
    const leaving = v?.phase === "victory" ? Math.min(1, v.t / 8) : 0;
    this.mother.visible = on;
    if (on) {
      const ease = 1 - Math.pow(1 - arrive, 3);
      this.mother.position.set(v.x + (1 - ease) * 500, 300 + (1 - ease) * 420 + leaving * 500 + Math.sin(time * 0.4) * 2, v.z - 160 - (1 - ease) * 600);
      this.mother.rotation.set(leaving * 0.4, time * 0.04, Math.sin(time * 0.2) * 0.02 + leaving * 0.3);
    }
    this.craft.forEach((c, i) => {
      c.visible = on && arrive > 0.35 && leaving < 0.8;
      if (!c.visible) return;
      const a = time * (0.22 + (i % 3) * 0.05) * (i % 2 ? 1 : -1) + i * 1.05;
      const r = 90 + i * 24;
      c.position.set(v!.x + Math.cos(a) * r, 80 + i * 14 + Math.sin(time * 0.9 + i) * 9 + leaving * 400, v!.z + Math.sin(a) * r);
      c.rotation.set(Math.sin(time + i) * 0.06, i % 2 ? -a : -a + Math.PI, (i % 2 ? -1 : 1) * 0.35, "YXZ");
      if (Math.hypot(c.position.x - camera.x, c.position.z - camera.z) < 200) this.effects.burst(c.position.clone(), 1, 1);
    });
    this.scouts.forEach((d, i) => {
      d.visible = on && leaving < 0.5;
      if (!d.visible) return;
      const a = time * 0.11 + i * 0.8;
      d.position.set(v!.x + Math.cos(a) * (170 + i * 45), 55 + (i % 4) * 22 + Math.sin(time + i) * 4, v!.z + 220 + Math.sin(a * 1.3) * (150 + i * 30));
      d.rotation.y = -a;
    });

    // each ground wave is delivered by landers: descend, unfold, lower the ramp, lift off
    if (on && v.wave > 0 && v.wave !== this.landedWave) { this.landedWave = v.wave; this.landT = 0; }
    if (!on) this.landedWave = 0;
    this.landT += dt;
    this.landers.forEach((l, i) => {
      const t = this.landT - i * 0.5;
      l.group.visible = on && t > 0 && t < 13 && i < Math.min(3, v!.wave);
      if (!l.group.visible) return;
      const a = i * 2.1 + this.landedWave;
      const x = v!.x + Math.cos(a) * 30, z = v!.z + Math.sin(a) * 30;
      const down = Math.min(1, t / 3.5), away = Math.max(0, (t - 8.5) / 4.5);
      l.group.position.set(x, Math.pow(1 - down, 2) * 90 + away * away * 110, z);
      l.group.rotation.y = Math.atan2(v!.x - x, v!.z - z) + (1 - down) * 2;
      const unfold = Math.min(1, Math.max(0, (t - 1.8) / 1.5)) * (1 - Math.min(1, away * 3));
      for (let n = 0; n < 3; n++) {
        const leg = l.j["leg" + n], angle = (n / 3) * Math.PI * 2;
        const splay = 2.4 - unfold * 1.75;
        leg.rotation.set(-Math.sin(angle) * splay, 0, Math.cos(angle) * splay);
      }
      l.j.ramp.rotation.x = -1.2 + Math.min(1, Math.max(0, t - 3.6)) * (1 - Math.min(1, away * 3)) * 3.05;
      if (down < 1 || away > 0) this.effects.burst(new THREE.Vector3(x, Math.max(0.3, l.group.position.y), z), 2, 4);
    });
  }

  clear() {
    for (const [id, e] of this.enemies) this.removeEnemy(id, e);
    if (this.boss) this.removeBoss();
    for (const t of this.tele.values()) this.group.remove(t.group);
    this.tele.clear();
    for (const o of this.deploys.values()) this.group.remove(o);
    this.deploys.clear();
    for (const g of this.relays) g.visible = false;
    this.view = null;
  }
}
