function timestamp(row) {
  return row.source_occurred_at || row.updated_at || row.created_at || "";
}

export function dedupeMarketRows(rows) {
  const byKey = new Map();
  const passthrough = [];
  for (const row of rows) {
    const staff = String(row.staff_number || "").trim();
    const code = String(row.duty_code || "").trim().toUpperCase();
    const route = String(row.route || "").trim().toUpperCase();
    if (!staff || (!code && !route)) {
      passthrough.push(row);
      continue;
    }
    const trip = code ? `${code}|${route}` : route;
    const key = `${staff}|${row.start_date || ""}|${row.end_date || row.start_date || ""}|${trip}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, row);
      continue;
    }
    const left = timestamp(row);
    const right = timestamp(existing);
    if (left > right || (left === right && Number(row.offer_id || row.id) > Number(existing.offer_id || existing.id))) {
      byKey.set(key, row);
    }
  }
  return [...passthrough, ...byKey.values()].sort((a, b) => {
    const right = timestamp(b);
    const left = timestamp(a);
    if (right !== left) return right.localeCompare(left);
    return Number(b.offer_id || b.id) - Number(a.offer_id || a.id);
  });
}
