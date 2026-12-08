#!/usr/bin/env node
import { initializeDatabase, getDb, closeDb } from "../src/db.js";
import {
  fetchRoutes,
  getAirlabsStatus,
  resolveTrip,
  seedAirport,
  upsertRoutes
} from "../src/airlabs.js";

function arg(name, fallback = null) {
  const prefix = `--${name}=`;
  const match = process.argv.find((value) => value.startsWith(prefix));
  if (match) return match.slice(prefix.length);
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith("--")) {
    return process.argv[index + 1];
  }
  return fallback;
}

function flag(name) {
  return process.argv.includes(`--${name}`);
}

initializeDatabase();
const db = getDb();
const live = flag("live");

function printStatus() {
  const status = getAirlabsStatus(db);
  console.log(
    `Budget ${status.month}: used ${status.used}/${status.monthlyLimit}, cap now ${status.effectiveCap}, remaining now ${status.remaining}, held for after the 15th ${status.reserved}, remaining this month ${status.remainingMonth}`
  );
  console.log(
    `Cache: ${status.routeCount} routes · departures ${status.departures
      .map((row) => `${row.dep_iata}(${row.c})`)
      .join(", ") || "none"} · last ${status.lastFetchedAt || "never"}`
  );
  if (!status.configured) console.log("AIRLABS_API_KEY is not configured; live calls are disabled.");
}

async function main() {
  printStatus();
  const seed = arg("seed");
  const lookup = arg("lookup");
  const trip = arg("trip");
  const route = arg("route");
  const dep = arg("dep", "DXB,DWC");

  if (seed) {
    if (!live) {
      console.log(`Dry run: would fetch EK routes from ${seed.toUpperCase()} (1 call unless cached). Add --live to execute.`);
      return;
    }
    const result = await seedAirport(db, seed);
    console.log(JSON.stringify({ airport: seed, ...result }, null, 2));
    return;
  }

  if (lookup) {
    const [depIata = "", arrIata = "", flightNumber = ""] = String(lookup).split(",");
    if (!live) {
      console.log(
        `Dry run: would fetch ${depIata || "?"}->${arrIata || "?"} flight ${flightNumber || "?"} (1 call unless cached). Add --live to execute.`
      );
      return;
    }
    const result = await fetchRoutes(db, { depIata, arrIata, flightNumber, limit: 500 });
    if (result.routes?.length) upsertRoutes(db, result.routes);
    console.log(
      JSON.stringify(
        { ...result, routes: result.routes?.slice(0, 20) },
        null,
        2
      )
    );
    return;
  }

  if (trip || route) {
    const result = resolveTrip(db, {
      tripNumber: trip,
      route,
      routeCodes: route ? String(route).split(/[-–/,\s]+/).filter(Boolean) : [],
      departureCandidates: dep.split(",").map((code) => code.trim().toUpperCase()).filter(Boolean)
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.log(
    "Usage: node scripts/airlabs-try.mjs --trip=5795 --route=CKY-DSS\n" +
      "       node scripts/airlabs-try.mjs --trip=5430 --route=BNE\n" +
      "       node scripts/airlabs-try.mjs --seed=DXB --live\n" +
      "       node scripts/airlabs-try.mjs --lookup=DXB,CKY,795 --live\n" +
      "Resolve runs from cache with 0 calls. --live is required for any API call."
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    closeDb();
  });
