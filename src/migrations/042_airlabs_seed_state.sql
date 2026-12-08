CREATE TABLE IF NOT EXISTS airlabs_seed_state (
  airport TEXT PRIMARY KEY,
  next_offset INTEGER NOT NULL DEFAULT 0,
  has_more INTEGER NOT NULL DEFAULT 1,
  total_rows INTEGER NOT NULL DEFAULT 0,
  last_seeded_at TEXT
);
