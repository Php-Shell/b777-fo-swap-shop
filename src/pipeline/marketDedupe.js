function timestamp(row) {
  return row.source_occurred_at || row.updated_at || row.created_at || "";
}

function isoDay(value) {
  const text = String(value || "");
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function dayDelta(a, b) {
  const left = isoDay(a);
  const right = isoDay(b);
  if (!left || !right) return null;
  return Math.round(
    (Date.parse(`${left}T00:00:00Z`) - Date.parse(`${right}T00:00:00Z`)) / 86_400_000
  );
}

function firstRouteCode(row) {
  return String(row.route || "").trim().toUpperCase();
}

function compatible(a, b) {
  if (String(a.staff_number || "").trim() !== String(b.staff_number || "").trim()) return false;
  if (!a.start_date || !b.start_date) return false;
  const aCode = String(a.duty_code || "").trim().toUpperCase();
  const bCode = String(b.duty_code || "").trim().toUpperCase();
  const aRoute = firstRouteCode(a);
  const bRoute = firstRouteCode(b);
  if (!aCode && !aRoute && !bCode && !bRoute) return false;
  if (aCode && bCode && aCode !== bCode) return false;
  if (aRoute && bRoute && aRoute !== bRoute) return false;

  const startDelta = dayDelta(a.start_date, b.start_date);
  const endDelta = dayDelta(a.end_date || a.start_date, b.end_date || b.start_date);
  const exact = startDelta === 0 && endDelta === 0;
  // Same legs, identical one boundary, the other one day apart: the rest-day
  // lead-in ambiguity, i.e. the same offer parsed with and without the blank
  // day. Collapse it instead of listing two copies.
  const restDayShift =
    (startDelta !== null && endDelta === 0 && Math.abs(startDelta) === 1) ||
    (endDelta !== null && startDelta === 0 && Math.abs(endDelta) === 1);
  return Boolean(exact || restDayShift);
}

// Local departure hour of the trip's first flight, when the cached schedule or
// posted times give it. Used to decide which boundary of a rest-day shift is
// correct: a 00:00–08:00 departure owns the rest day (earlier start), anything
// later leaves the rest day with the previous trip (later start).
function departsBetweenMidnightAnd8(row) {
  try {
    const evidence = JSON.parse(row.evidence_json || "{}");
    const departure =
      evidence?.evidence?.flightTimes?.departure || evidence?.flightTimes?.departure || null;
    const match = /^(\d{1,2}):(\d{2})$/.exec(String(departure || ""));
    if (match) return Number(match[1]) < 8;
  } catch {
    // fall through to posted times
  }
  try {
    const times = JSON.parse(row.times_json || "[]");
    const first = Array.isArray(times)
      ? times.find((time) => typeof time === "string" && /^\d{1,2}:\d{2}$/.test(time))
      : null;
    if (first) return Number(first.split(":")[0]) < 8;
  } catch {
    // ignore
  }
  return null;
}

function fresher(a, b) {
  const left = timestamp(a);
  const right = timestamp(b);
  return left > right || (left === right && Number(a.offer_id || a.id) > Number(b.offer_id || b.id));
}

// Return whichever row should represent the cluster.
function preferred(a, b) {
  const startDelta = dayDelta(a.start_date, b.start_date);
  const endDelta = dayDelta(a.end_date || a.start_date, b.end_date || b.start_date);
  const startShift = startDelta !== null && endDelta === 0 && Math.abs(startDelta) === 1;
  if (startShift) {
    const early = departsBetweenMidnightAnd8(a) ?? departsBetweenMidnightAnd8(b);
    if (early !== null) {
      const aIsEarlier = startDelta < 0;
      const wantEarlier = early === true;
      return wantEarlier === aIsEarlier ? a : b;
    }
  }
  return fresher(a, b) ? a : b;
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
    } else {
      clusters[clusters.indexOf(cluster)] = preferred(cluster, row);
    }
  }
  return [...passthrough, ...clusters].sort((a, b) => {
    const right = timestamp(b);
    const left = timestamp(a);
    if (right !== left) return right.localeCompare(left);
    return Number(b.offer_id || b.id) - Number(a.offer_id || a.id);
  });
}
