ALTER TABLE invites ADD COLUMN staff_number TEXT;

UPDATE users
SET staff_number = NULL
WHERE staff_number IS NOT NULL
  AND staff_number NOT GLOB '[0-9][0-9][0-9][0-9][0-9][0-9]';

UPDATE users
SET staff_number = username
WHERE (staff_number IS NULL OR trim(staff_number) = '')
  AND username GLOB '[0-9][0-9][0-9][0-9][0-9][0-9]'
  AND NOT EXISTS (
    SELECT 1 FROM users AS other
    WHERE other.staff_number = users.username AND other.id <> users.id
  );

CREATE TRIGGER IF NOT EXISTS users_staff_number_insert_guard
BEFORE INSERT ON users
FOR EACH ROW
WHEN NEW.staff_number IS NULL
  OR length(NEW.staff_number) <> 6
  OR NEW.staff_number NOT GLOB '[0-9][0-9][0-9][0-9][0-9][0-9]'
BEGIN
  SELECT RAISE(ABORT, 'staff_number_required');
END;

CREATE TRIGGER IF NOT EXISTS users_staff_number_update_guard
BEFORE UPDATE OF staff_number ON users
FOR EACH ROW
WHEN NEW.staff_number IS NULL
  OR length(NEW.staff_number) <> 6
  OR NEW.staff_number NOT GLOB '[0-9][0-9][0-9][0-9][0-9][0-9]'
BEGIN
  SELECT RAISE(ABORT, 'staff_number_required');
END;
