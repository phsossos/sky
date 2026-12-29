import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { BLOCKS, CHUNK_BLOCKS, HALF, PITCH, rng, type City } from "./cityData";

export interface WorldUniforms {
  uNight: { value: number };
  uTime: { value: number };
  uDetail: { value: number };
  uWet: { value: number };
}

const NOISE = /* glsl */ `
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+1.0),f.x), f.y); }
float band(float x, float a, float b){ float w = fwidth(x)+1e-5; return smoothstep(a-w,a+w,x) - smoothstep(b-w,b+w,x); }
`;

/** Procedural facades: windows, frames, piers, storefronts and roofs from world position. */
function facadeMaterial(u: WorldUniforms) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 aStyle;\nvarying vec3 vW; varying vec3 vWN; varying vec3 vStyle;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vW = wp.xyz; vWN = normal; vStyle = aStyle;`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uNight, uDetail; varying vec3 vW; varying vec3 vWN; varying vec3 vStyle;\n" + NOISE)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float style = floor(vStyle.x+0.5), seed = vStyle.y;
        vec3 col; float rough = 0.85, metal = 0.0; vec3 glow = vec3(0.0); float bumpH = 0.0;
        bool roof = vWN.y > 0.5;
        float u_ = abs(vWN.x) > 0.5 ? vW.z : vW.x;
        float y = vW.y;
        vec3 wall = style < 0.5 ? mix(vec3(0.33,0.11,0.065), vec3(0.45,0.22,0.12), fract(seed*7.3))
                  : style < 1.5 ? mix(vec3(0.20,0.27,0.34), vec3(0.34,0.40,0.45), fract(seed*3.1))
                  : style < 2.5 ? mix(vec3(0.46,0.40,0.31), vec3(0.60,0.56,0.49), fract(seed*5.7))
                  : style < 3.5 ? mix(vec3(0.38,0.27,0.17), vec3(0.55,0.43,0.28), fract(seed*9.1))
                  : style < 4.5 ? mix(vec3(0.06,0.065,0.075), vec3(0.14,0.13,0.13), fract(seed*4.3))
                  : vec3(0.24,0.23,0.22);
        float detailFade = 1.0 - smoothstep(0.12, 0.6, fwidth(u_) + fwidth(y));
        if (roof) {
          col = mix(vec3(0.16,0.155,0.15), vec3(0.3,0.28,0.25), vnoise(vW.xz*0.13+seed*9.0));
          col *= 0.85 + 0.3*vnoise(vW.xz*2.5)*detailFade;
          if (fract(seed*13.0) > 0.8) col = mix(col, vec3(0.09,0.22,0.2), 0.75);
          rough = 0.95;
        } else if (style > 4.5) {
          col = wall * (0.85 + 0.3*vnoise(vec2(u_, y)*0.6));
          col *= 1.0 - 0.18*band(fract(y/1.2), 0.0, 0.08)*detailFade;
        } else {
          float bay = style < 0.5 ? 3.1 : style < 1.5 ? 1.9 : style < 2.5 ? 2.6 : style < 3.5 ? 2.9 : 2.2;
          float fx = fract(u_/bay), fy = fract(y/3.4);
          vec2 id = vec2(floor(u_/bay), floor(y/3.4));
          vec4 wr = style < 0.5 ? vec4(0.27,0.73,0.22,0.78)
                  : style < 1.5 ? vec4(0.035,0.965,0.07,0.99)
                  : style < 2.5 ? vec4(0.2,0.8,0.16,0.88)
                  : style < 3.5 ? vec4(0.28,0.72,0.14,0.86)
                  : vec4(0.06,0.94,0.24,0.9);
          float win = band(fx, wr.x, wr.y) * band(fy, wr.z, wr.w);
          float cover = (wr.y-wr.x)*(wr.w-wr.z);
          float far = smoothstep(0.35, 0.9, max(fwidth(u_/bay), fwidth(y/3.4)));
          win = mix(win, cover, far);
          col = wall;
          if (style < 0.5) {
            vec2 br = vec2(u_/0.5 + 0.5*mod(floor(y/0.17),2.0), y/0.17);
            float mortar = max(band(fract(br.x),0.0,0.07), band(fract(br.y),0.0,0.16));
            col = mix(col*(0.82+0.36*h21(floor(br))), vec3(0.42,0.34,0.27), mortar*0.55*detailFade);
          } else col *= 0.9 + 0.2*vnoise(vec2(u_*0.9, y*0.9));
          // lintels and sills
          if (style < 1.0 || style > 1.5) {
            float trim = band(fx, wr.x-0.05, wr.y+0.05) * max(band(fy, wr.z-0.07, wr.z), band(fy, wr.w, wr.w+0.06));
            col = mix(col, vec3(0.62,0.57,0.48), trim*detailFade*uDetail);
            bumpH += trim*0.05*detailFade;
          }
          // vertical piers
          if (style > 1.5 && style < 3.5) {
            float pier = 1.0 - band(fx, 0.13, 0.87);
            col *= 1.0 + pier*0.16;
            bumpH += pier*0.12*detailFade;
          }
          col *= 1.0 - 0.3*band(fy, 0.0, 0.045)*detailFade;
          float h = h21(id + seed*91.7);
          vec3 glass = mix(vec3(0.035,0.05,0.07), vec3(0.14,0.2,0.27), h*0.7 + fy*0.3);
          if (style > 0.5 && style < 1.5) {
            float tint = fract(seed*17.0);
            vec3 sky = tint < 0.34 ? vec3(0.34,0.52,0.72) : tint < 0.6 ? vec3(0.28,0.55,0.52) : tint < 0.8 ? vec3(0.66,0.50,0.32) : vec3(0.55,0.58,0.62);
            glass = mix(wall, sky, 0.6 + 0.25*h);
          }
          if (h > 0.82 && style < 3.5 && !(style > 0.5 && style < 1.5)) glass = mix(glass, vec3(0.55,0.47,0.33), band(fy, 0.55, wr.w)); // blinds
          float mullion = (band(fx, 0.485, 0.515) + band(fy, 0.56, 0.585)) * detailFade;
          glass = mix(glass, wall*0.5, clamp(mullion,0.0,1.0)*(style < 1.5 && style > 0.5 ? 0.4 : 1.0));
          col = mix(col, glass, win);
          rough = mix(rough, style > 0.5 && style < 1.5 ? 0.06 : 0.14, win);
          metal = mix(0.0, style > 0.5 && style < 1.5 ? 0.85 : 0.45, win);
          bumpH -= win*0.09*detailFade;
          float lit = step(0.64, h21(id*1.7 + seed*13.0));
          glow = mix(vec3(1.0,0.72,0.38), vec3(0.65,0.8,1.0), step(0.8, h)) * win * lit * uNight * 1.35;
          // street-level storefronts
          if (y < 4.6) {
            float sf = fract(u_/6.0);
            float pane = band(sf, 0.08, 0.92) * band(y, 0.5, 3.3);
            col = mix(wall*0.55, vec3(0.05,0.07,0.09), pane);
            float sign_ = band(y, 3.55, 4.25) * band(sf, 0.12, 0.88);
            vec3 sc = 0.5+0.5*cos(6.283*(h21(vec2(floor(u_/6.0), seed))+vec3(0.0,0.33,0.67)));
            col = mix(col, sc*0.45, sign_);
            glow = vec3(1.0,0.8,0.5)*pane*uNight*0.8 + sc*sign_*uNight;
            rough = mix(0.8, 0.1, pane); metal = pane*0.4;
          }
          // cheap ambient occlusion near the street
          col *= 0.55 + 0.45*smoothstep(0.0, 26.0, y);
        }
        diffuseColor.rgb *= col;`,
      )
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = rough;")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = metal;")
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        if (uDetail > 0.5) {
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
          vec2 dh = vec2(dFdx(bumpH), dFdy(bumpH));
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1) * faceDirection;
          normal = normalize(abs(det)*normal - sign(det)*(dh.x*r1 + dh.y*r2)*0.6);
        }`,
      )
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += glow;");
  };
  return mat;
}

/** Street grid, sidewalks, crosswalks and park lawn from world position. */
function groundMaterial(u: WorldUniforms) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.92 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vW;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = (modelMatrix*vec4(position,1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uWet, uNight; varying vec3 vW;\n" + NOISE)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        vec2 m = mod(vW.xz + ${HALF.toFixed(1)}, ${PITCH.toFixed(1)});
        vec2 d = min(m, ${PITCH.toFixed(1)} - m); // distance to street centreline
        float roadX = 1.0 - smoothstep(6.4, 6.6, d.x), roadZ = 1.0 - smoothstep(6.4, 6.6, d.y);
        float road = max(roadX, roadZ);
        float walk = max(1.0 - smoothstep(9.9,10.1,d.x), 1.0 - smoothstep(9.9,10.1,d.y));
        float n = vnoise(vW.xz*0.35), fine = vnoise(vW.xz*5.0);
        vec3 col = vec3(0.19,0.18,0.165)*(0.85+0.3*n);
        vec2 slab = fract(vW.xz/2.4);
        vec3 side = vec3(0.36,0.35,0.33)*(0.85+0.25*n) * (1.0 - 0.25*max(band(slab.x,0.0,0.025), band(slab.y,0.0,0.025)));
        col = mix(col, side, walk);
        vec3 asphalt = vec3(0.055,0.058,0.064)*(0.8+0.4*n+0.25*fine);
        col = mix(col, asphalt, road);
        float yellow = 0.0, white = 0.0;
        if (roadX > 0.5 && d.y > 14.0) { yellow = band(d.x, 0.18, 0.34); white = band(d.x, 3.2, 3.38)*step(0.45, fract(vW.z/7.0)); }
        if (roadZ > 0.5 && d.x > 14.0) { yellow = band(d.y, 0.18, 0.34); white = band(d.y, 3.2, 3.38)*step(0.45, fract(vW.x/7.0)); }
        if (roadX > 0.5 && d.y > 10.4 && d.y < 13.6) white = step(0.5, fract(vW.x/1.3));
        if (roadZ > 0.5 && d.x > 10.4 && d.x < 13.6) white = step(0.5, fract(vW.z/1.3));
        col = mix(col, vec3(0.75,0.52,0.05), yellow);
        col = mix(col, vec3(0.68), white*0.85);
        // central park lawn and pond
        if (vW.x > ${(-HALF + 9 * PITCH + 10).toFixed(1)} && vW.x < ${(-HALF + 13 * PITCH - 10).toFixed(1)} && vW.z > ${(-HALF + 3 * PITCH + 10).toFixed(1)} && vW.z < ${(-HALF + 8 * PITCH - 10).toFixed(1)}) {
          vec3 grass = mix(vec3(0.055,0.13,0.025), vec3(0.19,0.24,0.055), vnoise(vW.xz*0.06)) * (0.8+0.4*fine);
          float path = 1.0 - smoothstep(1.6, 2.2, abs(vW.x - (-45.0) - sin(vW.z*0.025)*55.0));
          col = mix(grass, vec3(0.34,0.27,0.17), path);
          float pond = 1.0 - smoothstep(0.96, 1.0, length((vW.xz - vec2(20.0,-450.0))/vec2(62.0,38.0)));
          col = mix(col, vec3(0.02,0.08,0.1), pond);
        }
        diffuseColor.rgb *= col * (1.0 - uWet*0.35);`,
      )
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(0.93, 0.12 + 0.5*vnoise(vW.xz*0.2), uWet);");
  };
  return mat;
}

