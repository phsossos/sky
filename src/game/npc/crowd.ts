/**
 * Ambient civilians. Purely local: walkers on the pavement graph, chats, phone users, benches,
 * entrances, rooftops and reactions to nearby trouble or the hero.
 */
import * as THREE from "three";
import { blocked, line, mayCross, nearestNode, neighbors, nodeX, nodeZ, type Node } from "@/shared/nav";
import { isThreat, type CityState } from "@/shared/incidents";
import type { Anim } from "../character/animator";
import { civilianLook, POLICE_LOOKS, type Look } from "../character/human";
import { BLOCKS, PITCH, rng, type City } from "../world/cityData";
import { PersonPool, type Person } from "./person";

export type Activity = "walk" | "talk" | "phone" | "sit" | "entrance" | "roof" | "park" | "patrol" | "responder";
export interface Danger { x: number; z: number; r: number }

export interface Civilian {
  activity: Activity;
  x: number;
  y: number;
  z: number;
  h: number;
  node: Node;
  prev: Node | null;
  speed: number;
  seed: number;
  react: number;
  reaction: "react" | "wave" | null;
  mode: "calm" | "flee" | "gather";
  v: number;
  person: Person | null;
  goal?: [number, number];
  wait?: number;
}

const LOOKS = Array.from({ length: 40 }, (_, i) => civilianLook(i));
/** emergency personnel who arrive when something major is happening */
const MEDIC: Look = { variant: 4, skin: 0xb9835f, hair: 0x2a1a10, hairStyle: "bun", top: 0xe9ecee, bottom: 0x1f4f4a, shoes: 0x151515, sleeves: "short", stripes: 0xd23a2e, bag: 0xc0392b, gloves: 0x3b7dd8 };
const FIREFIGHTER: Look = { variant: 2, skin: 0x8d5a3b, hair: 0x14110f, hairStyle: "buzz", top: 0x8a6a22, bottom: 0x6f561d, shoes: 0x111111, sleeves: "long", stripes: 0xe8f23a, hat: { color: 0xc4261d, kind: "cap" }, gloves: 0x2a2118 };
const RESPONDERS = [MEDIC, FIREFIGHTER, POLICE_LOOKS[0], POLICE_LOOKS[1]];
const BENCH = 9.45;
/** the green: blocks 9..12 x 3..7 */
const PARK = { minX: line(9) + 12, maxX: line(13) - 12, minZ: line(3) + 12, maxZ: line(8) - 12 };
const inPark = (x: number, z: number) => x > PARK.minX && x < PARK.maxX && z > PARK.minZ && z < PARK.maxZ;

export class Crowd {
  readonly group = new THREE.Group();
  readonly list: Civilian[] = [];
  private pool = new PersonPool(this.group);
  private r = rng(4242);
  private benches: THREE.InstancedMesh;
  private tick = 0;

