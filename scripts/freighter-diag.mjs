import Database from "better-sqlite3";

const db = new Database(process.env.DB_PATH || "/data/swapmarket.sqlite", { readonly: true });

function isDwc(evidenceJson) {
  let evidence = null;
  try {
    evidence = JSON.parse(evidenceJson || "{}");
  } catch {
    return false;
  }
  const trip = evidence?.evidence?.tripGroup;
  if (!trip) return false;
  if (String(trip.droppedBase || "").toUpperCase() === "DWC") return true;
  const flat = (Array.isArray(trip.sourceRoutes) ? trip.sourceRoutes : [])
    .flat()
    .map((code) => String(code || "").toUpperCase());
  return flat.length > 0 && flat[flat.length - 1] === "DWC";
}

const flightDuties = db
  .prepare("SELECT route, evidence_json FROM duties WHERE category = ?")
  .all("flight");
const routes = new Map();
let dwcDuties = 0;
for (const row of flightDuties) {
  if (!isDwc(row.evidence_json)) continue;
  dwcDuties += 1;
  const key = row.route || "(base return only)";
  routes.set(key, (routes.get(key) || 0) + 1);
}

const offers = db
  .prepare(
    "SELECT o.id, o.status, d.route, d.evidence_json FROM offers o JOIN duties d ON d.id = o.duty_id"
  )
  .all();
const statuses = {};
let dwcOffers = 0;
for (const row of offers) {
  if (!isDwc(row.evidence_json)) continue;
  dwcOffers += 1;
  statuses[row.status] = (statuses[row.status] || 0) + 1;
}

const topRoutes = [...routes.entries()]
  .sort((a, b) => b[1] - a[1])
  .slice(0, 25)
  .map(([route, count]) => ({ route, count }));

console.log(
  JSON.stringify(
    {
      totalFlightDuties: flightDuties.length,
      dwcDuties,
      dwcOffers,
      statuses,
      topRoutes
    },
    null,
    2
  )
);
