/**
 * Node-only progression storage. PostgreSQL (Drizzle) when DATABASE_URL is set; otherwise a JSON
 * file for local development. Never import this from browser code.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { playerProgress } from "../db/schema";
import type { Profile } from "../shared/rpg/defs";
import type { ProgressStore } from "../shared/rpg/store";

export class PostgresStore implements ProgressStore {
  kind = "postgres" as const;
  private pool: Pool;
  private ready: Promise<unknown> | null = null;

  constructor(url: string) {
    this.pool = new Pool({ connectionString: url, max: 4 });
    this.pool.on("error", (err) => console.error("postgres pool", err.message));
  }

  /** idempotent migration, retried if the database was not reachable yet */
  private ensure() {
    this.ready ??= readFile(resolve(process.cwd(), "drizzle/0001_player_progress.sql"), "utf8")
      .then((sql) => this.pool.query(sql))
      .catch((err) => {
        this.ready = null;
        throw err;
      });
    return this.ready;
  }

  async load(id: string) {
    await this.ensure();
    const rows = await drizzle(this.pool).select().from(playerProgress).where(eq(playerProgress.playerId, id)).limit(1);
    return rows[0]?.data ?? null;
  }

  async save(id: string, name: string, profile: Profile) {
    await this.ensure();
    const row = { playerId: id, name, level: profile.level, totalXp: profile.total, data: profile, updatedAt: new Date() };
    await drizzle(this.pool).insert(playerProgress).values(row).onConflictDoUpdate({ target: playerProgress.playerId, set: row });
  }

  end() {
    return this.pool.end();
  }
}

export class FileStore implements ProgressStore {
  kind = "file" as const;
  private cache: Record<string, unknown> | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(private path = resolve(process.cwd(), ".data/progress.json")) {}

  private async all() {
    if (!this.cache) {
      try {
        this.cache = JSON.parse(await readFile(this.path, "utf8")) as Record<string, unknown>;
      } catch {
        this.cache = {};
      }
    }
    return this.cache;
  }

  async load(id: string) {
    return (await this.all())[id] ?? null;
  }

  async save(id: string, _name: string, profile: Profile) {
    (await this.all())[id] = profile;
    this.writing = this.writing.then(async () => {
      await mkdir(dirname(this.path), { recursive: true });
      await writeFile(`${this.path}.tmp`, JSON.stringify(this.cache));
      await rename(`${this.path}.tmp`, this.path);
    });
    return this.writing;
  }
}

export function createStore(url = process.env.DATABASE_URL): ProgressStore {
  if (url) return new PostgresStore(url);
  console.warn("DATABASE_URL not set: progression is stored in .data/progress.json (local development only)");
  return new FileStore();
}