  constructor(private city: City) {
    const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a2e, roughness: 0.75 });
    const seat = new THREE.BoxGeometry(1.7, 0.06, 0.46).translate(0, 0.45, 0);
    const back = new THREE.BoxGeometry(1.7, 0.36, 0.05).translate(0, 0.76, -0.25);
    const legs = [-0.72, 0.72].map((x) => new THREE.BoxGeometry(0.07, 0.45, 0.4).translate(x, 0.22, 0));
    const parts = [seat, back, ...legs].map((g) => g.toNonIndexed());
    const geo = new THREE.BufferGeometry();
    for (const name of ["position", "normal"]) geo.setAttribute(name, new THREE.Float32BufferAttribute(parts.flatMap((p) => Array.from(p.getAttribute(name).array)), 3));
    const spots: [number, number, number][] = [];
    for (let i = 1; i < BLOCKS; i++) for (let j = 0; j < BLOCKS; j++) {
      spots.push([line(i) + BENCH, line(j) + PITCH / 2, -Math.PI / 2], [line(i) - BENCH, line(j) + PITCH / 2 + 8, Math.PI / 2]);
    }
    this.benches = new THREE.InstancedMesh(geo, wood, spots.length);
    const o = new THREE.Object3D();
    spots.forEach(([x, z, h], i) => {
      o.position.set(x, 0, z);
      o.rotation.y = h;
      o.updateMatrix();
      this.benches.setMatrixAt(i, o.matrix);
    });
    this.benches.computeBoundingSphere();
    this.group.add(this.benches);
  }

  private spawn(px: number, pz: number, initial: boolean): boolean {
    const r = this.r;
    const a = r() * Math.PI * 2, d = initial ? 6 + r() * 85 : 55 + r() * 45;
    const sx = px + Math.cos(a) * d, sz = pz + Math.sin(a) * d;
    if (inPark(sx, sz)) {
      // strollers wander between random spots on the lawn
      this.list.push({ activity: "park", x: sx, y: 0, z: sz, h: r() * 6.28, node: nearestNode(sx, sz), prev: null, speed: 0.8 + r() * 0.6, seed: r() * 10, react: 0, reaction: null, mode: "calm", v: 0, person: null, goal: [sx, sz] });
      return true;
    }
    // a few officers on foot patrol, standing watch at corners between beats
    if (this.list.filter((c) => c.activity === "patrol").length < 4 && r() < 0.12) {
      const node = nearestNode(sx, sz);
      this.list.push({ activity: "patrol", x: nodeX(node), y: 0, z: nodeZ(node), h: r() * 6.28, node, prev: null, speed: 1.15, seed: r() * 10, react: 0, reaction: null, mode: "calm", v: 0, person: null, wait: 5 + r() * 9 });
      return true;
    }
    const node = nearestNode(px + Math.cos(a) * d, pz + Math.sin(a) * d);
    const roll = r();
    const activity: Activity = roll < 0.6 ? "walk" : roll < 0.72 ? "talk" : roll < 0.8 ? "phone" : roll < 0.87 ? "sit" : roll < 0.94 ? "entrance" : "roof";
    const along = r() * 70;
    let x = nodeX(node), y = 0, z = nodeZ(node) + node.sz * along, h = node.sz > 0 ? 0 : Math.PI;
    const seed = r() * 10;
    const make = (x: number, y: number, z: number, h: number, act: Activity = activity): Civilian => ({
      activity: act, x, y, z, h, node, prev: null, speed: 1.1 + r() * 0.7, seed, react: 0, reaction: null, mode: "calm", v: 0, person: null,
    });
    if (activity === "walk") {
      // walkers start part way along the leg toward their first corner
      const c = make(x + (r() - 0.5) * 1.6, 0, z, h);
      c.node = { ...node, i: node.i, j: node.j };
      this.list.push(c);
      return true;
    }
    if (activity === "sit") {
      const i = Math.max(1, Math.min(BLOCKS - 1, node.i)), j = Math.max(0, Math.min(BLOCKS - 1, node.j));
      x = line(i) + node.sx * BENCH;
      z = line(j) + PITCH / 2 + (node.sx < 0 ? 8 : 0) + (r() - 0.5);
      h = node.sx > 0 ? -Math.PI / 2 : Math.PI / 2;
    } else if (activity === "entrance") {
      x = line(node.i) + node.sx * 13.2;
      h = node.sx > 0 ? -Math.PI / 2 : Math.PI / 2;
    } else if (activity === "roof") {
      const roofs = this.city.boxes.filter((b) => b.chunk >= 0 && b.style !== 5 && b.maxY > 10 && b.maxY < 48 && Math.abs(b.minX - px) < 90 && Math.abs(b.minZ - pz) < 90);
      if (!roofs.length) return false;
      const b = roofs[Math.floor(r() * roofs.length)];
      x = b.minX + 1 + r() * (b.maxX - b.minX - 2);
      z = b.minZ + 0.8;
      y = b.maxY;
      h = Math.PI;
    } else x += (r() - 0.5) * 1.8;
    if (this.list.some((c) => Math.hypot(c.x - x, c.z - z) < 1.4)) return false;
    this.list.push(make(x, y, z, h));
    if (activity === "talk") {
      const partner = make(x + 0.15, 0, z + 0.95, Math.PI, "talk");
      partner.h = Math.PI;
      partner.seed = seed + 3.1;
      this.list[this.list.length - 1].h = 0;
      this.list.push(partner);
    }
    return true;
  }

  private responding = false;
  private dispatch(danger: Danger) {
    for (let i = 0; i < 8; i++) {
      const x = danger.x + (i - 3.5) * 7, z = danger.z + Math.min(95, danger.r) + (i % 3) * 4;
      this.list.push({ activity: "responder", x, y: 0, z, h: Math.PI, node: nearestNode(x, z), prev: null, speed: 3.4, seed: i, react: 0, reaction: null, mode: "calm", v: 0, person: null, goal: [danger.x + (i - 3.5) * 9, danger.z + 40 + (i % 3) * 6] });
    }
  }

  update(dt: number, time: number, player: { pos: number[]; vel: number[] }, camera: THREE.Vector3, budget: number, state: CityState | null, danger: Danger | null = null) {
    const [px, py, pz] = player.pos;
    const initial = this.list.length === 0;
    for (let tries = 0; this.list.length < budget && tries < (initial ? budget * 4 : 3); tries++) this.spawn(px, pz, initial);
    if (danger && !this.responding && Math.hypot(px - danger.x, pz - danger.z) < 220) {
      this.responding = true;
      this.dispatch(danger);
    } else if (!danger) this.responding = false;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const c = this.list[i];
      // responders stay for the duration; everyone else streams with the player
      const keep = c.activity === "responder" ? !!danger && Math.hypot(c.x - px, c.z - pz) < 260 : Math.hypot(c.x - px, c.z - pz) <= 125 && i < budget + 1;
      if (!keep) {
        if (c.person) this.pool.release(c.person);
        this.list.splice(i, 1);
      }
    }
    const threats = state?.ents.filter(isThreat) ?? [];
    const scenes = state?.events.filter((e) => e.phase === "active" || e.phase === "secured") ?? [];
    const impact = Math.hypot(...player.vel);
    this.tick++;
    for (let i = 0; i < this.list.length; i++) {
      const c = this.list[i];
      const toPlayer = Math.hypot(c.x - px, c.z - pz);
      const threat = c.y === 0 ? threats.find((t) => Math.hypot(t.x - c.x, t.z - c.z) < 11 && t.s !== "acting") : undefined;
      const scene = c.y === 0 ? scenes.find((e) => Math.hypot(e.x - c.x, e.z - c.z) < 32) : undefined;
      const alarm = c.y === 0 && c.activity !== "responder" && danger && Math.hypot(c.x - danger.x, c.z - danger.z) < danger.r ? danger : undefined;
      c.mode = threat || alarm ? "flee" : scene && c.seed < 4.5 ? "gather" : "calm";
      c.react = Math.max(0, c.react - dt);
      if (toPlayer < 5 && Math.abs(py - c.y) < 3 && !c.react) {
        if (impact > 11) { c.reaction = "react"; c.react = 1.6; }
        else if (c.seed % 3 < 1) { c.reaction = "wave"; c.react = 2.2; }
        else c.react = 0.1;
      }
      let anim: Anim = c.activity === "talk" ? "talk" : c.activity === "phone" ? "phone" : c.activity === "sit" ? "sit" : "idle";
      let lookYaw: number | undefined, lookPitch: number | undefined;
      let vx = 0, vz = 0;
      const from = threat ?? alarm;
      if (c.mode === "flee" && from) {
        const d = Math.hypot(c.x - from.x, c.z - from.z) || 1;
        vx = ((c.x - from.x) / d) * 4.2;
        vz = ((c.z - from.z) / d) * 4.2;
        anim = "flee";
      } else if (c.activity === "responder" && c.goal) {
        const d = Math.hypot(c.goal[0] - c.x, c.goal[1] - c.z);
        if (d > 1.2) {
          vx = ((c.goal[0] - c.x) / d) * c.speed;
          vz = ((c.goal[1] - c.z) / d) * c.speed;
          anim = "run";
        } else {
          // on station: wave people away from the danger
          anim = c.seed % 2 ? "wave" : "talk";
          c.h = 0;
        }
      } else if (c.mode === "gather" && scene) {
        const dx = scene.x - c.x, dz = scene.z - c.z, d = Math.hypot(dx, dz) || 1;
        const want = 11 + c.seed % 3 * 2;
        if (d > want + 1.5) { vx = (dx / d) * 1.7; vz = (dz / d) * 1.7; anim = "walk"; }
        else if (d < want - 2) { vx = (-dx / d) * 1.7; vz = (-dz / d) * 1.7; anim = "walk"; }
        else { anim = c.seed % 1 < 0.45 ? "phone" : "look"; c.h = Math.atan2(dx, dz); lookYaw = 0; }
      } else if (c.activity === "park" && c.goal) {
        const d = Math.hypot(c.goal[0] - c.x, c.goal[1] - c.z);
        if (d < 1) {
          if (this.r() < dt * 0.15) c.goal = [Math.max(PARK.minX, Math.min(PARK.maxX, c.x + (this.r() - 0.5) * 40)), Math.max(PARK.minZ, Math.min(PARK.maxZ, c.z + (this.r() - 0.5) * 40))];
        } else {
          vx = ((c.goal[0] - c.x) / d) * c.speed;
          vz = ((c.goal[1] - c.z) / d) * c.speed;
          anim = "walk";
        }
      } else if (c.activity === "walk" || c.activity === "patrol") {
        if ((c.wait ?? 0) > 0) c.wait! -= dt;
        const tx = nodeX(c.node), tz = nodeZ(c.node);
        const d = Math.hypot(tx - c.x, tz - c.z);
        if ((c.wait ?? 0) > 0) anim = "idle";
        else if (d < 0.9) {
          if (c.activity === "patrol" && this.r() < 0.35) c.wait = 6 + this.r() * 8;
          const options = neighbors(c.node).filter((n) => !c.prev || n.i !== c.prev.i || n.j !== c.prev.j || n.sx !== c.prev.sx || n.sz !== c.prev.sz);
          const next = options[Math.floor(this.r() * options.length)];
          if (next && mayCross(c.node, next, time)) { c.prev = c.node; c.node = next; }
          else anim = "idle";
        } else {
          vx = ((tx - c.x) / d) * c.speed;
          vz = ((tz - c.z) / d) * c.speed;
          anim = "walk";
        }
      }
      // keep people from walking through each other or the hero
      if (vx || vz) {
        for (let j = 0; j < this.list.length; j++) {
          const o = this.list[j];
          if (o === c || Math.abs(o.x - c.x) > 0.9 || Math.abs(o.z - c.z) > 0.9 || o.y !== c.y) continue;
          const d = Math.hypot(c.x - o.x, c.z - o.z) || 0.1;
          if (d < 0.8) { vx += ((c.x - o.x) / d) * (0.8 - d) * 3; vz += ((c.z - o.z) / d) * (0.8 - d) * 3; }
        }
        if (toPlayer < 1 && py < 2) { vx += (c.x - px) * 2; vz += (c.z - pz) * 2; }
        if (!blocked(this.city, c.x + vx * dt, c.z)) c.x += vx * dt;
        if (!blocked(this.city, c.x, c.z + vz * dt)) c.z += vz * dt;
        const want = Math.atan2(vx, vz);
        c.h += Math.atan2(Math.sin(want - c.h), Math.cos(want - c.h)) * Math.min(1, dt * 7);
      }
      c.v = Math.hypot(vx, vz);
      if (c.react > 0.2 && c.reaction && c.mode !== "flee") {
        anim = c.reaction;
        c.h = Math.atan2(px - c.x, pz - c.z);
        lookYaw = 0;
      } else if (toPlayer < 9 && c.v < 2 && c.activity !== "talk") {
        const rel = Math.atan2(Math.sin(Math.atan2(px - c.x, pz - c.z) - c.h), Math.cos(Math.atan2(px - c.x, pz - c.z) - c.h));
        if (Math.abs(rel) < 1.5) { lookYaw = rel; lookPitch = -Math.atan2(py - c.y, toPlayer) * 0.7; }
      }

      const camD = Math.hypot(c.x - camera.x, c.y - camera.y, c.z - camera.z);
      if (camD > 110) {
        if (c.person) { this.pool.release(c.person); c.person = null; }
        continue;
      }
      c.person ??= this.pool.acquire(c.activity === "responder" ? RESPONDERS[c.seed % 4] : c.activity === "patrol" ? POLICE_LOOKS[Math.floor(c.seed) % POLICE_LOOKS.length] : LOOKS[Math.floor(c.seed * 4 + i) % LOOKS.length]);
      c.person.dist += c.v * dt;
      c.person.group.position.set(c.x, c.y, c.z);
      c.person.group.rotation.y = c.h;
      c.person.animate(dt, anim, time, { speed: c.v, seed: c.seed, lookYaw, lookPitch }, camD);
    }
  }
}
