/**
 * Browser-side identity and the offline fallback profile. localStorage is neither secure nor shared
 * between devices: it only holds the secret identity key and, when no server is reachable, a
 * separate offline profile that is never uploaded to the server.
 */
import type { Profile } from "@/shared/rpg/defs";
import { sanitize } from "@/shared/rpg/profile";

const KEY = "skythread.key.v1";
const LOCAL = "skythread.profile.local.v1";
let memoryKey = "";

export function playerKey(): string {
  try {
    const stored = localStorage.getItem(KEY);
    if (stored) return stored;
  } catch {
    /* private browsing */
  }
  if (!memoryKey) memoryKey = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
  try {
    localStorage.setItem(KEY, memoryKey);
  } catch {
    /* kept in memory only */
  }
  return memoryKey;
}

/** Move a profile to another device by copying its secret key. */
export function importKey(key: string) {
  if (!/^[a-f0-9]{32,64}$/.test(key)) return false;
  try {
    localStorage.setItem(KEY, key);
    return true;
  } catch {
    return false;
  }
}

export function loadLocalProfile(): Profile {
  try {
    return sanitize(JSON.parse(localStorage.getItem(LOCAL) ?? "null"));
  } catch {
    return sanitize(null);
  }
}

export function saveLocalProfile(p: Profile) {
  try {
    localStorage.setItem(LOCAL, JSON.stringify(p));
  } catch {
    /* private browsing */
  }
}
