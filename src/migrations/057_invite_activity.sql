ALTER TABLE invites ADD COLUMN invited_to TEXT;
ALTER TABLE invites ADD COLUMN first_opened_at TEXT;
ALTER TABLE invites ADD COLUMN last_opened_at TEXT;
ALTER TABLE invites ADD COLUMN open_count INTEGER NOT NULL DEFAULT 0;
