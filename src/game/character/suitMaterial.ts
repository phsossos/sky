import * as THREE from "three";
import type { SuitId } from "@/shared/protocol";

export interface SuitPalette {
  name: string;
  primary: number;
  secondary: number;
  accent: number;
  line: number;
  glow: number;
}

export const SUITS: Record<SuitId, SuitPalette> = {
  tidewater: { name: "Tidewater", primary: 0x0c6e73, secondary: 0x2a3a4e, accent: 0xf4a11d, line: 0x04272b, glow: 0xffc45a },
  nightshade: { name: "Nightshade", primary: 0x3a2466, secondary: 0x15131c, accent: 0xb9f227, line: 0x140b28, glow: 0xc8ff4d },
  solar: { name: "Solar", primary: 0xe8e2d2, secondary: 0x30343c, accent: 0xf05a1a, line: 0x8b867a, glow: 0xff7a2e },
  verdant: { name: "Verdant", primary: 0x1f5c34, secondary: 0x171b17, accent: 0xd8c27a, line: 0x0a2414, glow: 0x8dffb0 },
};

export interface SuitUniforms {
  uPrimary: { value: THREE.Color };
  uSecondary: { value: THREE.Color };
  uAccent: { value: THREE.Color };
  uLine: { value: THREE.Color };
  uGlow: { value: THREE.Color };
}

export function applySuit(u: SuitUniforms, id: SuitId) {
  const p = SUITS[id] ?? SUITS.tidewater;
  u.uPrimary.value.set(p.primary);
  u.uSecondary.value.set(p.secondary);
  u.uAccent.value.set(p.accent);
  u.uLine.value.set(p.line);
  u.uGlow.value.set(p.glow);
}

const COMMON = /* glsl */ `
uniform vec3 uPrimary, uSecondary, uAccent, uLine, uGlow;
varying vec3 vP; varying vec3 vN; varying vec2 vR;
float aaStep(float e, float x){ float w = fwidth(x)*0.8 + 1e-6; return smoothstep(e-w, e+w, x); }
float lineAt(float d, float half_){ return 1.0 - aaStep(half_, abs(d)); }
// distance to the nearest hexagon edge
float hexEdge(vec2 p){
  const vec2 s = vec2(1.0, 1.7320508);
  vec2 a = mod(p, s) - s*0.5; vec2 b = mod(p - s*0.5, s) - s*0.5;
  vec2 g = dot(a,a) < dot(b,b) ? a : b; g = abs(g);
  return 0.5 - max(g.x, dot(g, s*0.5));
}
float segDist(vec2 p, vec2 a, vec2 b){
  vec2 pa = p-a, ba = b-a; float h = clamp(dot(pa,ba)/dot(ba,ba),0.0,1.0); return length(pa-ba*h);
}
`;

