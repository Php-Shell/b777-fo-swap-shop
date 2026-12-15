UPDATE offers
SET status = 'active',
    auto_publish_blocked_reason = NULL,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE status = 'needs_review'
  AND auto_publish_blocked_reason = 'source_message_edited'
  AND intent = 'offered'
  AND EXISTS (
    SELECT 1 FROM duties d JOIN sources s ON s.id = d.source_id
    WHERE d.id = offers.duty_id
      AND d.removed = 0
      AND d.category = 'flight'
      AND d.start_date IS NOT NULL
      AND d.end_date IS NOT NULL
      AND d.start_date >= date('now')
      AND d.uncertain = 0
      AND s.archived_at IS NULL
      AND s.revoked = 0
  )
  AND NOT EXISTS (
    SELECT 1 FROM offers o2
    WHERE o2.duty_id = offers.duty_id AND o2.status = 'active' AND o2.id <> offers.id
  );

UPDATE sources
SET status = 'parsed', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE status = 'needs_review'
  AND archived_at IS NULL
  AND EXISTS (SELECT 1 FROM offers o WHERE o.source_id = sources.id AND o.status = 'active')
  AND NOT EXISTS (
    SELECT 1 FROM offers o WHERE o.source_id = sources.id AND o.status IN ('pending', 'needs_review')
  );
