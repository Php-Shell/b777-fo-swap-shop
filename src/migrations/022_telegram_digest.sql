ALTER TABLE telegram_links ADD COLUMN quiet_start TEXT DEFAULT '22:00';
ALTER TABLE telegram_links ADD COLUMN quiet_end TEXT DEFAULT '07:00';

CREATE TABLE IF NOT EXISTS telegram_match_digest (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  offer_id INTEGER NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('new', 'expiry')),
  queued_at TEXT NOT NULL,
  PRIMARY KEY (user_id, offer_id, kind)
);
CREATE INDEX IF NOT EXISTS telegram_match_digest_user_idx ON telegram_match_digest(user_id);
