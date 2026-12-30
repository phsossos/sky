/** Storage contract for progression. Node implementations live in src/server/store.ts. */
import type { Profile } from "./defs";

export interface ProgressStore {
  /** shown to players so they know how durable their progress is */
  kind: "postgres" | "file" | "memory";
  load(id: string): Promise<unknown>;
  save(id: string, name: string, profile: Profile): Promise<void>;
}

export class MemoryStore implements ProgressStore {
  kind = "memory" as const;
  readonly data = new Map<string, string>();
  async load(id: string) {
    const raw = this.data.get(id);
    return raw ? JSON.parse(raw) : null;
  }
  async save(id: string, _name: string, profile: Profile) {
    this.data.set(id, JSON.stringify(profile));
  }
}

/** The secret key never leaves the handshake: only its digest is stored. */
export async function playerIdFor(key: string) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
