CREATE TABLE IF NOT EXISTS airlabs_flight_dates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  schedule_month TEXT NOT NULL,
  flight_date TEXT NOT NULL,
  airline_iata TEXT,
  flight_number TEXT,
  flight_iata TEXT,
  dep_iata TEXT,
  arr_iata TEXT,
  dep_time TEXT,
  arr_time TEXT,
  duration INTEGER,
  aircraft_icao TEXT,
  UNIQUE(airline_iata, flight_iata, dep_iata, arr_iata, flight_date)
);

CREATE INDEX IF NOT EXISTS idx_airlabs_flight_dates_lookup
  ON airlabs_flight_dates(flight_date, arr_iata, dep_iata);

CREATE INDEX IF NOT EXISTS idx_airlabs_flight_dates_month
  ON airlabs_flight_dates(schedule_month);
