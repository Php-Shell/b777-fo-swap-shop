CREATE TABLE IF NOT EXISTS review_feedback (
  id INTEGER PRIMARY KEY,
  signature TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approve', 'reject')),
  source_id INTEGER,
  offer_id INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS review_feedback_signature_idx ON review_feedback(signature);
