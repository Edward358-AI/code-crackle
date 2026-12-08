CREATE TABLE IF NOT EXISTS user_saves (
  google_sub   TEXT PRIMARY KEY,
  email        TEXT,
  display_name TEXT,
  state        JSONB NOT NULL,
  rev          INTEGER NOT NULL DEFAULT 1,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
