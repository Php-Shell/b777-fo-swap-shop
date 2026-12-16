import { spawnSync } from "node:child_process";
import { getDb, nowIso } from "../src/db.js";
import { iconKindForMark } from "../src/pipeline/layout.js";

const apply = process.argv.includes("--apply");
const hoursArg = process.argv.find((arg) => arg.startsWith("--hours="));
const hours = Math.max(1, Number(hoursArg?.split("=")[1] || 72));
const cutoff = new Date(Date.now() - hours * 3600 * 1000).toISOString();
const db = getDb();

function nextDayIso(iso) {
  const match = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const date = new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function detectMarks(mediaPath) {
  const script = [
    "import sys, json, cv2",
    "sys.path.insert(0, '.')",
    "from worker.ocr_worker import detect_color_marks",
    "img = cv2.imread(sys.argv[1])",
    "print(json.dumps(detect_color_marks(img) if img is not None else []))"
  ].join("\n");
  const result = spawnSync("/opt/venv/bin/python", ["-c", script, mediaPath], {
    cwd: process.cwd(),
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024
  });
  if (result.status !== 0) return [];
  try {
    const parsed = JSON.parse(result.stdout.trim().split("\n").pop() || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function markNearRest(mark, bbox) {
  if (!mark?.box || !bbox) return false;
  const box = mark.box;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const rowCy = bbox.y + bbox.height / 2;
  const nearY =
    Math.abs(cy - rowCy) <= Math.max(bbox.height * 1.3, box.height * 0.65);
  const nearX =
    cx <= bbox.x + bbox.width &&
    cx >= bbox.x - Math.max(140, box.width * 1.6);
  return nearY && nearX;
}

function updateEvidence(evidenceJson, { kind, rest, originalStart }) {
  let evidence = {};
  try {
    evidence = JSON.parse(evidenceJson || "{}") || {};
  } catch {
    evidence = {};
  }
  const layers = [evidence];
  if (evidence.evidence && typeof evidence.evidence === "object") {
    layers.push(evidence.evidence);
  }
  if (evidence.evidence?.evidence && typeof evidence.evidence.evidence === "object") {
    layers.push(evidence.evidence.evidence);
  }
  if (layers.some((layer) => layer.restDayBefore || layer.standby)) return null;
  const restDate = rest.startDate;
  const restEnd = rest.endDate || rest.startDate;
  for (const layer of layers) {
    layer.flightStartDate = layer.flightStartDate || originalStart;
    if (kind === "rest") {
      layer.restDayBefore = {
        startDate: restDate,
        endDate: restEnd,
        rawText: rest.evidence?.rawText || null,
        bbox: rest.bbox || null
      };
    } else {
      layer.standby = {
        startDate: restDate,
        endDate: restEnd,
        times: [],
        rawText: rest.evidence?.rawText || "SBY lead-in"
      };
    }
  }
  const tripGroup = evidence.evidence?.tripGroup || evidence.tripGroup;
  if (tripGroup && Array.isArray(tripGroup.sourceParts)) {
    if (!tripGroup.sourceParts.some((part) => part.date === restDate)) {
      tripGroup.sourceParts.push({ date: restDate, routes: [] });
      tripGroup.sourceParts.sort((a, b) => String(a.date).localeCompare(String(b.date)));
      tripGroup.partCount = tripGroup.sourceParts.length;
    }
  }
  return JSON.stringify(evidence);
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
let confirmedTotal = 0;
let updatedDuties = 0;
const report = [];

for (const source of sources) {
  let parsed;
  try {
    parsed = JSON.parse(source.result_json || "{}");
  } catch {
    continue;
  }
  const pendingRest = (parsed.restDays || []).filter(
    (rest) => rest?.startDate && rest.explicitRest !== true
  );
  if (!pendingRest.length) continue;
  candidates += 1;
  if (!source.media_path) continue;
  const marks = detectMarks(source.media_path)
    .map((mark) => ({ ...mark, kind: iconKindForMark(mark) }))
    .filter((mark) => mark.kind === "rest" || mark.kind === "sby");
  if (!marks.length) continue;

  const confirmed = [];
  for (const rest of pendingRest) {
    const match = marks.find((mark) => markNearRest(mark, rest.bbox));
    if (match) confirmed.push({ rest, kind: match.kind });
  }
  if (!confirmed.length) continue;
  confirmedTotal += confirmed.length;

  const dutyRows = db
    .prepare(
      "SELECT * FROM duties WHERE source_id = ? AND kind = 'offer_duty' AND removed = 0 ORDER BY id"
    )
    .all(source.id);
  const changed = [];
  for (const { rest, kind } of confirmed) {
    const nextStart = nextDayIso(rest.startDate);
    const dutyRow =
      dutyRows.find((duty) => duty.category === "flight" && duty.start_date === nextStart) ||
      dutyRows.find((duty) => duty.category === "flight" && duty.start_date > rest.startDate);
    if (!dutyRow) continue;
    const nextEvidence = updateEvidence(dutyRow.evidence_json, {
      kind,
      rest,
      originalStart: dutyRow.start_date
    });
    if (!nextEvidence) continue;
    const timestamp = nowIso();
    changed.push({ dutyRow, rest, kind, nextEvidence, nextStart: rest.startDate });
    if (apply) {
      db.prepare(
        "UPDATE duties SET start_date = ?, evidence_json = ?, updated_at = ? WHERE id = ?"
      ).run(rest.startDate, nextEvidence, timestamp, dutyRow.id);
      const offers = db
        .prepare("SELECT id, status FROM offers WHERE duty_id = ?")
        .all(dutyRow.id);
      for (const offer of offers) {
        db.prepare("UPDATE offers SET updated_at = ? WHERE id = ?").run(timestamp, offer.id);
        if (offer.status === "active") {
          db.prepare(
            "INSERT INTO app_events (event_type, entity_type, entity_id, payload_json, created_at) VALUES ('offer_updated', 'offer', ?, '{}', ?)"
          ).run(offer.id, timestamp);
        }
      }
      for (const parsedDuty of parsed.duties || []) {
        if (parsedDuty.category !== "flight") continue;
        if (
          parsedDuty.startDate === dutyRow.start_date &&
          parsedDuty.endDate === dutyRow.end_date &&
          (parsedDuty.route || null) === (dutyRow.route || null)
        ) {
          parsedDuty.startDate = rest.startDate;
          updateEvidence(JSON.stringify(parsedDuty.evidence || {}), {
            kind,
            rest,
            originalStart: dutyRow.start_date
          });
          const nextDutyEvidence = updateEvidence(
            JSON.stringify(parsedDuty.evidence || {}),
            { kind, rest, originalStart: dutyRow.start_date }
          );
          if (nextDutyEvidence) parsedDuty.evidence = JSON.parse(nextDutyEvidence);
        }
      }
      rest.explicitRest = true;
    }
    updatedDuties += 1;
    report.push({
      source: source.id,
      duty: dutyRow.id,
      code: dutyRow.duty_code,
      route: dutyRow.route,
      from: dutyRow.start_date,
      to: rest.startDate,
      kind,
      markColor: marks.find((mark) => markNearRest(mark, rest.bbox))?.color
    });
  }
  if (apply && changed.length) {
    db.prepare("UPDATE parses SET result_json = ? WHERE id = ?").run(
      JSON.stringify(parsed),
      source.parse_id
    );
  }
}

console.log(JSON.stringify({ apply, hours, sources: sources.length, candidates, confirmedTotal, updatedDuties, sample: report }, null, 2));