/** Procedural suit: woven hex fabric, panels, piping, seams. `body` selects the full-body layout. */
const HAND_PATTERN = /* glsl */ `
  vec3 p = vP; vec3 n = normalize(vN);
  float finger = floor(vR.x + 0.5);
  float ang = atan(p.x, p.y);
  vec2 uv = finger > 0.5 ? vec2(ang*0.02 + p.x, p.z) : vec2(ang*0.034, p.z);
  float hx = hexEdge(uv/0.0064);
  float weave = 1.0 - aaStep(0.055, hx);
  vec3 col = uPrimary;
  float dorsal = smoothstep(-0.25, 0.25, n.y);
  // graphite grip on the palm side
  float palmSide = 1.0 - aaStep(-0.28, n.y);
  col = mix(col, uSecondary, palmSide);
  float grip = 0.0;
  if (palmSide > 0.01) { vec2 g = fract(p.xz/0.0042) - 0.5; grip = 1.0 - aaStep(0.24, length(g)); }
  col = mix(col, uSecondary*1.9 + 0.012, grip*palmSide*0.7);
  // forearm: graphite side panels and a tapering blade stripe
  if (finger < 0.5 && p.z > 0.02) {
    float side = aaStep(0.62, abs(n.x));
    col = mix(col, uSecondary, side*aaStep(0.05, p.z));
    float w = mix(0.0035, 0.014, smoothstep(0.02, 0.24, p.z));
    float stripe = (1.0 - aaStep(w, abs(p.x))) * aaStep(0.15, n.y);
    col = mix(col, uAccent, stripe);
    col = mix(col, uLine, lineAt(abs(p.x) - w - 0.0022, 0.0009)*aaStep(0.15, n.y));
    // chevron feathers
    float chev = fract((p.z + abs(p.x)*1.25)/0.052);
    float band = lineAt(chev - 0.5, 0.075) * aaStep(0.3, n.y) * aaStep(w+0.006, abs(p.x)) * aaStep(0.07, p.z);
    col = mix(col, uAccent*0.85, band);
  }
  // back of hand: a forked plate running to the index and ring knuckles
  if (finger < 0.5 && p.z < 0.012) {
    float d = min(segDist(p.xz, vec2(0.0, 0.006), vec2(-0.022, -0.072)), segDist(p.xz, vec2(0.0, 0.006), vec2(0.020, -0.070)));
    float wd = 0.0042;
    float plate = (1.0 - aaStep(wd, d)) * aaStep(0.45, n.y);
    col = mix(col, uAccent, plate);
    col = mix(col, uLine, lineAt(d - wd - 0.0016, 0.0007)*aaStep(0.45, n.y));
  }
  // cuff bands
  float cuff = lineAt(p.z - 0.036, 0.0052);
  col = mix(col, uSecondary, cuff);
  col = mix(col, uAccent, max(lineAt(p.z - 0.0445, 0.0012), lineAt(p.z - 0.0275, 0.0012)));
  // glove seams along the sides of hand and fingers
  float seam = lineAt(n.y + 0.02, 0.055) * (1.0 - aaStep(0.02, p.z));
  col = mix(col, uLine, seam*0.85);
  // finger joint flex creases and reinforced tips
  if (finger > 0.5) {
    float l0 = finger < 1.5 ? 0.044 : finger < 2.5 ? 0.040 : finger < 3.5 ? 0.045 : finger < 4.5 ? 0.042 : 0.033;
    float l1 = finger < 1.5 ? 0.033 : finger < 2.5 ? 0.025 : finger < 3.5 ? 0.029 : finger < 4.5 ? 0.027 : 0.022;
    float l2 = finger < 1.5 ? 0.027 : finger < 4.5 ? 0.023 : 0.021;
    float crease = max(lineAt(vR.y - l0, 0.0008), lineAt(vR.y - l0 - l1, 0.0007));
    crease = max(crease, max(lineAt(vR.y - l0 - 0.0035, 0.0004), lineAt(vR.y - l0 - l1 - 0.0032, 0.0004)));
    col = mix(col, uLine, crease*0.8);
    float tip = aaStep(l0 + l1 + l2*0.55, vR.y);
    col = mix(col, uSecondary, tip);
  }
  float fade = 1.0 - smoothstep(0.25, 0.75, fwidth(hx));
  col = mix(col, uLine, weave*0.55*fade*(1.0-grip));
  float height = (smoothstep(0.0, 0.16, hx)*0.00028 + grip*palmSide*0.0004) * fade - seam*0.0005;
  float rough = mix(0.52, 0.72, palmSide) - weave*0.1;
  vec3 glow = vec3(0.0);
`;

