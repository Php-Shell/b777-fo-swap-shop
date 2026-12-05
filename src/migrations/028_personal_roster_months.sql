ALTER TABLE personal_rosters ADD COLUMN roster_month TEXT;
ALTER TABLE personal_rosters ADD COLUMN requested_month TEXT;
ALTER TABLE personal_rosters ADD COLUMN image_hidden INTEGER NOT NULL DEFAULT 0;

UPDATE personal_rosters
SET roster_month = substr(COALESCE(coverage_end, coverage_start, created_at), 1, 7)
WHERE roster_month IS NULL;

CREATE INDEX IF NOT EXISTS personal_rosters_user_month_idx
  ON personal_rosters(user_id, roster_month);
