ALTER TABLE watchlist ADD COLUMN augmenting INTEGER NOT NULL DEFAULT 0;
ALTER TABLE watchlist ADD COLUMN deadheading INTEGER NOT NULL DEFAULT 0;

DROP INDEX IF EXISTS watchlist_unique_idx;
CREATE UNIQUE INDEX IF NOT EXISTS watchlist_unique_idx
  ON watchlist (
    user_id, IFNULL(route, ''), IFNULL(start_date, ''), IFNULL(end_date, ''),
    safety_pilot, compensation, augmenting, deadheading
  );
