ALTER TABLE offers ADD COLUMN owner_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS offers_owner_idx ON offers(owner_user_id);

UPDATE offers
SET owner_user_id = (SELECT s.owner_user_id FROM sources s WHERE s.id = offers.source_id)
WHERE owner_user_id IS NULL
  AND (SELECT s.owner_user_id FROM sources s WHERE s.id = offers.source_id) IS NOT NULL;

UPDATE offers
SET owner_user_id = (
  SELECT t.user_id FROM telegram_market_posts t WHERE t.market_source_id = offers.source_id
)
WHERE owner_user_id IS NULL
  AND source_id IN (SELECT market_source_id FROM telegram_market_posts);
