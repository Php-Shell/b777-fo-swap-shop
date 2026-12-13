CREATE TABLE IF NOT EXISTS chain_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chain_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  mode TEXT NOT NULL,
  phase TEXT NOT NULL DEFAULT 'planning'
    CHECK (phase IN ('planning', 'swap1_submitted', 'swap1_completed', 'swap2_completed', 'blocked')),
  version INTEGER NOT NULL DEFAULT 1,
  bridge_acceptance TEXT NOT NULL DEFAULT 'unknown'
    CHECK (bridge_acceptance IN ('unknown', 'accepted', 'refused')),
  bridge_accepted_at TEXT,
  bridge_accepted_by INTEGER,
  payload_json TEXT NOT NULL,
  history_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, chain_id, fingerprint)
);

CREATE INDEX IF NOT EXISTS idx_chain_plans_user
  ON chain_plans (user_id, phase, updated_at);
