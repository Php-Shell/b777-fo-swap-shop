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