const BODY_PATTERN = /* glsl */ `
  vec3 p = vP; vec3 n = normalize(vN);
  float part = floor(vR.x + 0.5);
  vec2 uv = vec2(atan(p.x, -p.z)*0.16 + (part > 1.5 ? p.x : 0.0), p.y);
  float hx = hexEdge(uv/0.024);
  float weave = 1.0 - aaStep(0.05, hx);
  vec3 col = uPrimary; vec3 glow = vec3(0.0);
  float rough = 0.5;
  float ax = abs(p.x);
  if (part < 0.5) {
    float flank = aaStep(0.11 + (p.y-1.0)*0.12, ax) * (1.0 - aaStep(1.38, p.y));
    col = mix(col, uSecondary, flank);
    col = mix(col, uLine, lineAt(ax - 0.11 - (p.y-1.0)*0.12, 0.004)*(1.0-aaStep(1.38,p.y)));
    col = mix(col, uSecondary, lineAt(p.y - 1.03, 0.032));
    col = mix(col, uAccent, max(lineAt(p.y - 1.066, 0.006), lineAt(p.y - 0.994, 0.006)));
    // emblem: a swift with swept wings (front and back)
    vec2 q = vec2(ax, p.y - 1.40);
    float wing = segDist(q, vec2(0.0, -0.005), vec2(0.085, 0.045)) - mix(0.017, 0.009, clamp(q.x/0.085,0.0,1.0));
    wing = min(wing, segDist(q, vec2(0.085, 0.045), vec2(0.165, 0.038)) - mix(0.009, 0.002, clamp((q.x-0.085)/0.08,0.0,1.0)));
    float body = segDist(q, vec2(0.0, 0.035), vec2(0.0, -0.04)) - 0.014;
    float tail = segDist(q, vec2(0.0, -0.04), vec2(0.026, -0.085)) - 0.006;
    float em = min(min(wing, body), tail);
    col = mix(col, uLine, 1.0 - aaStep(0.008, em));
    col = mix(col, uAccent, 1.0 - aaStep(0.0, em));
  } else if (part < 1.5) {
    // head: wrap-around visor band
    float front = 1.0 - aaStep(-0.035, p.z);
    float cy = 1.712 + ax*0.22;
    float hh = 0.019 - ax*0.07 + smoothstep(0.012, 0.03, ax)*0.004;
    float vd = abs(p.y - cy) - hh;
    float vis = (1.0 - aaStep(0.0, vd)) * (1.0 - aaStep(0.082, ax)) * front;
    float rim = (1.0 - aaStep(0.008, vd)) * (1.0 - aaStep(0.09, ax)) * front;
    col = mix(col, uSecondary, rim);
    col = mix(col, uGlow, vis);
    glow = uGlow*vis*0.85;
    col = mix(col, uAccent, lineAt(p.x, 0.008)*aaStep(1.745, p.y));
    weave *= 1.0 - rim;
    rough = mix(rough, 0.15, vis);
  } else if (part < 2.5) {
    float outer = aaStep(0.55, abs(n.x)) * (1.0-aaStep(1.34, p.y));
    col = mix(col, uSecondary, outer);
    float chev = fract((p.y + p.z*0.8)/0.09);
    col = mix(col, uAccent, lineAt(chev-0.5, 0.06)*aaStep(1.22,p.y)*(1.0-aaStep(1.36,p.y)));
  } else {
    float inner = 1.0 - aaStep(0.02, n.x*sign(p.x));
    col = mix(col, uSecondary, inner);
    col = mix(col, uAccent, lineAt(n.x*sign(p.x) - 0.04, 0.05)*(1.0-aaStep(0.95,p.y))*aaStep(0.3,p.y));
    float boot = 1.0 - aaStep(0.3 + p.z*0.35, p.y);
    col = mix(col, uSecondary, boot);
    col = mix(col, uAccent, lineAt(p.y - 0.3 - p.z*0.35, 0.007));
  }
  float fade = 1.0 - smoothstep(0.25, 0.75, fwidth(hx));
  col = mix(col, uLine, weave*0.5*fade);
  float height = smoothstep(0.0, 0.15, hx)*0.0009*fade;
`;

export function createSuitMaterial(suit: SuitId, body = false) {
  const uniforms: SuitUniforms = {
    uPrimary: { value: new THREE.Color() },
    uSecondary: { value: new THREE.Color() },
    uAccent: { value: new THREE.Color() },
    uLine: { value: new THREE.Color() },
    uGlow: { value: new THREE.Color() },
  };
  applySuit(uniforms, suit);
  const mat = new THREE.MeshPhysicalMaterial({
    roughness: 0.55,
    metalness: 0.05,
    sheen: 0.35,
    sheenRoughness: 0.45,
    sheenColor: new THREE.Color(0x8899aa),
    clearcoat: 0.12,
    clearcoatRoughness: 0.45,
  });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 patternPos; attribute vec3 patternNormal; attribute vec2 region;\nvarying vec3 vP; varying vec3 vN; varying vec2 vR;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvP = patternPos; vN = patternNormal; vR = region;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\n" + COMMON)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>\n${body ? BODY_PATTERN : HAND_PATTERN}\ndiffuseColor.rgb *= col;`,
      )
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = clamp(rough, 0.05, 1.0);")
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        {
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
          vec2 dh = vec2(dFdx(height), dFdy(height));
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1) * faceDirection;
          vec3 grad = sign(det) * (dh.x*r1 + dh.y*r2);
          normal = normalize(abs(det)*normal - grad);
        }`,
      )
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += glow;");
  };
  mat.customProgramCacheKey = () => (body ? "suit-body" : "suit-hand");
  return { material: mat, uniforms };
}
