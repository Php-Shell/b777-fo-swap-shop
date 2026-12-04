CREATE TABLE IF NOT EXISTS telegram_roster_notices (
  source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  chat_id TEXT NOT NULL,
  notified_at TEXT NOT NULL,
  PRIMARY KEY (source_id, chat_id)
);
CREATE INDEX IF NOT EXISTS telegram_roster_notices_chat_idx ON telegram_roster_notices(chat_id);
