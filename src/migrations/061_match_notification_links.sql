UPDATE notifications
SET link = '/?notifOffer=' || substr(
  dedupe_key,
  7 + instr(substr(dedupe_key, 7), ':')
) || '#market'
WHERE kind = 'match'
  AND dedupe_key LIKE 'match:%:%'
  AND instr(substr(dedupe_key, 7), ':') > 0
  AND (link IS NULL OR link IN ('/#market', '#market', '/#market/', '/#market?'));
