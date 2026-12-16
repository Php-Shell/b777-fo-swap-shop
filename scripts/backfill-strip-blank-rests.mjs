import sharp from "sharp";
import { getDb, nowIso } from "../src/db.js";

const apply = process.argv.includes("--apply");
const hoursArg = process.argv.find((arg) => arg.startsWith("--hours="));
const hours = Math.max(1, Number(hoursArg?.split("=")[1] || 72));
const cutoff = new Date(Date.now() - hours * 3600 * 1000).toISOString();
const db = getDb();

function shiftIso(iso, days) {
  const match = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const date = new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function parseEvidence(value) {
  try {
    const parsed = JSON.parse(value || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function evidenceLayers(evidence) {
  const layers = [evidence];
  if (evidence?.evidence && typeof evidence.evidence === "object") {
    layers.push(evidence.evidence);
  }
  if (evidence?.evidence?.evidence && typeof evidence.evidence.evidence === "object") {
    layers.push(evidence.evidence.evidence);
  }
  return layers;
}

function addRestToEvidence(evidenceJson, date, originalStart) {
  const evidence = parseEvidence(evidenceJson);
  const layers = evidenceLayers(evidence);
  if (layers.some((layer) => layer.restDayBefore || layer.standby)) return null;
  for (const layer of layers) {
    layer.flightStartDate = layer.flightStartDate || originalStart;
    layer.restDayBefore = {
      startDate: date,
      endDate: date,
      rawText: "REST (empty cell)"
    };
  }
  const tripGroup = evidence.evidence?.tripGroup || evidence.tripGroup;
  if (tripGroup && Array.isArray(tripGroup.sourceParts)) {
    if (!tripGroup.sourceParts.some((part) => part.date === date)) {
      tripGroup.sourceParts.push({ date, routes: [] });
      tripGroup.sourceParts.sort((a, b) => String(a.date).localeCompare(String(b.date)));
      tripGroup.partCount = tripGroup.sourceParts.length;
    }
  }
  return JSON.stringify(evidence);
}

async function cellColorFractions(mediaPath, width, height, cells) {
  const fractions = new Map();
  if (!mediaPath) return fractions;
  let pixels;
  try {
    const { data, info } = await sharp(mediaPath)
      .resize(width, height, { fit: "fill" })
      .raw()
      .toBuffer({ resolveWithObject: true });
    pixels = { data, width: info.width, height: info.height, channels: info.channels };
  } catch {
    return fractions;
  }
  for (const cell of cells) {
    const x0 = Math.max(0, Math.floor(cell.x + 8));
    const x1 = Math.min(pixels.width, Math.floor(cell.right - 8));
    const y0 = Math.max(0, Math.floor(cell.y + 8));
    const y1 = Math.min(pixels.height, Math.floor(cell.bottom - 8));
    let total = 0;
    let colored = 0;
    let green = 0;
    for (let y = y0; y < y1; y += 2) {
      for (let x = x0; x < x1; x += 2) {
        const offset = (y * pixels.width + x) * pixels.channels;
        const r = pixels.data[offset];
        const g = pixels.data[offset + 1];
        const b = pixels.data[offset + 2];
        total += 1;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        if (max - min > 45 && max > 60) colored += 1;
        if (g > r + 25 && g > b + 15) green += 1;
      }
    }
    fractions.set(cell.date, {
      colored: total ? colored / total : 1,
      green: total ? green / total : 1
    });
  }
  return fractions;
}

const sources = db
  .prepare(
    `SELECT s.id, s.media_path, p.id AS parse_id, p.result_json
     FROM sources s
     JOIN parses p ON p.id = (SELECT MAX(id) FROM parses WHERE source_id = s.id)
     WHERE s.created_at >= ? AND s.source_kind = 'market' AND s.archived_at IS NULL`
  )
  .all(cutoff);

let candidates = 0;
let confirmedRestDays = 0;
let updatedDuties = 0;
const report = [];

for (const source of sources) {
  let parsed;
  try {
    parsed = JSON.parse(source.result_json || "{}");
  } catch {
    continue;
  }
  if (parsed.layoutType !== "calendar" || !parsed.evidence?.calendarStrip) continue;
  const cells = Array.isArray(parsed.cells) ? parsed.cells.filter((cell) => cell?.date) : [];
  const cellByDate = new Map(cells.map((cell) => [cell.date, cell]));
  const flights = (parsed.duties || []).filter(
    (duty) => duty.category === "flight" && duty.startDate && duty.endDate
  );
  if (!flights.length || !cells.length) continue;
  const covered = new Set();
  for (const flight of flights) {
    let cursor = flight.startDate;
    for (let index = 0; index < 60 && cursor && cursor <= flight.endDate; index += 1) {
      covered.add(cursor);
      cursor = shiftIso(cursor, 1);
    }
  }
  const existingRest = new Set((parsed.restDays || []).map((rest) => rest?.startDate));
  const candidateFlights = flights.filter((flight) => {
    const date = shiftIso(flight.startDate, -1);
    if (!date || covered.has(date) || existingRest.has(date)) return false;
    if (!cellByDate.has(date)) return false;
    const layers = evidenceLayers(parseEvidence(JSON.stringify(flight.evidence || {})));
    return !layers.some((layer) => layer.restDayBefore || layer.standby);
  });
  if (!candidateFlights.length) continue;
  candidates += candidateFlights.length;
  const fractions = await cellColorFractions(
    source.media_path,
    Number(parsed.width) || 0,
    Number(parsed.height) || 0,
    cells
  );
  const dbDuties = db
    .prepare(
      "SELECT * FROM duties WHERE source_id = ? AND kind = 'offer_duty' AND removed = 0 ORDER BY id"
    )
    .all(source.id);
  const timestamp = nowIso();
  let changed = false;
  for (const flight of candidateFlights) {
    const date = shiftIso(flight.startDate, -1);
    const cell = cellByDate.get(date);
    const metric = fractions.get(date);
    if (!cell) continue;
    const blank =
      cell.empty === true ||
      (metric ? metric.colored < 0.14 && metric.green < 0.03 : false);
    if (!blank) continue;
    confirmedRestDays += 1;
    existingRest.add(date);
    const dbDuty =
      dbDuties.find(
        (duty) =>
          duty.category === "flight" &&
          duty.start_date === flight.startDate &&
          duty.end_date === flight.endDate &&
          (duty.route || null) === (flight.route || null)
      ) ||
      dbDuties.find(
        (duty) =>
          duty.category === "flight" &&
          duty.start_date === flight.startDate &&
          (duty.route || null) === (flight.route || null)
      );
    const nextEvidence = dbDuty
      ? addRestToEvidence(dbDuty.evidence_json, date, dbDuty.start_date)
      : null;
    const nextFlightEvidence = addRestToEvidence(
      JSON.stringify(flight.evidence || {}),
      date,
      flight.startDate
    );
    if (!nextEvidence || !nextFlightEvidence) continue;
    const parsedRest = {
      startDate: date,
      endDate: date,
      datePrecision: "full",
      yearInferred: false,
      confidence: 0.75,
      explicitRest: true,
      source: "blank_cell",
      bbox: {
        x: cell.x,
        y: cell.y,
        width: Math.max(1, cell.right - cell.x),
        height: Math.max(1, cell.bottom - cell.y)
      },
      evidence: { rawText: "REST (blank cell)" }
    };
    if (apply) {
      db.prepare(
        "UPDATE duties SET start_date = ?, evidence_json = ?, updated_at = ? WHERE id = ?"
      ).run(date, nextEvidence, timestamp, dbDuty.id);
      const offers = db.prepare("SELECT id, status FROM offers WHERE duty_id = ?").all(dbDuty.id);
      for (const offer of offers) {
        db.prepare("UPDATE offers SET updated_at = ? WHERE id = ?").run(timestamp, offer.id);
        if (offer.status === "active") {
          db.prepare(
            "INSERT INTO app_events (event_type, entity_type, entity_id, payload_json, created_at) VALUES ('offer_updated', 'offer', ?, '{}', ?)"
          ).run(offer.id, timestamp);
        }
      }
      flight.startDate = date;
      flight.evidence = JSON.parse(nextFlightEvidence);
      parsed.restDays = parsed.restDays || [];
      if (!parsed.restDays.some((rest) => rest.startDate === date)) parsed.restDays.push(parsedRest);
      changed = true;
    }
    updatedDuties += 1;
    report.push({
      source: source.id,
      duty: dbDuty?.id || null,
      code: flight.dutyCode || null,
      route: flight.route || null,
      from: flight.startDate === date ? shiftIso(date, 1) : flight.startDate,
      to: date,
      metric
    });
  }
  if (apply && changed) {
    db.prepare("UPDATE parses SET result_json = ? WHERE id = ?").run(
      JSON.stringify(parsed),
      source.parse_id
    );
  }
}

console.log(
  JSON.stringify(
    { apply, hours, sources: sources.length, candidates, confirmedRestDays, updatedDuties, sample: report },
    null,
    2
  )
);
