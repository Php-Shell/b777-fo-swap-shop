CREATE TABLE IF NOT EXISTS telegram_link_codes (
  code_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hint TEXT,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS telegram_link_codes_user_idx ON telegram_link_codes(user_id);

CREATE TABLE IF NOT EXISTS telegram_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  chat_id TEXT NOT NULL UNIQUE,
  telegram_username TEXT,
  linked_at TEXT NOT NULL,
  last_seen_at TEXT,
  alerts_mode TEXT NOT NULL DEFAULT 'instant'
);

CREATE TABLE IF NOT EXISTS telegram_bot_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
