import * as THREE from "three";

export type TimeSetting = "cycle" | "morning" | "noon" | "golden" | "night";

const lerpC = (a: number, b: number, t: number, out: THREE.Color) => out.set(a).lerp(tmp.set(b), t);
const tmp = new THREE.Color();
const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class Sky {
  readonly group = new THREE.Group();
  readonly sun = new THREE.DirectionalLight(0xffffff, 3);
  readonly hemi = new THREE.HemisphereLight(0xbdd6ff, 0x5a4a3a, 1);
  readonly fog = new THREE.Fog(0xaec4d8, 150, 1500);
  readonly sunDir = new THREE.Vector3();
  night = 0;
  private uniforms = {
    uSun: { value: new THREE.Vector3(0, 1, 0) },
    uTop: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uSunColor: { value: new THREE.Color() },
    uNight: { value: 0 },
    uCloud: { value: 0.5 },
    uTime: { value: 0 },
    uOmen: { value: 0 },
  };
  /** 0..1: the sky turns during a major incursion */
  omen = 0;
  private dome: THREE.Mesh;
  private pmrem: THREE.PMREMGenerator;
  private envScene = new THREE.Scene();
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private envAt = -1;

  constructor(renderer: THREE.WebGLRenderer) {
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: "varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix*modelViewMatrix*vec4(position,1.0); gl_Position = p.xyww; }",
      fragmentShader: /* glsl */ `
        uniform vec3 uSun, uTop, uHorizon, uSunColor; uniform float uNight, uCloud, uTime, uOmen; varying vec3 vD;
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+1.0),f.x), f.y); }
        float fbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<5;i++){ s+=a*n(p); p*=2.03; a*=0.5; } return s; }
        void main(){
          vec3 d = normalize(vD);
          vec3 col = mix(uHorizon, uTop, pow(clamp(d.y,0.0,1.0), 0.55));
          float s = max(dot(d, uSun), 0.0);
          col += uSunColor * (pow(s, 900.0)*9.0 + pow(s, 24.0)*0.35 + pow(s, 4.0)*0.12) * (1.0-uNight*0.8);
          if (d.y > 0.0) {
            vec2 p = d.xz/(d.y+0.16)*1.6 + uTime*0.004;
            float c = smoothstep(0.72-uCloud*0.35, 0.95-uCloud*0.2, fbm(p) );
            float shade = fbm(p + uSun.xz*0.18);
            vec3 cc = mix(uHorizon*1.25 + uSunColor*0.25, uTop*0.9 + 0.12, smoothstep(0.4,0.75,shade));
            col = mix(col, cc, c*smoothstep(0.0,0.14,d.y)*0.9);
            float star = step(0.9975, h(floor(d.xz/(d.y+0.3)*420.0)));
            col += star*uNight*(1.0-c)*smoothstep(0.1,0.4,d.y);
          }
          if (uOmen > 0.001) {
            vec3 dusk = mix(vec3(0.42,0.08,0.2), vec3(0.07,0.02,0.16), clamp(d.y*1.6,0.0,1.0));
            float swirl = fbm(d.xz/(abs(d.y)+0.22)*2.2 + vec2(uTime*0.05, -uTime*0.03));
            dusk += vec3(0.55,0.08,0.45) * smoothstep(0.55,0.85,swirl) * smoothstep(0.02,0.3,d.y);
            col = mix(col, dusk, uOmen*0.82);
          }
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(100, 40, 24), mat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.group.add(this.dome, this.sun, this.sun.target, this.hemi);
    this.sun.castShadow = true;
    const c = this.sun.shadow.camera;
    c.left = c.bottom = -110;
    c.right = c.top = 110;
    c.near = 10;
    c.far = 900;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.6;
  }

  /** hour in [0,24) */
  update(hour: number, rain: number, time: number, focus: THREE.Vector3, renderer: THREE.WebGLRenderer): THREE.Texture | null {
    const a = ((hour - 6) / 12) * Math.PI;
    const elev = Math.sin(a);
    this.sunDir.set(Math.cos(a) * 0.82, Math.max(elev, -0.3) * 0.92, 0.45).normalize();
    const day = smooth(-0.08, 0.2, elev);
    const gold = 1 - smooth(0.1, 0.6, elev);
    this.night = 1 - day;
    const u = this.uniforms;
    u.uSun.value.copy(this.sunDir);
    lerpC(0x3f7fc4, 0x6a78a8, gold, u.uTop.value).lerp(tmp.set(0x050a1c), this.night).lerp(tmp.set(0x59636e), rain * 0.8 * day);
    lerpC(0xbcd4e6, 0xf0a878, gold, u.uHorizon.value).lerp(tmp.set(0x161d38), this.night).lerp(tmp.set(0x7b848c), rain * 0.8 * day);
    lerpC(0xfff1d8, 0xffa850, gold, u.uSunColor.value).multiplyScalar(1 - rain * 0.85);
    u.uNight.value = this.night;
    u.uCloud.value = 0.45 + rain * 0.55;
    u.uTime.value = time;

    const moon = this.night > 0.6;
    this.sun.color.copy(moon ? tmp.set(0x8ba6e0) : u.uSunColor.value);
    this.sun.intensity = moon ? 0.55 : 3.4 * day * (1 - rain * 0.75);
    const dir = moon ? new THREE.Vector3(-0.4, 0.8, -0.3).normalize() : this.sunDir;
    // snap to a grid so shadow edges do not crawl
    const fx = Math.round(focus.x / 4) * 4, fy = Math.round(focus.y / 4) * 4, fz = Math.round(focus.z / 4) * 4;
    this.sun.target.position.set(fx, fy, fz);
    this.sun.position.set(fx + dir.x * 420, fy + dir.y * 420, fz + dir.z * 420);
    this.hemi.color.copy(u.uTop.value).lerp(tmp.set(0xffffff), 0.45);
    this.hemi.intensity = 0.55 + 0.75 * day;
    u.uOmen.value = this.omen;
    this.fog.color.copy(u.uHorizon.value).lerp(tmp.set(0x4a1c38), this.omen * 0.75);
    this.sun.color.lerp(tmp.set(0xd978c8), this.omen * 0.6);
    this.hemi.color.lerp(tmp.set(0xb070d0), this.omen * 0.55);
    this.fog.near = 180 - rain * 150;
    this.fog.far = 1900 - rain * 1350;
    this.dome.position.copy(focus);

    const key = Math.round(hour * 2) + (rain > 0.3 ? 100 : 0);
    if (key !== this.envAt) {
      this.envAt = key;
      const copy = new THREE.Mesh(this.dome.geometry, this.dome.material);
      const floor = new THREE.Mesh(
        new THREE.CircleGeometry(95, 32).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(0x4a443c).multiplyScalar(0.2 + day * 0.8) }),
      );
      floor.position.y = -12;
      this.envScene.clear();
      this.envScene.add(copy, floor);
      const old = this.envTarget;
      const prev = renderer.toneMapping;
      renderer.toneMapping = THREE.NoToneMapping;
      this.envTarget = this.pmrem.fromScene(this.envScene, 0.02, 0.1, 300);
      renderer.toneMapping = prev;
      old?.dispose();
      floor.geometry.dispose();
      (floor.material as THREE.Material).dispose();
      return this.envTarget.texture;
    }
    return null;
  }

  dispose() {
    this.envTarget?.dispose();
    this.pmrem.dispose();
  }
}
