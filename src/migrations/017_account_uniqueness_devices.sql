ALTER TABLE sessions ADD COLUMN ip TEXT;
ALTER TABLE sessions ADD COLUMN user_agent TEXT;
ALTER TABLE sessions ADD COLUMN device_id TEXT;
ALTER TABLE sessions ADD COLUMN device_type TEXT;
ALTER TABLE sessions ADD COLUMN device_name TEXT;
ALTER TABLE sessions ADD COLUMN browser TEXT;
ALTER TABLE sessions ADD COLUMN os TEXT;
ALTER TABLE sessions ADD COLUMN screen TEXT;
ALTER TABLE sessions ADD COLUMN timezone TEXT;
ALTER TABLE sessions ADD COLUMN language TEXT;
ALTER TABLE sessions ADD COLUMN platform TEXT;
ALTER TABLE sessions ADD COLUMN last_seen_at TEXT;

CREATE INDEX IF NOT EXISTS sessions_user_active_idx ON sessions(user_id, expires_at);

CREATE TABLE IF NOT EXISTS signup_signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  staff_number TEXT NOT NULL,
  referral_id TEXT,
  invite_id INTEGER,
  ip TEXT,
  device_id TEXT,
  fingerprint TEXT,
  screen TEXT,
  timezone TEXT,
  language TEXT,
  platform TEXT,
  user_agent TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS signup_signals_user_idx ON signup_signals(user_id);
CREATE INDEX IF NOT EXISTS signup_signals_ip_idx ON signup_signals(ip);
CREATE INDEX IF NOT EXISTS signup_signals_device_idx ON signup_signals(device_id);
CREATE INDEX IF NOT EXISTS signup_signals_fingerprint_idx ON signup_signals(fingerprint);
CREATE INDEX IF NOT EXISTS signup_signals_invite_idx ON signup_signals(invite_id);

UPDATE users
SET referral_id = upper(hex(randomblob(4)))
WHERE referral_id IS NULL OR trim(referral_id) = '';

UPDATE users
SET referral_id = upper(hex(randomblob(4)))
WHERE id NOT IN (
  SELECT keep_id FROM (
    SELECT MIN(id) AS keep_id
    FROM users
    WHERE referral_id IS NOT NULL
    GROUP BY referral_id
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS users_referral_id_unique_idx
  ON users(referral_id) WHERE referral_id IS NOT NULL;
