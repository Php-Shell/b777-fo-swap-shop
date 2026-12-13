ALTER TABLE watchlist ADD COLUMN freighter INTEGER NOT NULL DEFAULT 0;

DROP INDEX IF EXISTS watchlist_unique_idx;
CREATE UNIQUE INDEX IF NOT EXISTS watchlist_unique_idx
  ON watchlist (
    user_id, IFNULL(route, ''), IFNULL(start_date, ''), IFNULL(end_date, ''),
    safety_pilot, compensation, augmenting, deadheading, freighter
  );
