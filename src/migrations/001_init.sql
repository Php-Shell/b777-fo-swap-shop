PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'crew')),
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS wa_groups (
  id INTEGER PRIMARY KEY,
  wa_group_id TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  authorized INTEGER NOT NULL DEFAULT 0,
  discovered_at TEXT NOT NULL,
  confirmed_at TEXT
);

CREATE TABLE IF NOT EXISTS sources (
  id INTEGER PRIMARY KEY,
  adapter TEXT NOT NULL CHECK (adapter IN ('demo', 'manual', 'whatsapp')),
  group_key TEXT NOT NULL,
  group_name TEXT,
  external_message_id TEXT NOT NULL,
  sender_key TEXT NOT NULL,
  sender_label TEXT,
  occurred_at TEXT NOT NULL,
  quoted_external_id TEXT,
  caption TEXT NOT NULL DEFAULT '',
  media_sha256 TEXT,
  media_path TEXT,
  media_preview_path TEXT,
  media_mime TEXT,
  media_width INTEGER,
  media_height INTEGER,
  media_phash TEXT,
  media_status TEXT NOT NULL DEFAULT 'none'
    CHECK (media_status IN ('none', 'available', 'unavailable', 'deleted')),
  source_kind TEXT NOT NULL DEFAULT 'market'
    CHECK (source_kind IN ('market', 'personal')),
  owner_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'processing', 'parsed', 'needs_review', 'error', 'deleted')),
  possible_gap INTEGER NOT NULL DEFAULT 0,
  revoked INTEGER NOT NULL DEFAULT 0,
  edited INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(adapter, external_message_id)
);
CREATE INDEX IF NOT EXISTS sources_group_time_idx ON sources(group_key, occurred_at);
CREATE INDEX IF NOT EXISTS sources_status_idx ON sources(status);
CREATE INDEX IF NOT EXISTS sources_kind_owner_idx ON sources(source_kind, owner_user_id);
CREATE INDEX IF NOT EXISTS sources_sha_idx ON sources(media_sha256);
CREATE INDEX IF NOT EXISTS sources_retention_idx ON sources(media_status, created_at);

CREATE TABLE IF NOT EXISTS queue_jobs (
  id INTEGER PRIMARY KEY,
  source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  job_type TEXT NOT NULL CHECK (job_type IN ('parse')),
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'running', 'done', 'failed', 'dead')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  available_at TEXT NOT NULL,
  locked_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(source_id, job_type)
);
CREATE INDEX IF NOT EXISTS queue_jobs_ready_idx ON queue_jobs(state, available_at);

