function timestamp(row) {
  return row.source_occurred_at || row.updated_at || row.created_at || "";
}

function sortTimestamp(row) {
  return row.updated_at || row.created_at || row.source_occurred_at || "";
}

function compatible(a, b) {
  if (String(a.staff_number || "").trim() !== String(b.staff_number || "").trim()) return false;
  if (!a.start_date || !b.start_date) return false;
  if (a.start_date !== b.start_date) return false;
  if ((a.end_date || a.start_date) !== (b.end_date || b.start_date)) return false;
  const aCode = String(a.duty_code || "").trim().toUpperCase();
  const bCode = String(b.duty_code || "").trim().toUpperCase();
  const aRoute = String(a.route || "").trim().toUpperCase();
  const bRoute = String(b.route || "").trim().toUpperCase();
  if (!aCode && !aRoute && !bCode && !bRoute) return false;
  if (aCode && bCode && aCode !== bCode) return false;
  if (aRoute && bRoute && aRoute !== bRoute) return false;
  return Boolean(aCode || bCode || aRoute || bRoute);
}

function fresher(a, b) {
  const left = timestamp(a);
  const right = timestamp(b);
  return left > right || (left === right && Number(a.offer_id || a.id) > Number(b.offer_id || b.id));
}

export function dedupeMarketRows(rows) {
  const clusters = [];
  const passthrough = [];
  for (const row of rows) {
    if (!String(row.staff_number || "").trim() || !row.start_date) {
      passthrough.push(row);
      continue;
    }
    const cluster = clusters.find((item) => compatible(item, row));
    if (!cluster) {
      clusters.push(row);
    } else if (fresher(row, cluster)) {
      clusters[clusters.indexOf(cluster)] = row;
    }
  }
  return [...passthrough, ...clusters].sort((a, b) => {
    const right = sortTimestamp(b);
    const left = sortTimestamp(a);
    if (right !== left) return right.localeCompare(left);
    return Number(b.offer_id || b.id) - Number(a.offer_id || a.id);
  });
}
