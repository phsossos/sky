import { integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/** One row per player identity (SHA-256 of the client's secret key). */
export const playerProgress = pgTable("player_progress", {
  playerId: text("player_id").primaryKey(),
  name: text("name").notNull(),
  level: integer("level").notNull().default(1),
  totalXp: integer("total_xp").notNull().default(0),
  data: jsonb("data").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
