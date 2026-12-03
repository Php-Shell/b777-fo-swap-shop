UPDATE users
SET staff_number = '000000'
WHERE lower(username) = 'admin'
  AND role = 'admin'
  AND (staff_number IS NULL OR staff_number <> '000000')
  AND NOT EXISTS (
    SELECT 1 FROM users AS other
    WHERE other.staff_number = '000000' AND other.id <> users.id
  );

UPDATE users
SET staff_number = '123456'
WHERE lower(username) = 'crew'
  AND role = 'crew'
  AND (staff_number IS NULL OR staff_number <> '123456')
  AND NOT EXISTS (
    SELECT 1 FROM users AS other
    WHERE other.staff_number = '123456' AND other.id <> users.id
  );
