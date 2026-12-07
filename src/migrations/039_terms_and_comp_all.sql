ALTER TABLE users ADD COLUMN terms_accepted_at TEXT;

-- Every account that exists at this point becomes a permanent complimentary
-- member. New accounts created after this migration still receive the trial.
INSERT OR IGNORE INTO billing_accounts
  (user_id, trial_started_at, trial_ends_at, comped_until, created_at, updated_at)
SELECT id, NULL, NULL, '9999-12-31T23:59:59.999Z', created_at,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM users;

UPDATE billing_accounts
SET comped_until = '9999-12-31T23:59:59.999Z',
    trial_ends_at = NULL,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE user_id IN (SELECT id FROM users);
