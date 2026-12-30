import * as THREE from "three";

const SEG = 40;
const SIDES = 6;

/** A braided line rebuilt each frame between the wrist emitter and the anchor. */
export class WebLine {
  readonly mesh: THREE.Mesh;
  private pos = new Float32Array((SEG + 1) * SIDES * 3 * 2);
  private age = 1;
  private fade = 0;
  private from = new THREE.Vector3();
  private to = new THREE.Vector3();
  private splat: THREE.LineSegments;
  private mat = new THREE.MeshBasicMaterial({ color: 0xeef6ff, transparent: true });

  constructor(parent: THREE.Object3D) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    const idx: number[] = [];
    for (let strand = 0; strand < 2; strand++)
      for (let i = 0; i < SEG; i++)
        for (let s = 0; s < SIDES; s++) {
          const base = strand * (SEG + 1) * SIDES;
          const a = base + i * SIDES + s, b = base + i * SIDES + ((s + 1) % SIDES);
          idx.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
        }
    geo.setIndex(idx);
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;

    const pts: number[] = [];
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      const r = 0.7 + ((i * 7) % 5) * 0.12;
      pts.push(0, 0, 0, Math.cos(a) * r, Math.sin(a) * r, 0);
      const b = ((i + 1) / 9) * Math.PI * 2;
      for (const k of [0.35, 0.65]) pts.push(Math.cos(a) * k, Math.sin(a) * k, 0, Math.cos(b) * k, Math.sin(b) * k, 0);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    this.splat = new THREE.LineSegments(sg, new THREE.LineBasicMaterial({ color: 0xffffff }));
    this.splat.visible = false;
    parent.add(this.mesh, this.splat);
  }

  clear() {
    this.fade = 0;
    this.mesh.visible = this.splat.visible = false;
  }

  fire(anchor: THREE.Vector3, eye: THREE.Vector3) {
    this.age = 0;
    this.fade = 1;
    this.to.copy(anchor);
    this.splat.position.copy(anchor).addScaledVector(eye.clone().sub(anchor).normalize(), 0.15);
    this.splat.lookAt(eye);
  }

  /** `from` = emitter in world space; active=false lets the loose line drift and fade. */
  update(dt: number, from: THREE.Vector3 | null, active: boolean) {
    this.age += dt;
    if (from && active) {
      this.from.copy(from);
      this.fade = 1;
    } else {
      this.fade = Math.max(0, this.fade - dt * 3);
      this.from.y -= dt * 8;
      this.from.lerp(this.to, dt * 2);
    }
    this.mesh.visible = this.fade > 0;
    this.splat.visible = this.fade > 0 && this.age > 0.1;
    if (!this.mesh.visible) return;
    this.mat.opacity = this.fade * 0.95;
    const reach = Math.min(1, this.age / 0.11);
    const dir = this.to.clone().sub(this.from);
    const len = dir.length();
    dir.normalize();
    const u = new THREE.Vector3(0, 1, 0).cross(dir);
    if (u.lengthSq() < 1e-4) u.set(1, 0, 0);
    u.normalize();
    const v = dir.clone().cross(u);
    const wave = Math.max(0, 1 - this.age / 0.35);
    const sag = active ? 0 : (1 - this.fade) * len * 0.08;
    const p = new THREE.Vector3();
    let o = 0;
    for (let strand = 0; strand < 2; strand++)
      for (let i = 0; i <= SEG; i++) {
        const t = (i / SEG) * reach;
        const twist = t * len * 2.2 + strand * Math.PI;
        const braid = Math.min(0.022, t * len * 0.02);
        p.copy(this.from).addScaledVector(dir, t * len);
        p.addScaledVector(u, Math.cos(twist) * braid + Math.sin(t * 24 - this.age * 40) * wave * 0.22 * Math.sin(Math.PI * t));
        p.addScaledVector(v, Math.sin(twist) * braid);
        p.y -= Math.sin(Math.PI * t) * sag;
        // thin near the hand, a little thicker with distance so it stays visible
        const radius = 0.0028 + Math.min(0.03, t * len * 0.0007);
        for (let s = 0; s < SIDES; s++) {
          const a = (s / SIDES) * Math.PI * 2;
          this.pos[o++] = p.x + (u.x * Math.cos(a) + v.x * Math.sin(a)) * radius;
          this.pos[o++] = p.y + (u.y * Math.cos(a) + v.y * Math.sin(a)) * radius;
          this.pos[o++] = p.z + (u.z * Math.cos(a) + v.z * Math.sin(a)) * radius;
        }
      }
    this.mesh.geometry.getAttribute("position").needsUpdate = true;
  }
}

