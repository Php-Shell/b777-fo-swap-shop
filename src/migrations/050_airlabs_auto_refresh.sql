-- Records the monthly automatic Airlabs route refresh so it runs once per month.
CREATE TABLE IF NOT EXISTS airlabs_auto_refresh (
  month TEXT PRIMARY KEY,
  target_month TEXT,
  refreshed_at TEXT NOT NULL,
  status TEXT NOT NULL,
  details_json TEXT
);