function waterMaterial(u: WorldUniforms) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x173747, roughness: 0.12, metalness: 0.65 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vW;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = (modelMatrix*vec4(position,1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uTime; varying vec3 vW;\n" + NOISE)
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        vec2 p = vW.xz*0.09;
        float nx = vnoise(p + uTime*0.35) + vnoise(p*2.7 - uTime*0.5) - 1.0;
        float nz = vnoise(p.yx*1.3 - uTime*0.3) + vnoise(p.yx*3.1 + uTime*0.4) - 1.0;
        normal = normalize(normal + (viewMatrix*vec4(nx,0.0,nz,0.0)).xyz*0.16);`,
      );
  };
  return mat;
}

const paint = (geo: THREE.BufferGeometry, color: number) => {
  const c = new THREE.Color(color);
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.getAttribute("position").count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(a, 3));
  g.deleteAttribute("uv");
  return g;
};
const part = (g: THREE.BufferGeometry, color: number, x: number, y: number, z: number) => paint(g.translate(x, y, z), color);

function waterTowerGeo() {
  const parts = [
    part(new THREE.CylinderGeometry(2.2, 2.2, 4, 18), 0x6b4a30, 0, 5.2, 0),
    part(new THREE.ConeGeometry(2.45, 1.5, 18), 0x3c2e22, 0, 7.95, 0),
    ...[3.6, 4.7, 5.8, 6.9].map((y) => part(new THREE.TorusGeometry(2.22, 0.05, 4, 24).rotateX(Math.PI / 2), 0x222222, 0, y, 0)),
  ];
  for (const x of [-1.4, 1.4]) for (const z of [-1.4, 1.4]) parts.push(part(new THREE.CylinderGeometry(0.09, 0.09, 3.3, 6), 0x2b2b2e, x, 1.65, z));
  return mergeGeometries(parts)!;
}
function acGeo() {
  return mergeGeometries([
    part(new THREE.BoxGeometry(2.2, 1, 1.5), 0xa9adaf, 0, 0.5, 0),
    part(new THREE.CylinderGeometry(0.55, 0.55, 0.16, 14), 0x33363a, -0.45, 1.06, 0),
    part(new THREE.BoxGeometry(0.7, 0.14, 1.2), 0x54585d, 0.6, 1.05, 0),
  ])!;
}
function fireEscapeGeo() {
  const parts: THREE.BufferGeometry[] = [];
  const c = 0x16171a;
  parts.push(part(new THREE.BoxGeometry(5, 0.08, 1.1), c, 0, 0, 0.56));
  for (const y of [0.55, 1.05]) parts.push(part(new THREE.BoxGeometry(5, 0.05, 0.05), c, 0, y, 1.1));
  for (let x = -2.5; x <= 2.5; x += 0.5) parts.push(part(new THREE.BoxGeometry(0.035, 1.05, 0.035), c, x, 0.53, 1.1));
  const ladder = Math.hypot(3.4, 3);
  for (const z of [0.3, 0.85]) parts.push(part(new THREE.BoxGeometry(ladder, 0.08, 0.05).rotateZ(Math.atan2(3.4, 3)), c, 0, 1.7, z));
  for (let i = 1; i < 10; i++) parts.push(part(new THREE.BoxGeometry(0.28, 0.04, 0.6), c, -1.5 + i * 0.3, i * 0.34, 0.57));
  return mergeGeometries(parts)!;
}
function treeGeo() {
  const r = rng(5);
  const parts = [part(new THREE.CylinderGeometry(0.16, 0.28, 3, 7), 0x3f2d1f, 0, 1.5, 0)];
  for (let i = 0; i < 7; i++) {
    const g = new THREE.IcosahedronGeometry(0.9 + r() * 0.7, 1);
    const p = g.getAttribute("position") as THREE.BufferAttribute;
    for (let v = 0; v < p.count; v++) {
      const k = 1 + 0.28 * Math.sin(p.getX(v) * 7.1) * Math.sin(p.getY(v) * 6.3 + p.getZ(v) * 5.7);
      p.setXYZ(v, p.getX(v) * k, p.getY(v) * k, p.getZ(v) * k);
    }
    g.computeVertexNormals();
    parts.push(part(g, [0x3d5a24, 0x55702a, 0x7a6a24, 0x8a4a1e][i % 4], (r() - 0.5) * 2.2, 3.4 + r() * 2, (r() - 0.5) * 2.2));
  }
  return mergeGeometries(parts)!;
}
function lampGeo() {
  return mergeGeometries([
    part(new THREE.CylinderGeometry(0.08, 0.14, 7, 8), 0x24272b, 0, 3.5, 0),
    part(new THREE.BoxGeometry(1.6, 0.08, 0.08), 0x24272b, 0.75, 7, 0),
    part(new THREE.BoxGeometry(0.55, 0.16, 0.26), 0xffdfa0, 1.5, 6.92, 0),
  ])!;
}
/** Car body from an extruded side profile, with glazing and wheels. */
function carGeo() {
  const profile = (pts: [number, number][], depth: number, color: number) => {
    const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
    return paint(new THREE.ExtrudeGeometry(s, { depth, bevelThickness: 0.08, bevelSize: 0.08, bevelSegments: 2 }).translate(0, 0, -depth / 2), color);
  };
  const parts = [
    profile([[-2.3, 0.42], [2.3, 0.42], [2.32, 0.85], [1.5, 1.0], [-1.7, 1.04], [-2.28, 0.9]], 1.75, 0xffffff),
    profile([[-1.45, 1.05], [0.95, 1.05], [0.35, 1.58], [-0.95, 1.6]], 1.56, 0x1b242c),
    profile([[-0.9, 1.6], [0.32, 1.58], [0.22, 1.68], [-0.8, 1.69]], 1.54, 0xffffff),
  ];
  for (const x of [-1.45, 1.45]) for (const z of [-0.9, 0.9]) parts.push(part(new THREE.CylinderGeometry(0.4, 0.4, 0.26, 14).rotateX(Math.PI / 2), 0x0b0b0c, x, 0.4, z));
  return mergeGeometries(parts)!;
}

export class CityView {
  readonly group = new THREE.Group();
  readonly uniforms: WorldUniforms = { uNight: { value: 0 }, uTime: { value: 0 }, uDetail: { value: 1 }, uWet: { value: 0 } };
  private chunks: { x: number; z: number; far: THREE.Group; near: THREE.Group }[] = [];
  private cars: THREE.InstancedMesh;
  private carData: { line: number; t: number; speed: number; axis: 0 | 1; dir: 1 | -1 }[] = [];
  private glimmers: THREE.Mesh[] = [];
  private tmp = new THREE.Object3D();
  private carCount = 0;

  constructor(private city: City) {
    const u = this.uniforms;
    const facade = facadeMaterial(u);
    const props = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.15 });
    const unit = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const perSide = Math.ceil(BLOCKS / CHUNK_BLOCKS);
    const span = CHUNK_BLOCKS * PITCH;

    const boxMesh = (boxes: City["boxes"]) => {
      const geo = unit.clone();
      const style = new Float32Array(boxes.length * 3);
      const mesh = new THREE.InstancedMesh(geo, facade, boxes.length);
      boxes.forEach((b, i) => {
        this.tmp.position.set((b.minX + b.maxX) / 2, b.minY, (b.minZ + b.maxZ) / 2);
        this.tmp.scale.set(b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ);
        this.tmp.rotation.set(0, 0, 0);
        this.tmp.updateMatrix();
        mesh.setMatrixAt(i, this.tmp.matrix);
        style.set([b.style, b.seed, 0], i * 3);
      });
      geo.setAttribute("aStyle", new THREE.InstancedBufferAttribute(style, 3));
      mesh.computeBoundingSphere();
      mesh.castShadow = mesh.receiveShadow = true;
      return mesh;
    };
    const instances = (geo: THREE.BufferGeometry, list: [number, number, number, number][], scale?: (i: number) => number, shadow = true) => {
      const mesh = new THREE.InstancedMesh(geo, props, list.length);
      list.forEach(([x, y, z, ry], i) => {
        this.tmp.position.set(x, y, z);
        this.tmp.rotation.set(0, ry, 0);
        this.tmp.scale.setScalar(scale?.(i) ?? 1);
        this.tmp.updateMatrix();
        mesh.setMatrixAt(i, this.tmp.matrix);
      });
      mesh.computeBoundingSphere();
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      return mesh;
    };

    const geos = { tower: waterTowerGeo(), ac: acGeo(), escape: fireEscapeGeo(), tree: treeGeo(), lamp: lampGeo() };
    // cornices and parapets give rooflines real depth
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x8d8272, roughness: 0.85 });

    for (let c = 0; c < perSide * perSide; c++) {
      const far = new THREE.Group(), near = new THREE.Group();
      const boxes = city.boxes.filter((b) => b.chunk === c);
      if (boxes.length) far.add(boxMesh(boxes));
      const trimmed = boxes.filter((b) => b.style !== 1 && b.style !== 5);
      if (trimmed.length) {
        const bars: [number, number, number, number, number, number][] = [];
        for (const b of trimmed) {
          const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2, w = b.maxX - b.minX, d = b.maxZ - b.minZ;
          for (const y of [b.maxY - 0.55, 4.6]) {
            if (y >= b.maxY || y < b.minY) continue;
            bars.push([cx, y, b.minZ, w + 0.9, 0.55, 0.45], [cx, y, b.maxZ, w + 0.9, 0.55, 0.45], [b.minX, y, cz, 0.45, 0.55, d], [b.maxX, y, cz, 0.45, 0.55, d]);
          }
        }
        const mesh = new THREE.InstancedMesh(unit, trimMat, bars.length);
        bars.forEach(([x, y, z, sx, sy, sz], i) => {
          this.tmp.position.set(x, y, z);
          this.tmp.rotation.set(0, 0, 0);
          this.tmp.scale.set(sx, sy, sz);
          this.tmp.updateMatrix();
          mesh.setMatrixAt(i, this.tmp.matrix);
        });
        mesh.computeBoundingSphere();
        mesh.receiveShadow = true;
        near.add(mesh);
      }
      const pick = (l: [number, number, number, number][]) => l.filter((p) => p[3] === c).map(([x, y, z]) => [x, y, z, 0] as [number, number, number, number]);
      const towers = pick(city.waterTowers), acs = pick(city.acUnits), trees = pick(city.trees);
      if (towers.length) near.add(instances(geos.tower, towers));
      if (acs.length) near.add(instances(geos.ac, acs, undefined, false));
      if (trees.length) far.add(instances(geos.tree, trees, (i) => 0.85 + ((i * 37) % 11) / 16));
      const lamps = city.lamps.filter((l) => l[2] === c).map(([x, z], i) => [x, 0, z, i % 2 ? Math.PI : 0] as [number, number, number, number]);
      if (lamps.length) near.add(instances(geos.lamp, lamps, undefined, false));
      const escapes: [number, number, number, number][] = [];
      for (const e of city.fireEscapes) if (e.chunk === c) for (let f = 1; f < e.floors; f++) escapes.push([e.x, f * 3.4, e.z, e.rot]);
      if (escapes.length) near.add(instances(geos.escape, escapes, undefined, false));
      const ox = -HALF + (c % perSide) * span + span / 2;
      const oz = -HALF + Math.floor(c / perSide) * span + span / 2;
      this.group.add(far, near);
      this.chunks.push({ x: ox, z: oz, far, near });
    }
    this.group.add(boxMesh(city.boxes.filter((b) => b.chunk === -1)));

    this.addTerrain();
    this.addSkyline();
    this.addLandmarkDetail();

    // traffic
    const r = rng(99);
    const carMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.45 });
    this.carCount = 420;
    this.cars = new THREE.InstancedMesh(carGeo(), carMat, this.carCount);
    this.cars.frustumCulled = false;
    const colors = [0xf2b705, 0xf2b705, 0xf2b705, 0xd8d8d8, 0x16181c, 0x8a1c1c, 0x1f3f6e, 0x6b7077];
    for (let i = 0; i < this.carCount; i++) {
      const dir: 1 | -1 = r() < 0.5 ? 1 : -1;
      this.carData.push({ line: 1 + Math.floor(r() * (BLOCKS - 1)), t: r() * HALF * 2 - HALF, speed: 7 + r() * 8, axis: r() < 0.5 ? 0 : 1, dir });
      this.cars.setColorAt(i, new THREE.Color(colors[Math.floor(r() * colors.length)]));
    }
    this.group.add(this.cars);

    const gem = new THREE.OctahedronGeometry(0.55);
    const gemMat = new THREE.MeshStandardMaterial({ color: 0xffc45a, emissive: 0xffa424, emissiveIntensity: 2.2, roughness: 0.2, metalness: 0.6 });
    for (const [x, y, z] of city.glimmers) {
      const m = new THREE.Mesh(gem, gemMat);
      m.position.set(x, y, z);
      this.glimmers.push(m);
      this.group.add(m);
    }
  }

  private addTerrain() {
    const u = this.uniforms;
    const ground = groundMaterial(u);
    const plane = (w: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), mat);
      m.position.set(x, y, z);
      m.receiveShadow = true;
      this.group.add(m);
      return m;
    };
    plane((HALF + 4) * 2, (HALF + 4) * 2, 0, 0, 0, ground);
    plane(9000, 9000, 0, -5, 0, waterMaterial(u));
    const farBank = new THREE.MeshStandardMaterial({ color: 0x3c4038, roughness: 1 });
    plane(900, 2600, HALF + 750, 0, 0, farBank);
    const wall = new THREE.MeshStandardMaterial({ color: 0x55524c, roughness: 0.95 });
    for (const [w, d, x, z] of [[6, HALF * 2 + 8, -HALF - 1, 0], [6, HALF * 2 + 8, HALF + 1, 0], [HALF * 2, 6, 0, -HALF - 1], [HALF * 2, 6, 0, HALF + 1]]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 5.9, d), wall);
      m.position.set(x, -3, z);
      this.group.add(m);
    }
    // suspension cables
    const cable = new THREE.MeshStandardMaterial({ color: 0x2a2c30, metalness: 0.8, roughness: 0.4 });
    for (const bz of [-270, 360])
      for (const s of [-10, 10]) {
        const pts = [[0, 16], [70, 70], [110, 27], [150, 18], [190, 27], [230, 70], [310, 16]].map(([x, y]) => new THREE.Vector3(HALF + x, y, bz + s));
        this.group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, "catmullrom", 0.2), 80, 0.45, 8), cable));
        for (let x = 20; x < 300; x += 10) {
          if (Math.abs(x - 70) < 5 || Math.abs(x - 230) < 5) continue;
          const top = x < 70 ? 16 + (x / 70) * 54 : x > 230 ? 70 - ((x - 230) / 80) * 54 : 18 + Math.pow((x - 150) / 80, 2) * 52;
          const h = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, top - 16, 4), cable);
          h.position.set(HALF + x, (top + 16) / 2, bz + s);
          this.group.add(h);
        }
      }
  }

  /** Non-collidable distant skyline across the water. */
  private addSkyline() {
    const r = rng(7);
    const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x6c7887, roughness: 0.6, metalness: 0.3 }), 700);
    for (let i = 0; i < 700; i++) {
      const side = i % 4;
      const along = r() * 3000 - 1500, out = 1330 + r() * 520;
      const x = side === 0 ? out : side === 1 ? -out : along;
      const z = side === 2 ? out - 150 : side === 3 ? -out + 150 : along;
      this.tmp.position.set(x, -5, z);
      this.tmp.rotation.set(0, 0, 0);
      this.tmp.scale.set(18 + r() * 40, 25 + Math.pow(r(), 3) * 230, 18 + r() * 40);
      this.tmp.updateMatrix();
      mesh.setMatrixAt(i, this.tmp.matrix);
    }
    this.group.add(mesh);
  }

  private addLandmarkDetail() {
    const gold = new THREE.MeshStandardMaterial({ color: 0xd9b45a, metalness: 0.9, roughness: 0.25 });
    const copper = new THREE.MeshStandardMaterial({ color: 0x4f9484, metalness: 0.55, roughness: 0.45 });
    const face = new THREE.MeshStandardMaterial({ color: 0xfff4d8, emissive: 0xffdd99, emissiveIntensity: 0.5 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x15161a });
    const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      this.group.add(mesh);
      return mesh;
    };
    for (const l of this.city.landmarks) {
      if (l.id === "meridian") {
        for (const [y, r] of [[244, 13], [292, 8], [316, 4]]) add(new THREE.ConeGeometry(r, 14, 4).rotateY(Math.PI / 4), gold, l.x, y + 7, l.z);
      } else if (l.id === "needle") {
        for (let y = 60; y < 270; y += 42) add(new THREE.TorusGeometry(13, 0.8, 8, 40).rotateX(Math.PI / 2), gold, l.x, y, l.z);
      } else if (l.id === "clock") {
        add(new THREE.ConeGeometry(8, 20, 4).rotateY(Math.PI / 4), copper, l.x, 124, l.z);
        for (let i = 0; i < 4; i++) {
          const a = (i * Math.PI) / 2;
          const g = new THREE.Group();
          g.position.set(l.x + Math.sin(a) * 10.15, 95, l.z + Math.cos(a) * 10.15);
          g.rotation.y = a;
          g.add(new THREE.Mesh(new THREE.CircleGeometry(5, 40), face));
          const h = new THREE.Mesh(new THREE.BoxGeometry(0.45, 3, 0.1), dark);
          h.position.set(0, 1.4, 0.1);
          const m = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.3, 0.1), dark);
          m.position.set(1.8, 0, 0.12);
          g.add(h, m, new THREE.Mesh(new THREE.TorusGeometry(5.1, 0.3, 8, 40), gold));
          this.group.add(g);
        }
      } else if (l.id === "observatory") {
        add(new THREE.SphereGeometry(12, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2), copper, l.x, 36, l.z);
      }
    }
  }

  /** Distance-based streaming: hide far chunks, only show small props nearby. */
  update(dt: number, time: number, cam: THREE.Vector3, viewDistance: number, detailDistance: number, traffic: number, collected: Set<number>) {
    this.uniforms.uTime.value = time;
    for (const c of this.chunks) {
      const d = Math.hypot(c.x - cam.x, c.z - cam.z);
      c.far.visible = d < viewDistance + 130;
      c.near.visible = d < detailDistance + 120;
    }
    const n = Math.floor(this.carCount * traffic);
    this.cars.count = n;
    for (let i = 0; i < n; i++) {
      const c = this.carData[i];
      c.t += c.speed * c.dir * dt;
      if (c.t > HALF) c.t -= HALF * 2;
      if (c.t < -HALF) c.t += HALF * 2;
      const lane = -HALF + c.line * PITCH + (c.axis === 0 ? c.dir : -c.dir) * 2.1;
      if (c.axis === 0) {
        this.tmp.position.set(c.t, 0, lane);
        this.tmp.rotation.set(0, c.dir > 0 ? 0 : Math.PI, 0);
      } else {
        this.tmp.position.set(lane, 0, c.t);
        this.tmp.rotation.set(0, c.dir > 0 ? -Math.PI / 2 : Math.PI / 2, 0);
      }
      this.tmp.scale.setScalar(1);
      this.tmp.updateMatrix();
      this.cars.setMatrixAt(i, this.tmp.matrix);
    }
    this.cars.instanceMatrix.needsUpdate = true;
    this.glimmers.forEach((g, i) => {
      g.visible = !collected.has(i);
      g.rotation.y = time * 1.6 + i;
    });
  }
}
