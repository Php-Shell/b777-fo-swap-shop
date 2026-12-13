CREATE TABLE IF NOT EXISTS chain_confirmations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chain_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  pair_fingerprint TEXT NOT NULL,
  requested_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('B', 'C')),
  give_offer_id INTEGER,
  give_duty_id INTEGER,
  receive_offer_id INTEGER,
  receive_duty_id INTEGER,
  counterpart_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'confirmed', 'declined', 'expired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  confirmed_at TEXT,
  UNIQUE (chain_id, fingerprint, user_id, role)
);

CREATE INDEX IF NOT EXISTS idx_chain_confirmations_user
  ON chain_confirmations (user_id, status, updated_at);

CREATE INDEX IF NOT EXISTS idx_chain_confirmations_chain
  ON chain_confirmations (chain_id, fingerprint);
