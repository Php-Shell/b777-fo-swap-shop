CREATE TABLE IF NOT EXISTS telegram_match_alerts (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  offer_id INTEGER NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  sent_at TEXT NOT NULL,
  expiry_sent_at TEXT,
  UNIQUE(user_id, offer_id)
);

CREATE INDEX IF NOT EXISTS telegram_match_alerts_user_idx ON telegram_match_alerts(user_id);
CREATE INDEX IF NOT EXISTS telegram_match_alerts_offer_idx ON telegram_match_alerts(offer_id);
