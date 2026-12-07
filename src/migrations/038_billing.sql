CREATE TABLE IF NOT EXISTS billing_accounts (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  trial_started_at TEXT,
  trial_ends_at TEXT,
  comped_until TEXT,
  trial_notified_at TEXT,
  trial_email_sent_at TEXT,
  trial_email_attempted_at TEXT,
  polar_customer_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS billing_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  polar_subscription_id TEXT UNIQUE NOT NULL,
  polar_customer_id TEXT,
  product_id TEXT NOT NULL,
  price_id TEXT,
  status TEXT NOT NULL,
  current_period_start TEXT,
  current_period_end TEXT,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
  started_at TEXT,
  ended_at TEXT,
  updated_at TEXT NOT NULL,
  raw_json TEXT
);

CREATE INDEX IF NOT EXISTS billing_subscriptions_user_idx
  ON billing_subscriptions(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS billing_events (
  polar_event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  received_at TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

-- Accounts that existed before the membership launch keep complimentary access.
INSERT OR IGNORE INTO billing_accounts
  (user_id, trial_started_at, trial_ends_at, comped_until, created_at, updated_at)
SELECT id, NULL, NULL, '9999-12-31T23:59:59.999Z', created_at, COALESCE(created_at, datetime('now'))
FROM users;
