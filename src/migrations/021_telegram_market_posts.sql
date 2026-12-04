CREATE TABLE IF NOT EXISTS telegram_market_posts (
  personal_source_id INTEGER PRIMARY KEY REFERENCES sources(id) ON DELETE CASCADE,
  market_source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notified_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS telegram_market_posts_market_idx ON telegram_market_posts(market_source_id);
CREATE INDEX IF NOT EXISTS telegram_market_posts_user_idx ON telegram_market_posts(user_id);
