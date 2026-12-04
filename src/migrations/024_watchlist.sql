CREATE TABLE IF NOT EXISTS watchlist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  route TEXT,
  start_date TEXT,
  end_date TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS watchlist_unique_idx
  ON watchlist (user_id, IFNULL(route, ''), IFNULL(start_date, ''), IFNULL(end_date, ''));
CREATE INDEX IF NOT EXISTS watchlist_user_idx ON watchlist(user_id);

CREATE TABLE IF NOT EXISTS watch_alerts (
  watch_id INTEGER NOT NULL REFERENCES watchlist(id) ON DELETE CASCADE,
  offer_id INTEGER NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (watch_id, offer_id)
);
CREATE INDEX IF NOT EXISTS watch_alerts_offer_idx ON watch_alerts(offer_id);
