-- Keep a single active (parsed and visible) roster per user and month.
-- Consecutive uploads used to leave two live rosters for the same month, which
-- doubled events on the web calendar. This collapses existing duplicates by
-- keeping the most recently updated roster and hiding the rest. Only duties
-- that belong to the duplicated month are retired, so previous months stay in
-- the user's records.

UPDATE personal_rosters
SET image_hidden = 1,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE roster_month IS NOT NULL
  AND status = 'parsed'
  AND image_hidden = 0
  AND EXISTS (
    SELECT 1 FROM personal_rosters newer
    WHERE newer.user_id = personal_rosters.user_id
      AND newer.roster_month = personal_rosters.roster_month
      AND newer.source_id <> personal_rosters.source_id
      AND newer.status = 'parsed'
      AND newer.image_hidden = 0
      AND (
        newer.updated_at > personal_rosters.updated_at
        OR (newer.updated_at = personal_rosters.updated_at AND newer.id > personal_rosters.id)
      )
  );

UPDATE duties
SET removed = 1,
    selected = 0,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE kind = 'roster_duty'
  AND removed = 0
  AND source_id IN (
    SELECT pr.source_id
    FROM personal_rosters pr
    JOIN personal_rosters active
      ON active.user_id = pr.user_id
     AND active.roster_month = pr.roster_month
     AND active.status = 'parsed'
     AND active.image_hidden = 0
     AND active.source_id <> pr.source_id
    WHERE pr.roster_month IS NOT NULL
      AND pr.status = 'parsed'
      AND pr.image_hidden = 1
  );

CREATE UNIQUE INDEX IF NOT EXISTS personal_rosters_active_parsed_month
  ON personal_rosters(user_id, roster_month)
  WHERE roster_month IS NOT NULL AND status = 'parsed' AND image_hidden = 0;
