UPDATE duties
SET evidence_json = json_set(
  CASE
    WHEN evidence_json IS NOT NULL AND json_valid(evidence_json) AND json_type(evidence_json) = 'object'
      THEN evidence_json
    ELSE '{}'
  END,
  '$.manualDates', json('true')
)
WHERE EXISTS (
  SELECT 1 FROM field_overrides fo
  WHERE fo.entity_type = 'duty'
    AND fo.entity_id = duties.id
    AND fo.fields_json IS NOT NULL
    AND json_valid(fo.fields_json)
    AND (
      json_type(fo.fields_json, '$.start_date') IS NOT NULL
      OR json_type(fo.fields_json, '$.end_date') IS NOT NULL
    )
);

UPDATE duties
SET uncertain = 0
WHERE kind = 'roster_duty'
  AND evidence_json IS NOT NULL
  AND json_valid(evidence_json)
  AND (
    json_extract(evidence_json, '$.manualSplit') = 1
    OR json_extract(evidence_json, '$.manualDates') = 1
  );

UPDATE duties
SET offer_id = NULL
WHERE kind = 'roster_duty'
  AND evidence_json IS NOT NULL
  AND json_valid(evidence_json)
  AND json_extract(evidence_json, '$.splitFrom') IS NOT NULL
  AND offer_id IS NOT NULL
  AND offer_id = (
    SELECT parent.offer_id FROM duties parent
    WHERE parent.id = CAST(json_extract(duties.evidence_json, '$.splitFrom') AS INTEGER)
  );

UPDATE duties
SET selected = COALESCE(
  (
    SELECT parent.selected FROM duties parent
    WHERE parent.id = CAST(json_extract(duties.evidence_json, '$.splitFrom') AS INTEGER)
  ),
  selected
)
WHERE kind = 'roster_duty'
  AND selected = 0
  AND evidence_json IS NOT NULL
  AND json_valid(evidence_json)
  AND json_extract(evidence_json, '$.splitFrom') IS NOT NULL;