/** Dust puffs, impact sparks, wind streaks and rain. */
export class Effects {
  readonly group = new THREE.Group();
  private dust: THREE.Points;
  private dustVel: Float32Array;
  private dustLife: Float32Array;
  private next = 0;
  private streaks: THREE.LineSegments;
  private rain: THREE.LineSegments;
  private rainTime = { value: 0 };
  private readonly N = 900;
  private sparkGeo = new THREE.BufferGeometry();
  private sparkVel = new Float32Array(400 * 3);
  private sparkLife = new Float32Array(400);
  private sparkNext = 0;
  private waves: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; age: number; radius: number }[] = [];
  private tint = new THREE.Color();

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.N * 3).fill(-999), 3));
    this.dustVel = new Float32Array(this.N * 3);
    this.dustLife = new Float32Array(this.N);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext("2d")!;
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, "rgba(255,255,255,0.8)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    this.dust = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.9, map: new THREE.CanvasTexture(canvas), transparent: true, opacity: 0.55, depthWrite: false, color: 0xc9bda8 }));
    this.dust.frustumCulled = false;

    const s = new THREE.BufferGeometry();
    const sp = new Float32Array(90 * 6);
    for (let i = 0; i < 90; i++) {
      const a = Math.random() * Math.PI * 2, r = 2 + Math.random() * 7, z = -Math.random() * 30;
      sp.set([Math.cos(a) * r, Math.sin(a) * r, z, Math.cos(a) * r, Math.sin(a) * r, z - 2.5], i * 6);
    }
    s.setAttribute("position", new THREE.BufferAttribute(sp, 3));
    this.streaks = new THREE.LineSegments(s, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
    this.streaks.frustumCulled = false;

    const drops = 2600;
    const rp = new Float32Array(drops * 6), tail = new Float32Array(drops * 2);
    for (let i = 0; i < drops; i++) {
      const x = Math.random() * 60, y = Math.random() * 40, z = Math.random() * 60;
      rp.set([x, y, z, x, y, z], i * 6);
      tail[i * 2 + 1] = 1;
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute("position", new THREE.BufferAttribute(rp, 3));
    rg.setAttribute("tail", new THREE.BufferAttribute(tail, 1));
    this.rain = new THREE.LineSegments(rg, new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uTime: this.rainTime },
      vertexShader: "uniform float uTime; attribute float tail; void main(){ vec3 p = position; p.y -= uTime*32.0; vec3 c = cameraPosition; p = mod(p - c + vec3(30.0,20.0,30.0), vec3(60.0,40.0,60.0)) + c - vec3(30.0,20.0,30.0); p.y += tail*0.8; gl_Position = projectionMatrix*viewMatrix*vec4(p,1.0); }",
      fragmentShader: "void main(){ gl_FragColor = vec4(0.72,0.8,0.9,0.34); }",
    }));
    this.rain.frustumCulled = false;
    this.group.add(this.dust, this.streaks, this.rain);
  }

  /** coloured energy motes for abilities and web technology */
  sparks(at: THREE.Vector3, count: number, color: number, power = 3, spread = 0.3) {
    this.initExtras();
    const p = this.sparkGeo.getAttribute("position") as THREE.BufferAttribute;
    const c = this.sparkGeo.getAttribute("color") as THREE.BufferAttribute;
    this.tint.set(color);
    for (let k = 0; k < count; k++) {
      const i = this.sparkNext++ % this.sparkLife.length;
      p.setXYZ(i, at.x + (Math.random() - 0.5) * spread, at.y + (Math.random() - 0.5) * spread, at.z + (Math.random() - 0.5) * spread);
      c.setXYZ(i, this.tint.r, this.tint.g, this.tint.b);
      this.sparkVel.set([(Math.random() - 0.5) * power, (Math.random() - 0.3) * power, (Math.random() - 0.5) * power], i * 3);
      this.sparkLife[i] = 0.25 + Math.random() * 0.45;
    }
    c.needsUpdate = p.needsUpdate = true;
  }

  /** an expanding ground ring */
  shockwave(at: THREE.Vector3, radius: number, color = 0xe8d8bd) {
    this.initExtras();
    const w = this.waves.reduce((a, b) => (b.age > a.age ? b : a));
    w.age = 0;
    w.radius = radius;
    w.mat.color.set(color);
    w.mesh.position.copy(at).y += 0.15;
  }

  private initExtras() {
    if (this.waves.length) return;
    this.sparkGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(400 * 3).fill(-999), 3));
    this.sparkGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(400 * 3), 3));
    const dot = document.createElement("canvas");
    dot.width = dot.height = 32;
    const g = dot.getContext("2d")!;
    const fade = g.createRadialGradient(16, 16, 1, 16, 16, 15);
    fade.addColorStop(0, "#fff");
    fade.addColorStop(1, "#0000");
    g.fillStyle = fade;
    g.fillRect(0, 0, 32, 32);
    const material = new THREE.PointsMaterial({ size: 0.16, map: new THREE.CanvasTexture(dot), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    // a mote drifting past the lens must never fill the screen
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace("#include <fog_vertex>", "#include <fog_vertex>\ngl_PointSize = min(gl_PointSize, 16.0);");
    };
    const points = new THREE.Points(this.sparkGeo, material);
    points.frustumCulled = false;
    this.group.add(points);
    const geo = new THREE.RingGeometry(0.82, 1, 56).rotateX(-Math.PI / 2);
    for (let i = 0; i < 5; i++) {
      const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.waves.push({ mesh, mat, age: 9, radius: 1 });
    }
  }

  burst(at: THREE.Vector3, count: number, power: number) {
    const p = this.dust.geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let k = 0; k < count; k++) {
      const i = this.next++ % this.N;
      const a = Math.random() * Math.PI * 2, s = power * (0.4 + Math.random());
      p.setXYZ(i, at.x + Math.cos(a) * 0.4, at.y + 0.1, at.z + Math.sin(a) * 0.4);
      this.dustVel.set([Math.cos(a) * s, 0.4 + Math.random() * 1.4, Math.sin(a) * s], i * 3);
      this.dustLife[i] = 0.5 + Math.random() * 0.5;
    }
  }

  update(dt: number, time: number, camera: THREE.Camera, velocity: THREE.Vector3, amount: number, rain: number) {
    for (const w of this.waves) {
      w.age += dt;
      const u = w.age / 0.55;
      w.mesh.visible = u < 1;
      if (u >= 1) continue;
      w.mesh.scale.setScalar(0.4 + w.radius * (1 - Math.pow(1 - u, 3)));
      w.mat.opacity = 0.8 * (1 - u);
    }
    if (this.waves.length) {
      const sp = this.sparkGeo.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < this.sparkLife.length; i++) {
        if (this.sparkLife[i] <= 0) continue;
        this.sparkLife[i] -= dt;
        if (this.sparkLife[i] <= 0) sp.setXYZ(i, 0, -999, 0);
        else sp.setXYZ(i, sp.getX(i) + this.sparkVel[i * 3] * dt, sp.getY(i) + this.sparkVel[i * 3 + 1] * dt, sp.getZ(i) + this.sparkVel[i * 3 + 2] * dt);
      }
      sp.needsUpdate = true;
    }
    const p = this.dust.geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < this.N; i++) {
      if (this.dustLife[i] <= 0) continue;
      this.dustLife[i] -= dt;
      if (this.dustLife[i] <= 0) p.setXYZ(i, 0, -999, 0);
      else {
        p.setXYZ(i, p.getX(i) + this.dustVel[i * 3] * dt, p.getY(i) + this.dustVel[i * 3 + 1] * dt, p.getZ(i) + this.dustVel[i * 3 + 2] * dt);
        this.dustVel[i * 3] *= 0.94;
        this.dustVel[i * 3 + 2] *= 0.94;
      }
    }
    p.needsUpdate = true;

    const speed = velocity.length();
    const mat = this.streaks.material as THREE.LineBasicMaterial;
    mat.opacity = Math.max(0, Math.min(0.32, (speed - 24) / 110)) * amount;
    this.streaks.visible = mat.opacity > 0.01;
    if (this.streaks.visible) {
      this.streaks.position.copy(camera.position);
      this.streaks.lookAt(camera.position.clone().sub(velocity));
      const a = this.streaks.geometry.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < a.count; i += 2) {
        let z = a.getZ(i) + speed * dt * 0.8;
        if (z > 2) z -= 32;
        a.setZ(i, z);
        a.setZ(i + 1, z - 1 - speed * 0.04);
      }
      a.needsUpdate = true;
    }
    this.rain.visible = rain > 0.05 && amount > 0;
    this.rainTime.value = time;
  }
}
