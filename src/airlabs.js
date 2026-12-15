import { config } from "./config.js";
import { log } from "./logger.js";
import { dubaiDateKey } from "./marketTime.js";

const ENDPOINT = "https://airlabs.co/api/v9/routes";
const ROUTE_FIELDS =
  "airline_iata,airline_icao,flight_number,flight_iata,dep_iata,arr_iata,dep_time,dep_time_utc,arr_time,arr_time_utc,duration,days,aircraft_icao";
const TRIP_PREFIX = { "5": "augmenting", "8": "deadheading" };

function nowIso() {
  return new Date().toISOString();
}

function monthKey(date = new Date()) {
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${date.getUTCFullYear()}-${month}`;
}

function usageRow(db) {
  const month = monthKey();
  let row = db.prepare("SELECT month, calls FROM airlabs_usage WHERE month = ?").get(month);
  if (!row) {
    db.prepare("INSERT OR IGNORE INTO airlabs_usage (month, calls, updated_at) VALUES (?, 0, ?)").run(
      month,
      nowIso()
    );
    row = { month, calls: 0 };
  }
  return row;
}

export function recordAirlabsCall(db, count = 1) {
  const month = monthKey();
  const timestamp = nowIso();
  db.prepare(
    `INSERT INTO airlabs_usage (month, calls, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(month) DO UPDATE SET calls = calls + excluded.calls, updated_at = excluded.updated_at`
  ).run(month, count, timestamp);
}

export function getAirlabsBudget(db) {
  const used = usageRow(db).calls;
  const monthly = config.airlabsMonthlyLimit;
  const preLimit = config.airlabsPrePublishLimit;
  const day = new Date().getDate();
  const beforeFifteenth = day < 15;
  const effectiveCap = beforeFifteenth ? Math.min(monthly, preLimit) : monthly;
  const remaining = Math.max(0, effectiveCap - used);
  const remainingMonth = Math.max(0, monthly - used);
  const reserved = beforeFifteenth ? Math.max(0, monthly - effectiveCap) : 0;
  return {
    month: usageRow(db).month,
    used,
    monthlyLimit: monthly,
    prePublishLimit: preLimit,
    effectiveCap,
    remaining,
    remainingMonth,
    reserved,
    beforeFifteenth,
    day,
    canSpend: (count = 1) => used + count <= effectiveCap
  };
}

export function getAirlabsStatus(db) {
  const budget = getAirlabsBudget(db);
  const { canSpend, ...budgetView } = budget;
  const routeCount = db.prepare("SELECT COUNT(*) AS c FROM airlabs_routes").get().c;
  const departures = db
    .prepare(
      "SELECT dep_iata, COUNT(*) AS c FROM airlabs_routes WHERE dep_iata IS NOT NULL GROUP BY dep_iata ORDER BY dep_iata"
    )
    .all();
  const lastFetchedAt = db.prepare("SELECT MAX(fetched_at) AS t FROM airlabs_cache").get().t;
  const seeds = db
    .prepare("SELECT * FROM airlabs_seed_state ORDER BY airport")
    .all()
    .map((row) => ({
      airport: row.airport,
      nextOffset: row.next_offset,
      hasMore: Boolean(row.has_more),
      totalRows: row.total_rows,
      lastSeededAt: row.last_seeded_at
    }));
  const scheduledDates = db
    .prepare("SELECT COUNT(*) AS c FROM airlabs_flight_dates WHERE flight_date >= ?")
    .get(dubaiDateKey()).c;
  const nextMonth = nextMonthKey();
  return {
    configured: Boolean(config.airlabsApiKey),
    airline: config.airlabsAirlineIata,
    ...budgetView,
    routeCount,
    departures,
    seeds,
    nextMonth,
    nextMonthLabel: monthLabel(nextMonth),
    scheduledDates,
    lastFetchedAt,
    note: budget.beforeFifteenth
      ? "Before the 15th, calls are capped at the pre-publish limit so at least 500 remain in reserve."
      : "The post-15th reserve is released; the full monthly limit is available."
  };
}

function parseRoutesPayload(json) {
  if (Array.isArray(json)) return { routes: json, hasMore: false };
  if (json && Array.isArray(json.response)) {
    return { routes: json.response, hasMore: Boolean(json.request?.has_more ?? json.has_more) };
  }
  return { routes: [], hasMore: false };
}

export async function fetchRoutes(
  db,
  { depIata, arrIata, flightNumber, limit = 500, ttlDays = null, offset = null, force = false } = {}
) {
  const params = {
    airline_iata: config.airlabsAirlineIata,
    dep_iata: depIata || "",
    arr_iata: arrIata || "",
    flight_number: flightNumber || "",
    limit,
    offset: offset ? String(offset) : "",
    _fields: ROUTE_FIELDS
  };
  const cacheKey = `routes:${JSON.stringify(params)}`;
  const cached = db.prepare("SELECT * FROM airlabs_cache WHERE cache_key = ?").get(cacheKey);
  const now = Date.now();
  if (!force && cached && (!cached.expires_at || new Date(cached.expires_at).getTime() > now)) {
    let cachedRoutes = [];
    try {
      const parsed = JSON.parse(cached.response_json);
      cachedRoutes = Array.isArray(parsed) ? parsed : [];
    } catch {
      cachedRoutes = [];
    }
    const cachedHasMore =
      cached.has_more === null || cached.has_more === undefined
        ? cachedRoutes.length > 0
        : Boolean(cached.has_more);
    return { routes: cachedRoutes, cached: true, calls: 0, cacheKey, hasMore: cachedHasMore };
  }
  if (!config.airlabsApiKey) {
    return { routes: [], cached: false, calls: 0, blocked: "no_api_key", cacheKey };
  }
  const budget = getAirlabsBudget(db);
  if (!budget.canSpend(1)) {
    return {
      routes: [],
      cached: false,
      calls: 0,
      blocked: "budget",
      budget: { used: budget.used, effectiveCap: budget.effectiveCap, remaining: budget.remaining },
      cacheKey
    };
  }

  const url = new URL(ENDPOINT);
  url.searchParams.set("api_key", config.airlabsApiKey);
  for (const [key, value] of Object.entries(params)) {
    if (value !== "" && value !== null && value !== undefined) {
      url.searchParams.set(key, String(value));
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.airlabsRequestTimeoutMs);
  let response;
  try {
    response = await fetch(url, { signal: controller.signal });
  } catch (error) {
    return {
      routes: [],
      cached: false,
      calls: 0,
      error: error.name === "AbortError" ? "timeout" : "network",
      cacheKey
    };
  } finally {
    clearTimeout(timeout);
  }

  // The request reached Airlabs, so count it even if the payload is an error.
  recordAirlabsCall(db, 1);
  let json;
  try {
    json = await response.json();
  } catch {
    return { routes: [], cached: false, calls: 1, error: "invalid_json", cacheKey };
  }
  if (json?.error) {
    log.warn("airlabs_api_error", { code: json.error.code || null });
    return {
      routes: [],
      cached: false,
      calls: 1,
      error: json.error.message || json.error.code || "airlabs_error",
      cacheKey
    };
  }
  const { routes, hasMore } = parseRoutesPayload(json);
  const ttl = (ttlDays ?? config.airlabsCacheTtlDays) * 86_400_000;
  const fetchedAt = nowIso();
  const expiresAt = new Date(now + ttl).toISOString();
  db.prepare(
    `INSERT INTO airlabs_cache (cache_key, endpoint, params_json, response_json, fetched_at, expires_at, calls, has_more)
     VALUES (?, 'routes', ?, ?, ?, ?, 1, ?)
     ON CONFLICT(cache_key) DO UPDATE SET
       response_json = excluded.response_json, fetched_at = excluded.fetched_at,
       expires_at = excluded.expires_at, has_more = excluded.has_more, calls = calls + 1`
  ).run(
    cacheKey,
    JSON.stringify(params),
    JSON.stringify(routes),
    fetchedAt,
    expiresAt,
    hasMore ? 1 : 0
  );
  return { routes, cached: false, calls: 1, cacheKey, hasMore };
}

export function upsertRoutes(db, routes, fetchedAt = nowIso()) {
  if (!Array.isArray(routes) || !routes.length) return 0;
  const statement = db.prepare(
    `INSERT INTO airlabs_routes
       (airline_iata, flight_number, flight_iata, dep_iata, arr_iata, dep_time, dep_time_utc,
        arr_time, arr_time_utc, duration, days_json, aircraft_icao, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(airline_iata, flight_iata, dep_iata, arr_iata) DO UPDATE SET
       flight_number = excluded.flight_number, dep_time = excluded.dep_time,
       dep_time_utc = excluded.dep_time_utc, arr_time = excluded.arr_time,
       arr_time_utc = excluded.arr_time_utc, duration = excluded.duration,
       days_json = excluded.days_json, aircraft_icao = excluded.aircraft_icao,
       fetched_at = excluded.fetched_at`
  );
  let written = 0;
  db.transaction(() => {
    for (const route of routes) {
      if (!route || !route.dep_iata || !route.arr_iata) continue;
      const flightNumber =
        route.flight_number ||
        (route.flight_iata ? String(route.flight_iata).replace(/^[A-Z0-9]{2}/, "") : "");
      const flightIata = route.flight_iata || `${route.airline_iata || config.airlabsAirlineIata}${flightNumber}`;
      statement.run(
        route.airline_iata || config.airlabsAirlineIata,
        flightNumber || null,
        flightIata,
        route.dep_iata,
        route.arr_iata,
        route.dep_time || null,
        route.dep_time_utc || null,
        route.arr_time || null,
        route.arr_time_utc || null,
        Number.isFinite(route.duration) ? route.duration : null,
        JSON.stringify(Array.isArray(route.days) ? route.days : []),
        route.aircraft_icao || null,
        fetchedAt
      );
      written += 1;
    }
  })();
  return written;
}

function seedState(db, airport) {
  return db.prepare("SELECT * FROM airlabs_seed_state WHERE airport = ?").get(airport);
}

function saveSeedState(db, airport, { nextOffset, hasMore, totalRows }) {
  db.prepare(
    `INSERT INTO airlabs_seed_state (airport, next_offset, has_more, total_rows, last_seeded_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(airport) DO UPDATE SET
       next_offset = excluded.next_offset, has_more = excluded.has_more,
       total_rows = excluded.total_rows, last_seeded_at = excluded.last_seeded_at`
  ).run(airport, nextOffset, hasMore ? 1 : 0, totalRows, nowIso());
}

export async function seedAirport(db, airport, { offset = null, pages = 1, force = false } = {}) {
  const code = String(airport || "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return { error: "invalid_airport", calls: 0 };
  const state = seedState(db, code);
  if (!Number.isInteger(offset) && state && !state.has_more) {
    return {
      airport: code,
      complete: true,
      calls: 0,
      rows: 0,
      stored: 0,
      hasMore: false,
      totalRows: state.total_rows
    };
  }
  // Airlabs treats `offset` as a PAGE index (0, 1, 2...) even though the docs
  // call it an offset. Requesting offset=50 skips 50 pages and returns nothing.
  let page = Number.isInteger(offset) ? offset : state?.has_more ? state.next_offset : 0;
  const maxPages = Math.min(Math.max(Number(pages) || 1, 1), 10);
  const startPage = page;
  let rows = 0;
  let stored = 0;
  let calls = 0;
  let cachedPages = 0;
  let hasMore = false;
  for (let i = 0; i < maxPages; i += 1) {
    const result = await fetchRoutes(db, {
      depIata: code,
      limit: config.airlabsPageSize,
      offset: page,
      ttlDays: config.airlabsCacheTtlDays,
      force
    });
    if (result.blocked || result.error) {
      const totalRows = db
        .prepare("SELECT COUNT(*) AS c FROM airlabs_routes WHERE dep_iata = ?")
        .get(code).c;
      saveSeedState(db, code, { nextOffset: page, hasMore: true, totalRows });
      return {
        airport: code,
        blocked: result.blocked,
        error: result.error,
        budget: result.budget,
        calls,
        rows,
        stored,
        startPage,
        nextPage: page,
        hasMore: true,
        totalRows
      };
    }
    const pageRows = result.routes?.length || 0;
    if (pageRows) stored += upsertRoutes(db, result.routes);
    rows += pageRows;
    calls += result.calls || 0;
    if (result.cached) cachedPages += 1;
    hasMore = Boolean(result.hasMore);
    page += 1;
    if (!hasMore || pageRows === 0) break;
  }
  const totalRows = db
    .prepare("SELECT COUNT(*) AS c FROM airlabs_routes WHERE dep_iata = ?")
    .get(code).c;
  saveSeedState(db, code, { nextOffset: page, hasMore, totalRows });
  return {
    airport: code,
    startPage,
    nextPage: hasMore ? page : null,
    rows,
    stored,
    calls,
    cachedPages,
    hasMore,
    totalRows
  };
}

export function normalizeMonth(month) {
  const text = String(month || "").trim();
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(text) ? text : null;
}

export function nextMonthKey(date = new Date()) {
  const next = new Date(date.getFullYear(), date.getMonth() + 1, 1);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
}

export function monthLabel(month) {
  const target = normalizeMonth(month);
  if (!target) return "";
  const [year, mon] = target.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, mon - 1, 1))
  );
}

export function expandFlightDates(db, month, { depIata = null } = {}) {
  const target = normalizeMonth(month);
  if (!target) return 0;
  const [year, mon] = target.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const airports = depIata ? [String(depIata).toUpperCase()] : ["DXB", "DWC"];
  const insert = db.prepare(
    `INSERT INTO airlabs_flight_dates
       (schedule_month, flight_date, airline_iata, flight_number, flight_iata, dep_iata, arr_iata,
        dep_time, arr_time, duration, aircraft_icao)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(airline_iata, flight_iata, dep_iata, arr_iata, flight_date) DO UPDATE SET
       schedule_month = excluded.schedule_month, dep_time = excluded.dep_time,
       arr_time = excluded.arr_time, duration = excluded.duration,
       aircraft_icao = excluded.aircraft_icao`
  );
  let inserted = 0;
  db.transaction(() => {
    for (const airport of airports) {
      db.prepare("DELETE FROM airlabs_flight_dates WHERE schedule_month = ? AND dep_iata = ?").run(
        target,
        airport
      );
      const routes = db.prepare("SELECT * FROM airlabs_routes WHERE dep_iata = ?").all(airport);
      for (const route of routes) {
        const days = safeJsonArray(route.days_json);
        for (let day = 1; day <= lastDay; day += 1) {
          const date = new Date(Date.UTC(year, mon - 1, day));
          const weekday = WEEKDAYS[date.getUTCDay()];
          if (days.length && !days.includes(weekday)) continue;
          const flightDate = `${target}-${String(day).padStart(2, "0")}`;
          insert.run(
            target,
            flightDate,
            route.airline_iata,
            route.flight_number,
            route.flight_iata,
            route.dep_iata,
            route.arr_iata,
            route.dep_time,
            route.arr_time,
            route.duration,
            route.aircraft_icao
          );
          inserted += 1;
        }
      }
    }
  })();
  return inserted;
}

export function prunePastFlightDates(db, { today = dubaiDateKey() } = {}) {
  return db.prepare("DELETE FROM airlabs_flight_dates WHERE flight_date < ?").run(today).changes;
}

export async function refreshRoutesForMonth(
  db,
  { month = nextMonthKey(), airports = ["DXB", "DWC"], force = true, pages = 12 } = {}
) {
  const target = normalizeMonth(month) || nextMonthKey();
  const results = [];
  let calls = 0;
  for (const airport of airports) {
    db.prepare("DELETE FROM airlabs_seed_state WHERE airport = ?").run(airport);
    const seed = await seedAirport(db, airport, { offset: 0, pages, force });
    calls += seed.calls || 0;
    if (seed.blocked || seed.error) {
      results.push({
        airport,
        blocked: seed.blocked,
        error: seed.error,
        calls: seed.calls || 0
      });
      if (seed.blocked) break;
      continue;
    }
    const dates = expandFlightDates(db, target, { depIata: airport });
    results.push({
      airport,
      calls: seed.calls || 0,
      rows: seed.rows || 0,
      totalRows: seed.totalRows || 0,
      hasMore: Boolean(seed.hasMore),
      dates
    });
  }
  prunePastFlightDates(db);
  return {
    month: target,
    monthLabel: monthLabel(target),
    calls,
    airports: results,
    status: getAirlabsStatus(db)
  };
}

export function loadRouteIndex(db) {
  const rows = db.prepare("SELECT * FROM airlabs_routes").all();
  const index = new Map();
  for (const row of rows) {
    const flight = String(row.flight_number || "").trim();
    if (!flight || !row.dep_iata || !row.arr_iata) continue;
    index.set(`${flight}|${row.dep_iata}|${row.arr_iata}`, row);
  }
  return index;
}

export function firstRouteCode(routeCodes, route) {
  const codes = Array.isArray(routeCodes) ? routeCodes.filter(Boolean) : [];
  if (codes.length) return String(codes[0]).toUpperCase();
  const text = String(route || "");
  const match = text.match(/\b[A-Z]{3}\b/);
  return match ? match[0] : null;
}

function uniqueRouteCodes(routeCodes) {
  return [
    ...new Set(
      (Array.isArray(routeCodes) ? routeCodes : [])
        .map((code) => String(code || "").toUpperCase())
        .filter((code) => /^[A-Z]{3}$/.test(code))
    )
  ];
}

function routePairs(routeCodes) {
  const airports = [
    ...new Set([...uniqueRouteCodes(routeCodes), "DXB", "DWC"])
  ].filter((code) => /^[A-Z]{3}$/.test(code));
  const bases = ["DXB", "DWC"].filter((code) => airports.includes(code));
  const others = airports.filter((code) => !bases.includes(code));
  const ordered = [...bases, ...others];
  const pairs = [];
  for (const dep of ordered) {
    for (const arr of ordered) {
      if (dep !== arr) pairs.push([dep, arr]);
    }
  }
  return pairs;
}

function tripCandidates(trip) {
  const candidates = [];
  if (/^\d{1,6}$/.test(trip)) {
    candidates.push({ flight: trip, kind: "standard", basis: "full" });
  }
  if (/^[58]9\d{2,4}$/.test(trip)) {
    // Strong pattern: 5/8 + 9 + flight number (2-4 digits), e.g. 59657 → 657
    // (augmenting) and 89931 → 931 (deadheading).
    candidates.push({ flight: trip.slice(2), kind: TRIP_PREFIX[trip[0]], basis: "prefix-9" });
  }
  if (/^[58]\d{3,5}$/.test(trip)) {
    candidates.push({ flight: trip.slice(1), kind: TRIP_PREFIX[trip[0]], basis: "prefix" });
    if (trip.length >= 5) {
      candidates.push({ flight: trip.slice(2), kind: TRIP_PREFIX[trip[0]], basis: "prefix-extra" });
    }
  }
  return candidates;
}

export function classifyTripKind(routeIndex, tripNumber, routeCodes) {
  const trip = String(tripNumber || "").trim();
  const candidates = tripCandidates(trip);
  const pairs = routePairs(routeCodes);
  const matched = [];
  if (routeIndex && candidates.length && pairs.length) {
    for (const candidate of candidates) {
      for (const [dep, arrival] of pairs) {
        const route = routeIndex.get(`${candidate.flight}|${dep}|${arrival}`);
        if (route) {
          matched.push({ ...candidate, dep, arrival, route });
          break;
        }
      }
    }
  }
  const nineCandidate = candidates.find((candidate) => candidate.basis === "prefix-9");
  if (nineCandidate) {
    const nineMatch = matched.find((match) => match.basis === "prefix-9");
    if (nineMatch) {
      return {
        kind: nineMatch.kind,
        flightNumber: nineMatch.flight,
        verified: true,
        ambiguous: false,
        matched: [nineMatch],
        departure: nineMatch.dep,
        route: nineMatch.route
      };
    }
    return {
      kind: nineCandidate.kind,
      flightNumber: nineCandidate.flight,
      verified: false,
      heuristic: true,
      matched: []
    };
  }
  const fullMatch = matched.find((match) => match.basis === "full");
  const prefixMatches = matched.filter((match) => match.basis !== "full");
  if (fullMatch && prefixMatches.length) {
    const chosen = prefixMatches[prefixMatches.length - 1];
    return {
      kind: "ambiguous",
      flightNumber: chosen.flight,
      verified: true,
      ambiguous: true,
      matched,
      departure: chosen.dep,
      route: chosen.route
    };
  }
  if (prefixMatches.length) {
    const chosen = prefixMatches[prefixMatches.length - 1];
    return {
      kind: prefixMatches.length > 1 ? "ambiguous" : chosen.kind,
      flightNumber: chosen.flight,
      verified: true,
      ambiguous: prefixMatches.length > 1,
      matched,
      departure: chosen.dep,
      route: chosen.route
    };
  }
  if (fullMatch) {
    return {
      kind: "standard",
      flightNumber: fullMatch.flight,
      verified: true,
      matched: [fullMatch],
      departure: fullMatch.dep,
      route: fullMatch.route
    };
  }
  if (/^[58]\d{3,5}$/.test(trip)) {
    const flight = /^[58]9\d{2,4}$/.test(trip)
      ? trip.slice(2)
      : trip.length >= 5
        ? trip.slice(2)
        : trip.slice(1);
    return {
      kind: TRIP_PREFIX[trip[0]],
      flightNumber: flight,
      verified: false,
      heuristic: true,
      matched: []
    };
  }
  return {
    kind: /^\d{1,6}$/.test(trip) ? "standard" : "unknown",
    flightNumber: /^\d{1,6}$/.test(trip) ? trip : null,
    verified: false,
    heuristic: false,
    matched: []
  };
}

export function resolveTrip(db, { tripNumber, routeCodes, route, departureCandidates: deps } = {}) {
  const index = loadRouteIndex(db);
  const codes = Array.isArray(routeCodes) && routeCodes.length ? routeCodes : [];
  const result = classifyTripKind(
    index,
    tripNumber,
    codes.length ? codes : route ? [firstRouteCode([], route)].filter(Boolean) : []
  );
  const departure = deps?.length ? deps : departureCandidates(codes);
  const routeRow = result.route || null;
  return {
    tripNumber: String(tripNumber || "").trim(),
    routeCodes: codes,
    destination: firstRouteCode(codes, route),
    departureCandidates: departure,
    kind: result.kind,
    flightNumber: result.flightNumber,
    verified: Boolean(result.verified),
    heuristic: Boolean(result.heuristic),
    ambiguous: Boolean(result.ambiguous),
    matchedCount: result.matched?.length || 0,
    timing: routeRow
      ? {
          depIata: routeRow.dep_iata,
          arrIata: routeRow.arr_iata,
          depTime: routeRow.dep_time,
          depTimeUtc: routeRow.dep_time_utc,
          arrTime: routeRow.arr_time,
          arrTimeUtc: routeRow.arr_time_utc,
          durationMinutes: routeRow.duration,
          days: safeJsonArray(routeRow.days_json),
          aircraft: routeRow.aircraft_icao
        }
      : null,
    matches: (result.matched || []).map((match) => ({
      basis: match.basis,
      kind: match.kind,
      flightNumber: match.flight,
      departure: match.dep,
      arrival: match.route?.arr_iata || null,
      depTime: match.route?.dep_time || null,
      arrTime: match.route?.arr_time || null,
      durationMinutes: match.route?.duration ?? null,
      days: safeJsonArray(match.route?.days_json)
    }))
  };
}

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export function toIsoDate(value) {
  const text = String(value || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const match = text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (match) return `${match[3]}-${match[2]}-${match[1]}`;
  return "";
}

// Local scheduled departure/arrival (HH:MM) for a known flight number.
// Prefers the exact-date cache, then falls back to the weekday schedule.
export function flightTimesForDuty(db, { flightNumber, startDate, arrIata } = {}) {
  const number = String(flightNumber || "").trim();
  if (!/^\d{1,5}$/.test(number)) return null;
  const iso = toIsoDate(startDate);
  const arr = arrIata ? String(arrIata).toUpperCase() : null;
  let row = null;
  if (iso) {
    row = arr
      ? db
          .prepare(
            `SELECT dep_time, arr_time FROM airlabs_flight_dates
             WHERE flight_number = ? AND flight_date = ? AND arr_iata = ?
             ORDER BY dep_time LIMIT 1`
          )
          .get(number, iso, arr)
      : db
          .prepare(
            `SELECT dep_time, arr_time FROM airlabs_flight_dates
             WHERE flight_number = ? AND flight_date = ?
             ORDER BY dep_time LIMIT 1`
          )
          .get(number, iso);
  }
  if (!row) {
    row = arr
      ? db
          .prepare(
            `SELECT dep_time, arr_time FROM airlabs_routes
             WHERE flight_number = ? AND arr_iata = ?
             ORDER BY dep_time LIMIT 1`
          )
          .get(number, arr)
      : db
          .prepare(
            `SELECT dep_time, arr_time FROM airlabs_routes
             WHERE flight_number = ?
             ORDER BY dep_time LIMIT 1`
          )
          .get(number);
  }
  if (!row?.dep_time) return null;
  return { depTime: row.dep_time, arrTime: row.arr_time || null };
}

export function weekdayFor(startDate) {
  const iso = toIsoDate(startDate);
  if (!iso) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  return WEEKDAYS[date.getUTCDay()];
}

function parseRouteCodes(routeCodes, route) {
  const codes = (Array.isArray(routeCodes) ? routeCodes : [])
    .map((code) => String(code).toUpperCase().trim())
    .filter((code) => /^[A-Z]{3}$/.test(code));
  if (codes.length) return codes;
  return String(route || "")
    .toUpperCase()
    .match(/\b[A-Z]{3}\b/g) || [];
}

function describeRoute(codes, providedDeps) {
  const deps = (providedDeps || []).map((code) => String(code).toUpperCase()).filter(Boolean);
  if (codes.length && (codes[0] === "DXB" || codes[0] === "DWC")) {
    return {
      departureCandidates: deps.length ? deps : [codes[0], codes[0] === "DXB" ? "DWC" : "DXB"],
      destination: codes[1] || null,
      remaining: codes.slice(2)
    };
  }
  return {
    departureCandidates: deps.length
      ? deps
      : codes.includes("DWC")
        ? ["DWC", "DXB"]
        : ["DXB", "DWC"],
    destination: codes[0] || null,
    remaining: codes.slice(1)
  };
}

export function findFlightCandidates(
  db,
  {
    routeCodes = [],
    route = "",
    startDate = "",
    endDate = "",
    tripNumber = "",
    departureCandidates: deps,
    routeIndex = null,
    lean = false
  } = {}
) {
  const codes = parseRouteCodes(routeCodes, route);
  const info = describeRoute(codes, deps);
  const isoStart = toIsoDate(startDate);
  const isoEnd = toIsoDate(endDate);
  const weekday = weekdayFor(isoStart);
  const classification = tripNumber
    ? classifyTripKind(routeIndex || loadRouteIndex(db), tripNumber, codes)
    : null;
  const providedFlight = classification?.flightNumber ? String(classification.flightNumber) : "";

  let scheduleRows = [];
  let dateRows = [];
  if (info.destination) {
    const placeholders = info.departureCandidates.map(() => "?").join(",");
    scheduleRows = db
      .prepare(
        `SELECT * FROM airlabs_routes
         WHERE airline_iata = ? AND arr_iata = ? AND dep_iata IN (${placeholders})
         ORDER BY TIME(dep_time), CAST(flight_number AS INTEGER)`
      )
      .all(config.airlabsAirlineIata, info.destination, ...info.departureCandidates);
    if (isoStart) {
      dateRows = db
        .prepare(
          `SELECT * FROM airlabs_flight_dates
           WHERE flight_date = ? AND arr_iata = ? AND dep_iata IN (${placeholders})
           ORDER BY TIME(dep_time), CAST(flight_number AS INTEGER)`
        )
        .all(isoStart, info.destination, ...info.departureCandidates);
    }
  }
  const dateMatched = dateRows.length > 0;
  const rows = dateMatched ? dateRows : scheduleRows;

  const operatesOnWeekday = (row) => {
    const days = safeJsonArray(row.days_json);
    if (!weekday || !days.length) return true;
    return days.includes(weekday);
  };

  const exactRow = providedFlight
    ? rows.find((row) => String(row.flight_number) === providedFlight) || null
    : null;
  let candidates = [];
  let matchedBy = "destination-weekday";
  let dayMatched = true;
  if (exactRow) {
    matchedBy = "flight-number";
    dayMatched = operatesOnWeekday(exactRow);
    candidates = dayMatched ? [exactRow] : [];
  } else {
    candidates = rows.filter(operatesOnWeekday);
    matchedBy = providedFlight ? "flight-number-missing" : "destination-weekday";
    dayMatched = candidates.length > 0;
  }

  if (dateMatched && matchedBy === "destination-weekday") matchedBy = "date";

  const mapRow = (row) => ({
    flightIata: row.flight_iata,
    flightNumber: row.flight_number,
    depIata: row.dep_iata,
    arrIata: row.arr_iata,
    depTime: row.dep_time,
    depTimeUtc: row.dep_time_utc,
    arrTime: row.arr_time,
    arrTimeUtc: row.arr_time_utc,
    durationMinutes: row.duration,
    days: safeJsonArray(row.days_json),
    aircraft: row.aircraft_icao
  });

  let nextLeg = null;
  if (!lean && info.remaining.length && info.destination) {
    const depIata = info.destination;
    const arrIata = info.remaining[0];
    const cachedRows = db
      .prepare(
        `SELECT * FROM airlabs_routes
         WHERE airline_iata = ? AND dep_iata = ? AND arr_iata = ?
         ORDER BY TIME(dep_time), CAST(flight_number AS INTEGER)`
      )
      .all(config.airlabsAirlineIata, depIata, arrIata);
    nextLeg = {
      depIata,
      arrIata,
      cached: cachedRows.map(mapRow),
      remainingAfter: info.remaining.slice(1),
      weekday
    };
  }

  return {
    routeCodes: codes,
    destination: info.destination,
    departureCandidates: info.departureCandidates,
    startDate: isoStart || null,
    endDate: isoEnd || null,
    weekday,
    classification: classification
      ? {
          kind: classification.kind,
          flightNumber: classification.flightNumber,
          verified: Boolean(classification.verified),
          heuristic: Boolean(classification.heuristic),
          ambiguous: Boolean(classification.ambiguous)
        }
      : null,
    providedFlight: providedFlight || null,
    matchedBy,
    dayMatched,
    dateMatched,
    exactFlight: exactRow ? mapRow(exactRow) : null,
    candidates: candidates.map(mapRow),
    routeCandidates: scheduleRows.map(mapRow),
    nextLeg,
    note:
      candidates.length > 1
        ? dateMatched
          ? "Multiple EK flights operate on that exact date; confirm the correct flight."
          : "Multiple EK flights operate this route on that weekday; confirm the correct flight."
        : null
  };
}

function safeJsonArray(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
