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
varying vec3 vP; varying vec4 vZ; varying vec3 vBindN; varying vec2 vUvL;
float aaStep(float e, float x){ float w = fwidth(x)*0.8 + 1e-6; return smoothstep(e-w, e+w, x); }
float lineAt(float d, float half_){ return 1.0 - aaStep(half_, abs(d)); }
float segDist(vec2 p, vec2 a, vec2 b){
  vec2 pa = p-a, ba = b-a; float h = clamp(dot(pa,ba)/dot(ba,ba),0.0,1.0); return length(pa-ba*h);
}
`;

/**
 * Manufactured athletic suit laid out in the bind pose: flat colour panels, clean seams, a raised
 * swift emblem and a very fine knit that fades out before it can turn into grain.
 */
const BODY_PATTERN = /* glsl */ `
  vec3 p = vP; float ax = abs(p.x);
  float arm = aaStep(0.5, vZ.x), t = vZ.y, head = aaStep(0.5, vZ.z), hand = vZ.w;
  vec3 col = uPrimary; vec3 glow = vec3(0.0);
  float rough = 0.5, seam = 0.0;
  // torso: tapered flank panels, chest yoke, belt and emblem
  float flankX = 0.112 + (p.y - 1.08) * 0.14;
  float torso = (1.0 - arm) * (1.0 - head) * aaStep(0.98, p.y);
  float flank = aaStep(flankX, ax) * (1.0 - aaStep(1.40, p.y)) * torso;
  col = mix(col, uSecondary, flank);
  seam = max(seam, lineAt(ax - flankX, 0.0022) * (1.0 - aaStep(1.40, p.y)) * torso);
  float yoke = p.y - (1.405 + ax * 0.32);
  float yk = aaStep(0.0, yoke) * torso * (1.0 - aaStep(1.545, p.y));
  col = mix(col, uSecondary, yk);
  col = mix(col, uAccent, lineAt(yoke + 0.009, 0.0038) * torso * (1.0 - aaStep(1.52, p.y)));
  // legs
  float legs = (1.0 - arm) * (1.0 - aaStep(0.98, p.y));
  float inner = (1.0 - aaStep(0.062 + (0.5 - p.y) * 0.1, ax)) * aaStep(0.4, p.y);
  float outer = aaStep(0.168 + (0.62 - p.y) * 0.12, ax) * aaStep(0.52, p.y);
  col = mix(col, uSecondary, max(inner, outer) * legs);
  seam = max(seam, lineAt(ax - (0.062 + (0.5 - p.y) * 0.1), 0.0022) * legs * aaStep(0.4, p.y));
  col = mix(col, uAccent, lineAt(ax - (0.168 + (0.62 - p.y) * 0.12), 0.0045) * legs * aaStep(0.55, p.y));
  // knee panels
  float knee = segDist(vec2(ax, p.y), vec2(0.145, 0.57), vec2(0.158, 0.50)) - 0.052;
  float kneeOn = legs * aaStep(0.02, p.z);
  col = mix(col, uSecondary, (1.0 - aaStep(0.0, knee)) * kneeOn);
  seam = max(seam, lineAt(knee, 0.0022) * kneeOn);
  // boots
  float bootTop = 0.36 + p.z * 0.45;
  float boot = (1.0 - aaStep(bootTop, p.y)) * (1.0 - arm);
  col = mix(col, uSecondary, boot);
  col = mix(col, uAccent, lineAt(p.y - bootTop, 0.008) * (1.0 - arm));
  float sole = (1.0 - aaStep(0.022, p.y));
  col = mix(col, uLine * 0.5, sole);
  // belt
  col = mix(col, uSecondary, lineAt(p.y - 1.02, 0.028) * (1.0 - arm));
  col = mix(col, uAccent, max(lineAt(p.y - 1.052, 0.0035), lineAt(p.y - 0.989, 0.0035)) * (1.0 - arm));
  col = mix(col, uAccent, (1.0 - aaStep(0.02, ax + abs(p.y - 1.02) * 0.9)) * aaStep(0.0, p.z) * (1.0 - arm));
  // swift emblem, front and back
  vec2 q = vec2(ax, p.y - 1.345);
  float wing = segDist(q, vec2(0.0, -0.004), vec2(0.062, 0.043)) - mix(0.020, 0.013, clamp(q.x/0.062,0.0,1.0));
  wing = min(wing, segDist(q, vec2(0.062, 0.043), vec2(0.112, 0.030)) - mix(0.013, 0.007, clamp((q.x-0.062)/0.05,0.0,1.0)));
  wing = min(wing, segDist(q, vec2(0.112, 0.030), vec2(0.138, -0.012)) - mix(0.007, 0.0005, clamp((q.x-0.112)/0.026,0.0,1.0)));
  float em = min(wing, length(q - vec2(0.0, 0.026)) - 0.014);
  em = min(em, segDist(q, vec2(0.0, 0.0), vec2(0.0, -0.028)) - 0.012);
  em = min(em, segDist(q, vec2(0.0, -0.024), vec2(0.027, -0.072)) - mix(0.009, 0.0008, clamp(q.x/0.027,0.0,1.0)));
  float onChest = (1.0 - arm) * (1.0 - head);
  col = mix(col, uLine, (1.0 - aaStep(0.007, em)) * onChest);
  float emblem = (1.0 - aaStep(0.0, em)) * onChest;
  col = mix(col, uAccent, emblem);
  // arms: shoulder cap, outer stripe, gauntlets and gloves
  float cap = arm * (1.0 - aaStep(0.2, t));
  col = mix(col, uSecondary, cap);
  seam = max(seam, lineAt(t - 0.2, 0.006) * arm);
  col = mix(col, uAccent, lineAt(t - 0.235, 0.012) * arm);
  float glove = arm * aaStep(0.72, t);
  col = mix(col, uSecondary, glove);
  col = mix(col, uAccent, lineAt(t - 0.72, 0.011) * arm);
  col = mix(col, uAccent, lineAt(t - 0.77, 0.004) * arm);
  float knuckle = arm * aaStep(1.015, t) * (1.0 - aaStep(1.075, t)) * aaStep(0.25, vBindN.x * sign(p.x) * 0.6 + vBindN.y * 0.8);
  col = mix(col, uPrimary, knuckle);
  seam = max(seam, lineAt(t - 1.015, 0.004) * glove);
  seam = max(seam, lineAt(vBindN.z - 0.05, 0.035) * arm * (1.0 - aaStep(0.72, t)) * aaStep(0.3, t));
  // helmet: dark back shell, brow crest and jaw line
  float back = head * (1.0 - aaStep(0.005 - (p.y - 1.70) * 0.1, p.z)) * aaStep(1.60, p.y);
  col = mix(col, uSecondary, back);
  col = mix(col, uAccent, head * lineAt(ax, 0.006) * aaStep(1.738, p.y));
  // moulded jaw guard with two breather slots
  float jawTop = 1.652 + ax * 0.22;
  float jaw = head * (1.0 - aaStep(jawTop, p.y)) * aaStep(0.075 - ax * 0.25, p.z);
  col = mix(col, uSecondary, jaw);
  col = mix(col, uAccent, head * lineAt(p.y - jawTop, 0.0026) * aaStep(0.06 - ax * 0.25, p.z));
  float slot = jaw * max(lineAt(p.y - 1.618, 0.0017), lineAt(p.y - 1.607, 0.0017)) * (1.0 - aaStep(0.022, ax));
  col = mix(col, uLine * 0.4, slot);
  seam = max(seam, head * lineAt(p.z - 0.005 + (p.y - 1.70) * 0.1, 0.0022) * aaStep(1.62, p.y));
  seam = max(seam, lineAt(p.y - 1.555 - p.z * 0.25, 0.003) * (1.0 - arm) * aaStep(1.5, p.y));
  col = mix(col, uLine, seam * 0.9);
  // fine knit: fades with screen-space frequency
  vec2 k = vec2(p.x + p.z, p.y) * 900.0;
  float fade = 1.0 - smoothstep(0.6, 2.0, fwidth(k.x) + fwidth(k.y));
  float knit = sin(k.x) * sin(k.y);
  col *= 1.0 + knit * 0.035 * fade;
  float height = -seam * 0.0011 + emblem * 0.0012 + knit * 0.000045 * fade;
  rough = mix(rough, 0.4, max(glove, boot));
  rough = mix(rough, 0.3, emblem);
