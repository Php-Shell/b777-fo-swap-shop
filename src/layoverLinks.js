import { LAYOVER_CITIES } from "./layoverCities.js";

const BASE_AIRPORTS = new Set(["DXB", "DWC"]);

export function layoverCitiesForCodes(codes = [], route = "") {
  const fromCodes = Array.isArray(codes) ? codes : [];
  const fromRoute = String(route || "")
    .split(/[–\-/,\s]+/)
    .map((value) => value.trim().toUpperCase())
    .filter((value) => /^[A-Z]{3}$/.test(value));
  const unique = [...new Set([...fromCodes, ...fromRoute].map((code) => String(code).toUpperCase()))];
  const seenSlugs = new Set();
  const cities = [];
  for (const code of unique) {
    if (BASE_AIRPORTS.has(code)) continue;
    const city = LAYOVER_CITIES[code];
    if (!city || seenSlugs.has(city.slug)) continue;
    seenSlugs.add(city.slug);
    cities.push({
      code,
      slug: city.slug,
      name: city.name,
      url: `https://layoverloop.app/destination.html?city=${encodeURIComponent(city.slug)}`
    });
  }
  return cities;
}
