import { getDb, nowIso } from "./db.js";

export const DUTY_OVERRIDE_FIELDS = new Set([
  "category",
  "duty_code",
  "flight_number",
  "augmenting",
  "route",
  "route_codes_json",
  "start_date",
  "end_date",
  "date_precision",
  "year_inferred",
  "weekday",
  "times_json",
  "confidence",
  "uncertain",
  "evidence_json"
]);

export function getFieldOverrides(entityType, entityId) {
  const row = getDb()
    .prepare("SELECT fields_json FROM field_overrides WHERE entity_type = ? AND entity_id = ?")
    .get(entityType, entityId);
  if (!row) return {};
  try {
    return JSON.parse(row.fields_json);
  } catch {
    return {};
  }
}

export function applyFieldOverridesToDuty(dutyId) {
  const db = getDb();
  const overrides = getFieldOverrides("duty", dutyId);
  const keys = Object.keys(overrides).filter((key) => DUTY_OVERRIDE_FIELDS.has(key));
  if (!keys.length) return null;
  const assignments = keys.map((key) => `${key} = ?`).join(", ");
  const values = keys.map((key) => overrides[key]);
  db.prepare(`UPDATE duties SET ${assignments}, updated_at = ? WHERE id = ?`).run(
    ...values,
    nowIso(),
    dutyId
  );
  return overrides;
}

export function setDutyOverrides(dutyId, fields, actorUserId) {
  const db = getDb();
  const clean = {};
  for (const [key, value] of Object.entries(fields)) {
    if (!DUTY_OVERRIDE_FIELDS.has(key)) continue;
    clean[key] = value;
  }
  if (!Object.keys(clean).length) return null;
  const timestamp = nowIso();
  const existing = getFieldOverrides("duty", dutyId);
  const merged = { ...existing, ...clean };
  db.transaction(() => {
    db.prepare(
      `INSERT INTO field_overrides (entity_type, entity_id, fields_json, updated_by, updated_at)
       VALUES ('duty', ?, ?, ?, ?)
       ON CONFLICT(entity_type, entity_id) DO UPDATE SET
         fields_json = excluded.fields_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
    ).run(dutyId, JSON.stringify(merged), actorUserId || null, timestamp);
    const keys = Object.keys(merged).filter((key) => DUTY_OVERRIDE_FIELDS.has(key));
    const assignments = keys.map((key) => `${key} = ?`).join(", ");
    db.prepare(`UPDATE duties SET ${assignments}, updated_at = ? WHERE id = ?`).run(
      ...keys.map((key) => merged[key]),
      timestamp,
      dutyId
    );
    db.prepare(
      "INSERT INTO review_actions (actor_user_id, action, entity_type, entity_id, note, created_at) VALUES (?, 'edit', 'duty', ?, ?, ?)"
    ).run(actorUserId || null, dutyId, JSON.stringify(Object.keys(clean)), timestamp);
  })();
  return merged;
}
