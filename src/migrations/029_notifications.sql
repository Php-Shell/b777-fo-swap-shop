CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'info',
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  dedupe_key TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedupe_idx
  ON notifications (user_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS notifications_user_idx
  ON notifications (user_id, created_at);

CREATE TABLE IF NOT EXISTS mutual_matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  offer_a_id INTEGER NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  offer_b_id INTEGER NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  UNIQUE (offer_a_id, offer_b_id)
);

CREATE INDEX IF NOT EXISTS mutual_matches_a_idx ON mutual_matches(offer_a_id);
CREATE INDEX IF NOT EXISTS mutual_matches_b_idx ON mutual_matches(offer_b_id);
