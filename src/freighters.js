export function isFreighterEvidence(evidence) {
  let parsed = evidence;
  if (typeof evidence === "string") {
    try {
      parsed = JSON.parse(evidence || "{}");
    } catch {
      return false;
    }
  }
  const trip = parsed?.evidence?.tripGroup || parsed?.tripGroup;
  if (!trip) return false;
  if (String(trip.droppedBase || "").toUpperCase() === "DWC") return true;
  const flat = (Array.isArray(trip.sourceRoutes) ? trip.sourceRoutes : [])
    .flat()
    .map((code) => String(code || "").toUpperCase());
  return flat.length > 0 && flat[flat.length - 1] === "DWC";
}

export function isFreighterRoute(rawCodes, route) {
  let codes = [];
  if (Array.isArray(rawCodes)) {
    codes = rawCodes;
  } else if (typeof rawCodes === "string") {
    try {
      const parsed = JSON.parse(rawCodes || "[]");
      codes = Array.isArray(parsed) ? parsed : [];
    } catch {
      codes = [];
    }
  }
  codes = codes.map((code) => String(code || "").toUpperCase()).filter(Boolean);
  if (!codes.length && route) {
    codes = String(route).toUpperCase().match(/\b[A-Z]{3}\b/g) || [];
  }
  return codes.length > 0 && codes[codes.length - 1] === "DWC";
}

export function isFreighterDuty(evidence, rawCodes, route) {
  return isFreighterEvidence(evidence) || isFreighterRoute(rawCodes, route);
}