`;

const VISOR_PATTERN = /* glsl */ `
  float u = abs(vUvL.x*2.0 - 1.0), v = vUvL.y;
  float edge = max(max(aaStep(0.87, v), 1.0 - aaStep(0.13, v)), aaStep(0.93, u));
  float streak = 1.0 - aaStep(0.09, abs(v - 0.54 - (u*u)*0.05));
  vec3 col = mix(uGlow*0.22, uSecondary*0.35, edge);
  vec3 glow = uGlow * (1.0 - edge) * (0.16 + 0.85*streak*(1.0 - smoothstep(0.55, 0.92, u)));
  float rough = mix(0.08, 0.35, edge), height = 0.0;
`;

function material(uniforms: SuitUniforms, pattern: string, key: string) {
  const mat = new THREE.MeshPhysicalMaterial({
    roughness: 0.55,
    metalness: 0.04,
    sheen: 0.25,
    sheenRoughness: 0.5,
    sheenColor: new THREE.Color(0x8899aa),
    clearcoat: 0.1,
    clearcoatRoughness: 0.4,
  });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 patternPos; attribute vec4 zone;\nvarying vec3 vP; varying vec4 vZ; varying vec3 vBindN; varying vec2 vUvL;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvP = patternPos; vZ = zone; vBindN = normal; vUvL = uv;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\n" + COMMON)
      .replace("#include <color_fragment>", `#include <color_fragment>\n${pattern}\ndiffuseColor.rgb *= col;`)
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
  mat.customProgramCacheKey = () => key;
  return mat;
}

export function createSuitMaterial(suit: SuitId) {
  const uniforms: SuitUniforms = {
    uPrimary: { value: new THREE.Color() },
    uSecondary: { value: new THREE.Color() },
    uAccent: { value: new THREE.Color() },
    uLine: { value: new THREE.Color() },
    uGlow: { value: new THREE.Color() },
  };
  applySuit(uniforms, suit);
  return { material: material(uniforms, BODY_PATTERN, "suit-body"), visor: material(uniforms, VISOR_PATTERN, "suit-visor"), uniforms };
}
