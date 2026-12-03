ALTER TABLE sources ADD COLUMN archived_at TEXT;
CREATE INDEX IF NOT EXISTS sources_archived_idx ON sources(archived_at);
