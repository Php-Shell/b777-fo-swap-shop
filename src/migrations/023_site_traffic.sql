CREATE TABLE IF NOT EXISTS site_page_views (
  day TEXT NOT NULL,
  view TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (day, view)
);

CREATE TABLE IF NOT EXISTS site_visitors (
  day TEXT NOT NULL,
  visitor_hash TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  PRIMARY KEY (day, visitor_hash)
);
CREATE INDEX IF NOT EXISTS site_visitors_day_idx ON site_visitors(day);
