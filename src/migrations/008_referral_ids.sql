DROP INDEX IF EXISTS invites_referral_id_idx;
UPDATE users SET staff_number = '000000' WHERE username = 'admin' AND (staff_number IS NULL OR staff_number = '');
UPDATE users SET referral_id = upper(substr(hex(randomblob(8)), 1, 8)) WHERE username = 'admin' AND (referral_id IS NULL OR referral_id = '');
UPDATE users SET
  referred_by_user_id = (SELECT id FROM users WHERE username = 'admin' LIMIT 1),
  referral_id = (SELECT referral_id FROM users WHERE username = 'admin' LIMIT 1)
WHERE username = 'crew';
