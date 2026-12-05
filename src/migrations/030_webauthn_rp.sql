ALTER TABLE webauthn_credentials ADD COLUMN rp_id TEXT;
CREATE INDEX IF NOT EXISTS webauthn_credentials_rp_idx ON webauthn_credentials(rp_id);
