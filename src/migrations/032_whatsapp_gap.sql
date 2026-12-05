ALTER TABLE wa_state ADD COLUMN gap_started_at TEXT;
ALTER TABLE wa_state ADD COLUMN gap_resolved_at TEXT;
ALTER TABLE wa_state ADD COLUMN gap_resolved_count INTEGER;
ALTER TABLE wa_state ADD COLUMN last_catchup_at TEXT;
ALTER TABLE wa_state ADD COLUMN last_catchup_reason TEXT;
ALTER TABLE wa_state ADD COLUMN last_catchup_ingested INTEGER;
ALTER TABLE wa_state ADD COLUMN next_daily_catchup_at TEXT;
