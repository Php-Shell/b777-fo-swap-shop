ALTER TABLE users ADD COLUMN staff_number TEXT;
ALTER TABLE users ADD COLUMN referral_id TEXT;
ALTER TABLE users ADD COLUMN referred_by_user_id INTEGER;
ALTER TABLE invites ADD COLUMN referral_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS users_staff_number_idx ON users(staff_number) WHERE staff_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS invites_referral_id_idx ON invites(referral_id) WHERE referral_id IS NOT NULL;
