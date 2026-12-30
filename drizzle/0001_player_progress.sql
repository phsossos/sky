-- SKYTHREAD persistent progression. The server also applies this idempotently at first use.
CREATE TABLE IF NOT EXISTS player_progress (
  player_id  text PRIMARY KEY,
  name       text NOT NULL,
  level      integer NOT NULL DEFAULT 1,
  total_xp   integer NOT NULL DEFAULT 0,
  data       jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
