import { config } from "./config.js";
import { freezeStatus } from "./freeze.js";
import { isFreighterEvidence } from "./freighters.js";
import { classifyTripKind, loadRouteIndex } from "./airlabs.js";
import { minimumVisibleDutyDate } from "./marketTime.js";
import { maskStaffId } from "./pipeline/staffIds.js";
import { evaluateReciprocal } from "./pipeline/matching.js";

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MAX_CHAINS = 12;
const MAX_GHOSTS = 12;

function safeJson(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function toIso(value) {
  if (!value) return null;
  if (typeof value === "string") {
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
  }
  if (typeof value === "object") {
    if (value.iso) return toIso(value.iso);
    if (value.year && value.month && value.day) {
      return `${value.year}-${pad(value.month)}-${pad(value.day)}`;
    }
  }
  return null;
}

function wantedRanges(row) {
  const entries = safeJson(row.wanted_dates_json, []);
  const out = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    const start = toIso(entry?.start) || toIso(entry?.startDate) || toIso(entry);
    const end = toIso(entry?.end) || toIso(entry?.endDate) || start;
    if (start) out.push({ start, end: end || start });
  }
  return out;
}

function dateRange(start, end, limit = 18) {
  const out = [];
  if (!start) return out;
  const cursor = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end || start}T00:00:00Z`);
  if (!Number.isFinite(cursor.getTime()) || !Number.isFinite(last.getTime())) return out;
  while (cursor <= last && out.length < limit) {
    out.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

function parseWants(row) {
  const dates = wantedRanges(row);
  const routes = safeJson(row.wanted_routes_json, [])
    .map((code) => String(code || "").toUpperCase())
    .filter(Boolean);
  const types = safeJson(row.wanted_types_json, [])
    .map((type) => String(type || "").toUpperCase())
    .filter(Boolean);
  const text = String(row.wanted_text || "").trim();
  const openText = /\b(open to (anything|any)|anything|any duty|any trip|flexible|whatever|no preference)\b/i.test(text);
  const openType = types.some((type) => /^(ANY|OPEN|NTA?)$/.test(type));
  const hasWanted = Boolean(dates.length || routes.length || types.length || text);
  return {
    dates,
    routes,
    types,
    text,
    hasWanted,
    open: !hasWanted || openText || openType
  };
}

function wantsLabel(wants) {
  if (wants.open) return "Open to anything";
  const parts = [];
  if (wants.routes.length) parts.push(wants.routes.join(" / "));
  if (wants.dates.length) {
    parts.push(
      wants.dates
        .map((range) => {
          const start = shortIso(range.start);
          const end = shortIso(range.end);
          return start === end ? start : `${start} → ${end}`;
        })
        .join(", ")
    );
  }
  if (wants.types.length) parts.push(wants.types.join(" / "));
  if (!parts.length && wants.text) parts.push(wants.text.slice(0, 90));
  return parts.join(" · ") || "Open to anything";
}

function shortIso(iso) {
  const date = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return String(iso || "");
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC"
  }).format(date);
}

function chainReason(reason) {
  return String(reason || "")
    .replace(/\bYour outgoing duty\b/gi, "The offered duty")
    .replace(/\byour outgoing duty\b/gi, "the offered duty");
}

function redact(value, canSeeStaff) {
  const text = String(value || "");
  if (canSeeStaff) return text;
  return text.replace(/\b\d{6,}\b/g, (match) => maskStaffId(match));
}

function samePilot(a, b) {
  if (!a || !b) return false;
  if (a.ownerId && b.ownerId && Number(a.ownerId) === Number(b.ownerId)) return true;
  if (a.staffNumber && b.staffNumber && String(a.staffNumber) === String(b.staffNumber)) return true;
  return false;
}

function outgoingDuty(offer) {
  const codes = [...offer.routeCodes];
  if (offer.freighter && !codes.map((code) => String(code).toUpperCase()).includes("DWC")) {
    codes.push("DWC");
  }
  return {
    start_date: offer.startDate,
    end_date: offer.endDate,
    route: offer.route,
    route_codes_json: JSON.stringify(codes),
    evidence_json: offer.evidenceJson,
    duty_code: offer.dutyCode
  };
}

function nodeForOffer(offer, { verified, viewerId }) {
  const canSee = verified || offer.isYours;
  return {
    key: offer.key,
    kind: "market",
    offerId: offer.offerId,
    dutyId: offer.dutyId,
    ownerId: offer.ownerId,
    isYours: offer.isYours,
    staffId: canSee && offer.staffNumber ? offer.staffNumber : maskStaffId(offer.staffNumber),
    staffVisible: Boolean(canSee && offer.staffNumber),
    staffKnown: Boolean(offer.staffNumber),
    route: offer.route,
    routeCodes: offer.routeCodes,
    freighter: offer.freighter,
    startDate: offer.startDate,
    endDate: offer.endDate,
    times: offer.times,
    dutyCode: offer.dutyCode,
    flightNumber: offer.flightNumber,
    tripKind: offer.tripKind,
    compensation: offer.compensation,
    wantsLabel: wantsLabel(offer.wants),
    wantsOpen: offer.wants.open,
    wantedRoutes: offer.wants.routes,
    wantedTypes: offer.wants.types,
    wantedRanges: offer.wants.dates,
    wantedText: redact(offer.wantedText, canSee),
    posterNote: redact(offer.posterNote, canSee).slice(0, 240),
    updatedAt: offer.updatedAt,
    ghost: false
  };
}

function ghostNode(ghost) {
  return {
    key: ghost.key,
    kind: "airlabs",
    offerId: null,
    dutyId: null,
    ownerId: null,
    isYours: false,
    staffId: null,
    staffVisible: false,
    staffKnown: false,
    route: ghost.route,
    routeCodes: ghost.routeCodes,
    freighter: ghost.freighter,
    startDate: ghost.startDate,
    endDate: ghost.endDate,
    times: ghost.times,
    dutyCode: ghost.flightNumber,
    flightNumber: ghost.flightNumber,
    tripKind: "standard",
    compensation: false,
    wantsLabel: "Pilot unknown — assume open to anything",
    wantsOpen: true,
    wantedRoutes: [],
    wantedTypes: [],
    wantedRanges: [],
    wantedText: "",
    posterNote: "Airlabs schedule only. Not a market offer — find the operating pilot and ask.",
    updatedAt: null,
    ghost: true,
    airline: ghost.airline
  };
}

function findAirlabsFlight(db, route, start, end) {
  const code = String(route || "").toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return null;
  for (const date of dateRange(start, end)) {
    const row = db
      .prepare(
        `SELECT * FROM airlabs_flight_dates
         WHERE flight_date = ? AND arr_iata = ? AND dep_iata IN ('DXB', 'DWC')
         ORDER BY TIME(dep_time) LIMIT 1`
      )
      .get(date, code);
    if (row) return { ...row, flight_date: date };
  }
  const candidates = db
    .prepare(
      `SELECT * FROM airlabs_routes
       WHERE arr_iata = ? AND dep_iata IN ('DXB', 'DWC')
       ORDER BY CAST(flight_number AS INTEGER) LIMIT 20`
    )
    .all(code);
  for (const date of dateRange(start, end)) {
    const weekday = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
    const match = candidates.find((row) => {
      const days = safeJson(row.days_json, []);
      return !days.length || days.includes(weekday);
    });
    if (match) return { ...match, flight_date: date };
  }
  return null;
}

export function buildChains(db, user, { includeAirlabs = false, verified = false, now = new Date() } = {}) {
  const minDutyDate = minimumVisibleDutyDate(now);
  db.prepare(
    "UPDATE offers SET status = 'expired', updated_at = ? WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at < ?"
  ).run(new Date(now).toISOString(), new Date(now).toISOString());

  const rows = db
    .prepare(
      `SELECT o.id AS offer_id, o.owner_user_id, o.wanted_dates_json, o.wanted_routes_json,
              o.wanted_types_json, o.wanted_text, o.compensation_flag, o.created_at, o.updated_at,
              d.id AS duty_id, d.category, d.duty_code, d.route, d.route_codes_json,
              d.start_date, d.end_date, d.times_json, d.evidence_json,
              src.caption AS source_caption,
              s.normalized_value AS staff_number
       FROM offers o
       LEFT JOIN duties d ON d.id = o.duty_id
       JOIN sources src ON src.id = o.source_id
       LEFT JOIN staff_ids s ON s.id = o.staff_id_id
       WHERE o.status = 'active' AND o.intent = 'offered' AND src.archived_at IS NULL
         AND d.start_date IS NOT NULL AND d.category = 'flight'
         AND (d.start_date >= ? OR o.owner_user_id = ?)
         AND (s.normalized_value IS NULL OR ? IS NULL OR s.normalized_value <> ? OR o.owner_user_id = ?)
       ORDER BY o.updated_at DESC, o.id DESC LIMIT 1000`
    )
    .all(minDutyDate, user.id, user.staff_number ?? null, user.staff_number ?? null, user.id);

  const routeIndex = loadRouteIndex(db);
  const offers = rows.map((row) => {
    const routeCodes = safeJson(row.route_codes_json, []).map((code) => String(code).toUpperCase());
    const freighter = isFreighterEvidence(row.evidence_json);
    const numeric = (String(row.duty_code || "").match(/^(\d{1,4})/) || [])[1] || "";
    const tripKind = classifyTripKind(routeIndex, numeric, routeCodes);
    const wants = parseWants(row);
    return {
      key: `offer:${row.offer_id}`,
      offerId: row.offer_id,
      dutyId: row.duty_id,
      ownerId: row.owner_user_id,
      staffNumber: row.staff_number || null,
      isYours: Number(row.owner_user_id) === Number(user.id),
      route: row.route,
      routeCodes,
      freighter,
      startDate: row.start_date,
      endDate: row.end_date,
      times: safeJson(row.times_json, []),
      dutyCode: row.duty_code,
      flightNumber: tripKind.flightNumber || null,
      tripKind: tripKind.kind,
      compensation: Boolean(row.compensation_flag),
      evidenceJson: row.evidence_json,
      wantedText: row.wanted_text,
      posterNote: row.source_caption,
      updatedAt: row.updated_at || row.created_at,
      wants,
      row,
      ghost: false
    };
  });

  const edges = offers.map(() => []);
  for (let i = 0; i < offers.length; i += 1) {
    for (let j = 0; j < offers.length; j += 1) {
      if (i === j) continue;
      const wanter = offers[i];
      const giver = offers[j];
      if (samePilot(wanter, giver)) continue;
      if (wanter.wants.open) {
        edges[i].push({
          to: j,
          status: "open",
          weight: 1,
          reason: "Open to anything — this leg can close with any duty.",
          speculative: false
        });
        continue;
      }
      try {
        const reciprocal = evaluateReciprocal({ offer: wanter.row, outgoing: outgoingDuty(giver) });
        if (reciprocal?.status === "fit" || reciprocal?.status === "possible") {
          edges[i].push({
            to: j,
            status: reciprocal.status,
            weight: reciprocal.status === "fit" ? 3 : 2,
            reason: chainReason(reciprocal.reason),
            speculative: false
          });
        }
      } catch {
        // Best effort; malformed offers simply do not create a link.
      }
    }
  }

  const ghosts = [];
  const seenGhosts = new Set();
  if (includeAirlabs) {
    for (const offer of offers) {
      if (!offer.wants.routes.length) continue;
      for (const route of offer.wants.routes) {
        const covered = offers.some(
          (other) =>
            other !== offer &&
            (other.routeCodes.includes(route) || (offer.wants.types.includes("FREIGHTER") && other.freighter))
        );
        if (covered) continue;
        const ranges = offer.wants.dates.length
          ? offer.wants.dates
          : [{ start: offer.startDate, end: offer.endDate || offer.startDate }];
        for (const range of ranges) {
          const flight = findAirlabsFlight(db, route, range.start, range.end);
          if (!flight) continue;
          const flightNumber = flight.flight_number || flight.flight_iata || "";
          const dep = String(flight.dep_iata || "").toUpperCase();
          const arr = String(flight.arr_iata || "").toUpperCase();
          const key = `airlabs:${flightNumber}:${dep}:${arr}:${flight.flight_date}`;
          if (seenGhosts.has(key)) continue;
          seenGhosts.add(key);
          const ghost = {
            key,
            flightNumber,
            airline: flight.airline_iata || config.airlabsAirlineIata,
            route: `${dep}–${arr}`,
            routeCodes: [dep, arr],
            freighter: arr === "DWC",
            startDate: flight.flight_date,
            endDate: flight.flight_date,
            times: [flight.dep_time, flight.arr_time].filter(Boolean),
            depTime: flight.dep_time || null,
            arrTime: flight.arr_time || null,
            durationMinutes: Number(flight.duration) || null,
            source: "airlabs"
          };
          ghosts.push(ghost);
          if (ghosts.length >= MAX_GHOSTS) break;
        }
        if (ghosts.length >= MAX_GHOSTS) break;
      }
      if (ghosts.length >= MAX_GHOSTS) break;
    }
  }

  const ghostOffers = ghosts.map((ghost) => {
    const duty = {
      start_date: ghost.startDate,
      end_date: ghost.endDate,
      route: ghost.route,
      route_codes_json: JSON.stringify(ghost.routeCodes),
      evidence_json: JSON.stringify({
        evidence: {
          tripGroup: {
            droppedBase: ghost.freighter ? "DWC" : null,
            sourceRoutes: [ghost.routeCodes]
          }
        }
      }),
      duty_code: ghost.flightNumber
    };
    return { ...ghost, duty };
  });

  for (const ghost of ghostOffers) {
    const ghostIndex = offers.length;
    const ghostEntry = {
      key: ghost.key,
      offerId: null,
      dutyId: null,
      ownerId: null,
      staffNumber: null,
      isYours: false,
      route: ghost.route,
      routeCodes: ghost.routeCodes,
      freighter: ghost.freighter,
      startDate: ghost.startDate,
      endDate: ghost.endDate,
      times: ghost.times,
      dutyCode: ghost.flightNumber,
      flightNumber: ghost.flightNumber,
      tripKind: "standard",
      compensation: false,
      evidenceJson: ghost.duty.evidence_json,
      wantedText: "",
      posterNote: "",
      updatedAt: null,
      wants: { dates: [], routes: [], types: [], text: "", hasWanted: false, open: true },
      row: null,
      ghost: true,
      ghostMeta: ghost
    };
    offers.push(ghostEntry);
    edges.push([]);
    for (let j = 0; j < offers.length; j += 1) {
      if (j === ghostIndex) continue;
      const real = offers[j];
      if (!real.ghost && real.startDate) {
        try {
          const reciprocal = evaluateReciprocal({ offer: real.row, outgoing: ghost.duty });
          if (reciprocal?.status === "fit" || reciprocal?.status === "possible") {
            edges[j].push({
              to: ghostIndex,
              status: reciprocal.status,
              weight: reciprocal.status === "fit" ? 2.5 : 1.5,
              reason: `${chainReason(reciprocal.reason)} (Airlabs extra flight; pilot unknown.)`,
              speculative: true
            });
          }
        } catch {
          // ignore
        }
      }
      edges[ghostIndex].push({
        to: j,
        status: "open",
        weight: 0.6,
        reason: "Airlabs extra flight — the operating pilot is not on the market; find their staff ID and ask.",
        speculative: true
      });
    }
  }

  const seen = new Set();
  const candidates = [];
  const total = offers.length;
  for (let i = 0; i < total; i += 1) {
    for (const e1 of edges[i]) {
      const j = e1.to;
      if (j === i) continue;
      for (const e2 of edges[j]) {
        const k = e2.to;
        if (k === i || k === j) continue;
        const e3 = edges[k].find((edge) => edge.to === i);
        if (!e3) continue;
        const nodes = [i, j, k];
        const ghostCount = nodes.filter((index) => offers[index].ghost).length;
        if (ghostCount > 1) continue;
        const minIndex = nodes.indexOf(Math.min(...nodes));
        const rotated = [...nodes.slice(minIndex), ...nodes.slice(0, minIndex)];
        const key = rotated.map((index) => offers[index].key).join("|");
        if (seen.has(key)) continue;
        seen.add(key);
        const links = rotated.map((from, index) => {
          const to = rotated[(index + 1) % 3];
          const edge = edges[from].find((candidate) => candidate.to === to);
          return {
            from: offers[to].key,
            to: offers[from].key,
            wanter: offers[from].key,
            giver: offers[to].key,
            status: edge?.status || "open",
            reason: edge?.reason || "Open to anything.",
            weight: edge?.weight || 1,
            speculative: Boolean(edge?.speculative)
          };
        });
        const score =
          links.reduce((sum, link) => sum + link.weight, 0) +
          (ghostCount ? 0 : 2) -
          ghostCount * 1.2;
        candidates.push({
          id: key,
          score: Number(score.toFixed(2)),
          ghostCount,
          nodes: rotated,
          links
        });
        if (candidates.length > 120) break;
      }
      if (candidates.length > 120) break;
    }
    if (candidates.length > 120) break;
  }

  candidates.sort((a, b) => b.score - a.score || a.ghostCount - b.ghostCount);
  const chains = candidates.slice(0, MAX_CHAINS).map((chain, index) => ({
    id: chain.id,
    rank: index + 1,
    score: chain.score,
    ghostCount: chain.ghostCount,
    nodes: chain.nodes.map((nodeIndex) =>
      offers[nodeIndex].ghost
        ? ghostNode(offers[nodeIndex].ghostMeta)
        : nodeForOffer(offers[nodeIndex], { verified, viewerId: user.id })
    ),
    links: chain.links,
    summary: chain.links
      .map((link) => {
        const giver = offers.find((offer) => offer.key === link.giver);
        const wanter = offers.find((offer) => offer.key === link.wanter);
        const giverLabel = giver?.ghost ? `Airlabs ${giver.flightNumber || "flight"}` : giver?.route || "duty";
        return `${giverLabel} → ${wanter?.route || "wanted duty"} (${link.status})`;
      })
      .join("; ")
  }));

  return {
    chains,
    stats: {
      offers: offers.filter((offer) => !offer.ghost).length,
      ghosts: ghosts.length,
      edges: edges.reduce((sum, list) => sum + list.length, 0),
      chains: chains.length
    },
    includeAirlabs,
    freeze: freezeStatus(db, now),
    generatedAt: new Date(now).toISOString()
  };
}
