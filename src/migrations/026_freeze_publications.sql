CREATE TABLE IF NOT EXISTS freeze_publications (
  month TEXT PRIMARY KEY,
  detected_at TEXT NOT NULL,
  message_count INTEGER NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}'
);
