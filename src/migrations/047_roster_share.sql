CREATE TABLE IF NOT EXISTS roster_share_settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  contacts_json TEXT NOT NULL DEFAULT '[]',
  gender TEXT,
  updated_at TEXT NOT NULL
);
