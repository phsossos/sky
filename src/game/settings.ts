import type { SuitId } from "@/shared/protocol";
import type { AbilityId } from "@/shared/rpg/abilities";
import type { TimeSetting } from "./world/sky";
import type { Lang } from "./i18n";

export type PresetName = "battery" | "performance" | "balanced" | "high" | "ultra";

export interface Graphics {
  preset: PresetName | "custom";
  resolution: number;
  shadows: 0 | 1 | 2 | 3;
  textures: 0 | 1;
  viewDistance: number;
  effects: number;
  aa: boolean;
  post: boolean;
  fpsLimit: 0 | 30 | 60;
  dynamicRes: boolean;
  /** ambient civilians simulated around the player */
  npcs: number;
}

export const PRESETS: Record<PresetName, Omit<Graphics, "preset">> = {
  battery: { resolution: 0.6, shadows: 0, textures: 0, viewDistance: 450, effects: 0.3, aa: false, post: false, fpsLimit: 30, dynamicRes: true, npcs: 14 },
  performance: { resolution: 0.75, shadows: 0, textures: 0, viewDistance: 650, effects: 0.6, aa: false, post: false, fpsLimit: 0, dynamicRes: true, npcs: 22 },
  balanced: { resolution: 0.9, shadows: 1, textures: 1, viewDistance: 900, effects: 1, aa: true, post: false, fpsLimit: 0, dynamicRes: true, npcs: 40 },
  high: { resolution: 1, shadows: 2, textures: 1, viewDistance: 1400, effects: 1, aa: true, post: true, fpsLimit: 0, dynamicRes: true, npcs: 56 },
  ultra: { resolution: 1, shadows: 3, textures: 1, viewDistance: 2000, effects: 1, aa: true, post: true, fpsLimit: 0, dynamicRes: false, npcs: 72 },
};

export const TOUCH_BUTTONS = ["swing", "jump", "sprint", "zip", "interact", "punch", "trick", "heavy", "dodge", "web", "dash", "slot1", "slot2", "slot3"] as const;
export type TouchButton = (typeof TOUCH_BUTTONS)[number];
export const SLOT_BUTTONS = ["slot1", "slot2", "slot3"] as const;

/** x/y: percentage from the right and bottom edges */
export interface TouchLayout { x: number; y: number; size: number }

export const DEFAULT_LAYOUT: Record<TouchButton | "stick", TouchLayout> = {
  swing: { x: 9, y: 24, size: 82 },
  jump: { x: 5, y: 7, size: 68 },
  sprint: { x: 17, y: 7, size: 58 },
  zip: { x: 21, y: 30, size: 60 },
  interact: { x: 4, y: 48, size: 48 },
  punch: { x: 13, y: 49, size: 56 },
  trick: { x: 14, y: 66, size: 40 },
  heavy: { x: 22, y: 50, size: 50 },
  dodge: { x: 38, y: 8, size: 52 },
  web: { x: 30, y: 29, size: 54 },
  dash: { x: 30, y: 8, size: 56 },
  // above the stick: the right thumb side is already busy
  slot1: { x: 91, y: 46, size: 46 },
  slot2: { x: 83, y: 49, size: 46 },
  slot3: { x: 75, y: 46, size: 46 },
  stick: { x: 82, y: 9, size: 124 },
};

export interface Settings {
  lang: Lang;
  name: string;
  suit: SuitId;
  graphics: Graphics;
  volumes: { master: number; sfx: number; ambience: number; ui: number };
  sensitivity: number;
  invertY: boolean;
  touchSensitivity: number;
  stickSensitivity: number;
  touchOpacity: number;
  layout: Record<TouchButton | "stick", TouchLayout>;
  timeOfDay: TimeSetting;
  rain: boolean;
  fov: number;
  uiScale: number;
  viewport: number;
  serverUrl: string;
  swingMode: "assisted" | "advanced";
  swingToggle: boolean;
  cameraShake: number;
  /** abilities on the three customisable touch buttons */
  slots: AbilityId[];
}

export const isTouch = () => typeof window !== "undefined" && (window.matchMedia("(pointer: coarse)").matches || "ontouchstart" in window);

export function recommendPreset(): PresetName {
  if (typeof navigator === "undefined") return "balanced";
  const cores = navigator.hardwareConcurrency || 4;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  if (isTouch()) return cores <= 4 || memory <= 3 ? "battery" : cores >= 8 && memory >= 6 ? "balanced" : "performance";
  return cores >= 8 && memory >= 8 ? "high" : cores <= 2 ? "performance" : "balanced";
}

export function defaultSettings(): Settings {
  const preset = recommendPreset();
  return {
    lang: typeof navigator !== "undefined" && navigator.language?.startsWith("vi") ? "vi" : "en",
    name: `Kite${Math.floor(100 + Math.random() * 900)}`,
    suit: "tidewater",
    graphics: { preset, ...PRESETS[preset] },
    volumes: { master: 0.8, sfx: 0.9, ambience: 0.6, ui: 0.7 },
    sensitivity: 1,
    invertY: false,
    touchSensitivity: 1,
    stickSensitivity: 1,
    touchOpacity: 0.7,
    layout: structuredClone(DEFAULT_LAYOUT),
    timeOfDay: "golden",
    rain: false,
    fov: 78,
    uiScale: 1,
    viewport: 100,
    serverUrl: "",
    swingMode: "assisted",
    swingToggle: false,
    cameraShake: 0.6,
    slots: ["skyrush", "multiweb", "tempest"],
  };
}

const KEY = "skythread.settings.v1";
export function loadSettings(): Settings {
  const base = defaultSettings();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings>;
    return {
      ...base,
      ...raw,
      graphics: { ...base.graphics, ...raw.graphics },
      volumes: { ...base.volumes, ...raw.volumes },
      layout: { ...base.layout, ...raw.layout },
    };
  } catch {
    return base;
  }
}
export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* private browsing */
  }
}
