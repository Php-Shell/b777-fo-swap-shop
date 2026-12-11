import fs from "node:fs";

const AIRPORT_TIMEZONE = JSON.parse(
  fs.readFileSync(new URL("./airport-timezones.json", import.meta.url), "utf8")
);

const BASE_AIRPORTS = new Set(["DXB", "DWC"]);

const MIDDLE_EAST_ZONES = new Set([
  "Asia/Dubai",
  "Asia/Muscat",
  "Asia/Qatar",
  "Asia/Riyadh",
  "Asia/Kuwait",
  "Asia/Bahrain",
  "Asia/Amman",
  "Asia/Beirut",
  "Asia/Baghdad",
  "Asia/Tehran",
  "Asia/Jerusalem",
  "Asia/Gaza",
  "Asia/Hebron",
  "Asia/Aden",
  "Asia/Sanaa",
  "Asia/Damascus"
]);

const EUROPE_ATLANTIC_ZONES = new Set([
  "Atlantic/Canary",
  "Atlantic/Azores",
  "Atlantic/Madeira",
  "Atlantic/Faroe",
  "Atlantic/Reykjavik"
]);

const AFRICA_ATLANTIC_ZONES = new Set(["Atlantic/Cape_Verde", "Atlantic/St_Helena"]);
const AFRICA_INDIAN_ZONES = new Set([
  "Indian/Mauritius",
  "Indian/Reunion",
  "Indian/Mayotte",
  "Indian/Comoro",
  "Indian/Antananarivo"
]);

export function continentForAirport(code) {
  const airport = String(code || "").toUpperCase();
  const timezone = AIRPORT_TIMEZONE[airport];
  if (!timezone) return null;
  if (MIDDLE_EAST_ZONES.has(timezone)) return "Middle East";
  if (timezone.startsWith("Europe/")) return "Europe";
  if (timezone.startsWith("Africa/")) return "Africa";
  if (timezone.startsWith("Asia/")) return "Asia";
  if (timezone.startsWith("America/")) return "Americas";
  if (timezone.startsWith("Australia/") || timezone.startsWith("Pacific/")) return "Oceania";
  if (timezone === "Indian/Maldives") return "Asia";
  if (AFRICA_INDIAN_ZONES.has(timezone)) return "Africa";
  if (timezone.startsWith("Indian/")) return "Asia";
  if (EUROPE_ATLANTIC_ZONES.has(timezone)) return "Europe";
  if (AFRICA_ATLANTIC_ZONES.has(timezone)) return "Africa";
  if (timezone.startsWith("Atlantic/")) return "Europe";
  return null;
}

export function continentForRoute(routeCodes) {
  const codes = Array.isArray(routeCodes) ? routeCodes.map((code) => String(code || "").toUpperCase()) : [];
  const destination = codes.find((code) => code && !BASE_AIRPORTS.has(code));
  return destination ? continentForAirport(destination) : null;
}

// Every continent a multi-leg trip touches, so a filter for a continent shows
// the whole trip (e.g. BCN–MEX–BCN appears under both Europe and the Americas)
// instead of hiding the trip and leaving a lone leg behind.
export function continentsForRoute(routeCodes) {
  const codes = Array.isArray(routeCodes) ? routeCodes.map((code) => String(code || "").toUpperCase()) : [];
  const found = new Set();
  for (const code of codes) {
    if (!code || BASE_AIRPORTS.has(code)) continue;
    const continent = continentForAirport(code);
    if (continent) found.add(continent);
  }
  return [...found];
}
