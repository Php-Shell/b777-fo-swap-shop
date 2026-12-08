CREATE TABLE IF NOT EXISTS airlabs_cache (
  cache_key TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL,
  params_json TEXT NOT NULL,
  response_json TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  expires_at TEXT,
  calls INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS airlabs_usage (
  month TEXT PRIMARY KEY,
  calls INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS airlabs_routes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  airline_iata TEXT,
  flight_number TEXT,
  flight_iata TEXT,
  dep_iata TEXT,
  arr_iata TEXT,
  dep_time TEXT,
  dep_time_utc TEXT,
  arr_time TEXT,
  arr_time_utc TEXT,
  duration INTEGER,
  days_json TEXT,
  aircraft_icao TEXT,
  fetched_at TEXT NOT NULL,
  UNIQUE(airline_iata, flight_iata, dep_iata, arr_iata)
);

CREATE INDEX IF NOT EXISTS idx_airlabs_routes_flight ON airlabs_routes(flight_number);
CREATE INDEX IF NOT EXISTS idx_airlabs_routes_dep_arr ON airlabs_routes(dep_iata, arr_iata);
