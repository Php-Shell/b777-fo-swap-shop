CREATE TABLE duties_new (
  id INTEGER PRIMARY KEY,
  source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  parse_id INTEGER REFERENCES parses(id) ON DELETE SET NULL,
  offer_id INTEGER REFERENCES offers(id) ON DELETE SET NULL,
  owner_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  group_key TEXT NOT NULL,
  stable_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('offer_duty', 'roster_duty')),
  category TEXT NOT NULL DEFAULT 'unknown'
    CHECK (category IN ('flight', 'off', 'training', 'sim', 'other', 'unknown')),
  duty_code TEXT,
  route TEXT,
  route_codes_json TEXT NOT NULL DEFAULT '[]',
  start_date TEXT,
  end_date TEXT,
  date_precision TEXT NOT NULL DEFAULT 'none'
    CHECK (date_precision IN ('full', 'month-day', 'day-only', 'none')),
  year_inferred INTEGER NOT NULL DEFAULT 0,
  weekday TEXT,
  times_json TEXT NOT NULL DEFAULT '[]',
  confidence REAL NOT NULL DEFAULT 0,
  uncertain INTEGER NOT NULL DEFAULT 1,
  bbox_json TEXT,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  selected INTEGER NOT NULL DEFAULT 0,
  removed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(source_id, stable_key)
);
INSERT INTO duties_new SELECT * FROM duties;
DROP TABLE duties;
ALTER TABLE duties_new RENAME TO duties;
CREATE INDEX IF NOT EXISTS duties_source_idx ON duties(source_id);
CREATE INDEX IF NOT EXISTS duties_owner_idx ON duties(owner_user_id, kind);
CREATE INDEX IF NOT EXISTS duties_offer_idx ON duties(offer_id);