CREATE TABLE IF NOT EXISTS ocr_cache (
  key TEXT PRIMARY KEY,
  media_sha256 TEXT NOT NULL,
  parser_version TEXT NOT NULL,
  ocr_version TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  result_json TEXT NOT NULL,
  cpu_seconds REAL NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ocr_cache_sha_idx ON ocr_cache(media_sha256);

CREATE TABLE IF NOT EXISTS parses (
  id INTEGER PRIMARY KEY,
  source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  cache_key TEXT NOT NULL,
  parser_version TEXT NOT NULL,
  ocr_version TEXT NOT NULL,
  layout_type TEXT NOT NULL CHECK (layout_type IN ('list', 'calendar', 'non_roster', 'uncertain')),
  confidence REAL NOT NULL DEFAULT 0,
  width INTEGER,
  height INTEGER,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS parses_source_idx ON parses(source_id);

CREATE TABLE IF NOT EXISTS offer_groups (
  id TEXT PRIMARY KEY,
  source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  intent TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS offers (
  id INTEGER PRIMARY KEY,
  source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  parse_id INTEGER REFERENCES parses(id) ON DELETE SET NULL,
  duty_id INTEGER,
  offer_group_id TEXT REFERENCES offer_groups(id) ON DELETE SET NULL,
  sender_key TEXT NOT NULL,
  sender_label TEXT,
  intent TEXT NOT NULL DEFAULT 'unclear'
    CHECK (intent IN ('offered', 'wanted', 'withdrawn', 'discussion', 'unclear')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'needs_review', 'active', 'withdrawn', 'expired', 'rejected', 'merged')),
  attribution_status TEXT NOT NULL DEFAULT 'provisional'
    CHECK (attribution_status IN ('confirmed', 'provisional', 'conflicting')),
  attribution_evidence_json TEXT NOT NULL DEFAULT '{}',
  offered_dates_json TEXT NOT NULL DEFAULT '[]',
  wanted_dates_json TEXT NOT NULL DEFAULT '[]',
  wanted_routes_json TEXT NOT NULL DEFAULT '[]',
  wanted_text TEXT NOT NULL DEFAULT '',
  conditions_text TEXT NOT NULL DEFAULT '',
  staff_id_id INTEGER,
  confidence REAL NOT NULL DEFAULT 0,
  auto_publish_blocked_reason TEXT,
  revision_of_offer_id INTEGER REFERENCES offers(id) ON DELETE SET NULL,
  merged_into_offer_id INTEGER REFERENCES offers(id) ON DELETE SET NULL,
  withdrawn_at TEXT,
  expires_at TEXT,
  reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS offers_status_idx ON offers(status);
CREATE INDEX IF NOT EXISTS offers_sender_idx ON offers(sender_key, created_at);
CREATE INDEX IF NOT EXISTS offers_source_idx ON offers(source_id);

CREATE TABLE IF NOT EXISTS offer_sources (
  offer_id INTEGER NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  relation TEXT NOT NULL CHECK (relation IN ('original', 'quote', 'repost', 'correction', 'merge')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (offer_id, source_id, relation)
);

CREATE TABLE IF NOT EXISTS duties (
  id INTEGER PRIMARY KEY,
  source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  parse_id INTEGER REFERENCES parses(id) ON DELETE SET NULL,
  offer_id INTEGER REFERENCES offers(id) ON DELETE SET NULL,
  owner_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  group_key TEXT NOT NULL,
  stable_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('offer_duty', 'roster_duty')),
  category TEXT NOT NULL DEFAULT 'unknown'
    CHECK (category IN ('flight', 'off', 'training', 'other', 'unknown')),
  duty_code TEXT,
  route TEXT,
  route_codes_json TEXT NOT NULL DEFAULT '[]',
  start_date TEXT,
  end_date TEXT,
  date_precision TEXT NOT NULL DEFAULT 'none'
    CHECK (date_precision IN ('full', 'month-day', 'day-only', 'none')),
  year_inferred INTEGER NOT NULL DEFAULT 0,
  weekday TEXT,
  times_json TEXT NOT NULL DEFAULT '[]',
  confidence REAL NOT NULL DEFAULT 0,
  uncertain INTEGER NOT NULL DEFAULT 1,
  bbox_json TEXT,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  selected INTEGER NOT NULL DEFAULT 0,
  removed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(source_id, stable_key)
);
CREATE INDEX IF NOT EXISTS duties_source_idx ON duties(source_id);
CREATE INDEX IF NOT EXISTS duties_owner_idx ON duties(owner_user_id, kind);
CREATE INDEX IF NOT EXISTS duties_offer_idx ON duties(offer_id);

CREATE TABLE IF NOT EXISTS personal_rosters (
  id INTEGER PRIMARY KEY,
  source_id INTEGER NOT NULL UNIQUE REFERENCES sources(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parse_id INTEGER REFERENCES parses(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'parsed', 'needs_review', 'error', 'deleted')),
  coverage_start TEXT,
  coverage_end TEXT,
  coverage_notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS personal_rosters_user_idx ON personal_rosters(user_id);

CREATE TABLE IF NOT EXISTS staff_ids (
  id INTEGER PRIMARY KEY,
  source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  offer_id INTEGER REFERENCES offers(id) ON DELETE SET NULL,
  raw_value TEXT NOT NULL,
  normalized_value TEXT NOT NULL,
  confidence REAL NOT NULL,
  bbox_json TEXT,
  origin TEXT NOT NULL CHECK (origin IN ('caption', 'overlay', 'followup', 'reply')),
  status TEXT NOT NULL DEFAULT 'candidate'
    CHECK (status IN ('candidate', 'accepted', 'conflicting', 'rejected')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS staff_ids_source_idx ON staff_ids(source_id);

CREATE TABLE IF NOT EXISTS field_overrides (
  id INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('duty', 'offer', 'staff_id')),
  entity_id INTEGER NOT NULL,
  fields_json TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(entity_type, entity_id)
);

CREATE TABLE IF NOT EXISTS review_actions (
  id INTEGER PRIMARY KEY,
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS wa_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'disconnected'
    CHECK (status IN ('disconnected', 'starting', 'qr', 'connected', 'catching_up', 'error')),
  selected_group_id TEXT,
  selected_group_name TEXT,
  qr_available INTEGER NOT NULL DEFAULT 0,
  qr_updated_at TEXT,
  disconnected_at TEXT,
  connected_at TEXT,
  last_seen_at TEXT,
  last_message_at TEXT,
  possible_gap INTEGER NOT NULL DEFAULT 0,
  media_unavailable INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  authorization_ack INTEGER NOT NULL DEFAULT 0,
  notice_ack INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS wa_commands (
  id INTEGER PRIMARY KEY,
  command TEXT NOT NULL CHECK (command IN ('start', 'stop', 'restart', 'catchup')),
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'running', 'done', 'error')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id INTEGER,
  meta_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS match_feedback (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  offer_id INTEGER NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  outgoing_duty_id INTEGER REFERENCES duties(id) ON DELETE SET NULL,
  verdict TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);
