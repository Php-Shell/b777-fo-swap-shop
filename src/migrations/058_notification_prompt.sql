ALTER TABLE users ADD COLUMN push_prompted_at TEXT;
UPDATE users SET push_prompted_at = created_at WHERE push_prompted_at IS NULL;
