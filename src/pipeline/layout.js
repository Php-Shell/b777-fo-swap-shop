import {
  addDays,
  compareDate,
  dateToIso,
  dayDiff,
  extractContext,
  formatDate,
  isValidDate,
  monthNumber,
  parseDateText,
  weekdayFor,
  weekdayNumber
} from "./dates.js";
import { extractRouteNearDuty, extractRoutesFromText } from "./routes.js";
import { isUlorRoute } from "../ulrAirports.js";

const BASE_AIRPORTS = new Set(["DXB", "DWC"]);
const OFF_ROUTE_CODES = new Set(["XX", "XXR", "XXH", "XXT", "XXM", "XXC"]);
const REST_TEXT = /\bREST(?:\s+DAY)?\b/i;

const DUTY_LABELS = {
  off: /\b(OFF|DO|DAY OFF|REST|REST DAY|LEAVE|VACATION|VAC|HOLIDAY|ROSTERED OFF|XX(?:R|T|H)?|AD|RSV(?:-?2)?|RESERVE|RES|US\s*VISA|AVAILABLE(?:\s+DUTY(?:\s+DAY)?)?)\b/i,
  sim: /(?:\bS[Il1]M\b|SIMULATOR|SIM\s*SESSION|SESS[|Il1]ON)/i,
  training: /\b(TRG|TRAINING|COURSE|CBT|SEP|LPC|OPC|CHECK RIDE)\b/i,
  sby: /\b(SBY|STBY|STANDBY)\b|STANDBY\s*FOR\s*(?:ULR|LRV|LR)\d*/i,
  office: /\bOFFICE\b/i,
  flight: /\b(FLT|FLIGHT|DUTY|FERRY|POSITION|DH|DEADHEAD|CHECK)\b/i,
  other: /\b(GND|GROUND|RESERVE|RES|ADMIN|MEETING|MEDICAL|APT)\b/i
};

export const MULTI_SECTOR_SOLO_ROUTES = {
  MEX: "BCN–MEX–BCN–DXB",
  EWR: "ATH–EWR–ATH–DXB",
  KTI: "SIN–KTI–SIN–DXB",
  CRK: "CEB–CRK–CEB–DXB"
};

export function multiSectorAloneReason(duty) {
  if (!duty || duty.category !== "flight") return null;
  let codes = (Array.isArray(duty.routeCodes) ? duty.routeCodes : [])
    .map((code) => String(code || "").toUpperCase())
    .filter((code) => /^[A-Z]{3}$/.test(code));
  if (!codes.length && duty.route) {
    codes = String(duty.route).toUpperCase().match(/\b[A-Z]{3}\b/g) || [];
  }
  const unique = [...new Set(codes)];
  if (!unique.length) return null;
  const nonBase = unique.filter((code) => !BASE_AIRPORTS.has(code));
  const candidates = nonBase.length ? nonBase : unique;
  const code = candidates.length === 1 ? candidates[0] : null;
  const fullRoute = code ? MULTI_SECTOR_SOLO_ROUTES[code] : null;
  if (!fullRoute) return null;
  return `${code} can never be alone — it is part of the multi-sector trip ${fullRoute}. Review this duty.`;
}

function warnMultiSectorDuty(duty) {
  const reason = multiSectorAloneReason(duty);
  if (!reason) return duty;
  const reasons = Array.isArray(duty.uncertainReasons) ? [...duty.uncertainReasons] : [];
  if (!reasons.includes(reason)) reasons.push(reason);
  duty.uncertainReasons = reasons;
  duty.uncertain = true;
  return duty;
}

function applyRouteSectorWarnings(layout) {
  if (!layout || !Array.isArray(layout.duties)) return layout;
  const warnings = [];
  for (const duty of layout.duties) {
    warnMultiSectorDuty(duty);
    for (const reason of duty.uncertainReasons || []) {
      if (reason.includes("multi-sector trip") && !warnings.includes(reason)) warnings.push(reason);
    }
  }
  if (warnings.length) {
    const existing = Array.isArray(layout.warnings) ? layout.warnings : [];
    layout.warnings = [...new Set([...existing, ...warnings])];
  }
  return layout;
}

function overlap(a1, a2, b1, b2) {
  return Math.max(0, Math.min(a2, b2) - Math.max(a1, b1));
}

function normalizeToken(token) {
  const box = token.box || {};
  const x = Number(box.x ?? token.x ?? 0);
  const y = Number(box.y ?? token.y ?? 0);
  const width = Math.max(1, Number(box.width ?? box.w ?? token.width ?? 1));
  const height = Math.max(1, Number(box.height ?? box.h ?? token.height ?? 1));
  return {
    text: String(token.text || "").replace(/\s+/g, " ").trim(),
    confidence: Math.max(0, Math.min(1, Number(token.confidence ?? token.conf ?? 0))),
    box: { x, y, width, height },
    cx: x + width / 2,
    cy: y + height / 2
  };
}

export function groupLines(tokens) {
  const sorted = tokens
    .map(normalizeToken)
    .filter((token) => token.text)
    .sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  if (!sorted.length) return [];
  const heights = sorted.map((token) => token.box.height).sort((a, b) => a - b);
  const medianHeight = heights[Math.floor(heights.length / 2)] || 10;
  const lines = [];
  for (const token of sorted) {
    let target = null;
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 4); i -= 1) {
      const line = lines[i];
      const verticalOverlap = overlap(
        token.box.y,
        token.box.y + token.box.height,
        line.box.y,
        line.box.y + line.box.height
      );
      if (
        verticalOverlap > Math.min(token.box.height, line.box.height) * 0.45 ||
        Math.abs(token.cy - line.cy) < medianHeight * 0.55
      ) {
        target = line;
        break;
      }
    }
    if (!target) {
      lines.push({
        tokens: [token],
        text: token.text,
        confidence: token.confidence,
        box: { ...token.box },
        cx: token.cx,
        cy: token.cy
      });
    } else {
      target.tokens.push(token);
      target.tokens.sort((a, b) => a.box.x - b.box.x);
      target.text = target.tokens.map((item) => item.text).join(" ");
      target.confidence =
        target.tokens.reduce((sum, item) => sum + item.confidence, 0) / target.tokens.length;
      const minX = Math.min(target.box.x, token.box.x);
      const minY = Math.min(target.box.y, token.box.y);
      const maxX = Math.max(target.box.x + target.box.width, token.box.x + token.box.width);
      const maxY = Math.max(target.box.y + target.box.height, token.box.y + token.box.height);
      target.box = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
      target.cx = minX + (maxX - minX) / 2;
      target.cy = minY + (maxY - minY) / 2;
    }
  }
  return lines.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
}

function findWeekdayHeader(lines) {
  for (const line of lines) {
    const words = line.text.match(/\b(Mon(?:day)?|Tue(?:sday|s)?|Wed(?:nesday)?|Thu(?:rsday|rs)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)\b/gi) || [];
    const unique = new Set(words.map((word) => weekdayNumber(word)));
    if (unique.size >= 5) {
      const headers = [];
      if (line.tokens.length >= 5) {
        for (const token of line.tokens) {
          const value = weekdayNumber(token.text.replace(/[^A-Za-z]/g, ""));
          if (value !== null) {
            headers.push({ weekday: value, x: token.cx, text: token.text, box: token.box });
          }
        }
      }
      if (headers.length < 5) {
        const matches = [...line.text.matchAll(/\b(Mon(?:day)?|Tue(?:sday|s)?|Wed(?:nesday)?|Thu(?:rsday|rs)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)\b/gi)];
        for (let index = 0; index < matches.length; index += 1) {
          const width = line.box.width / matches.length;
          headers.push({
            weekday: weekdayNumber(matches[index][0]),
            x: line.box.x + width * (index + 0.5),
            text: matches[index][0],
            box: { x: line.box.x + width * index, y: line.box.y, width, height: line.box.height }
          });
        }
      }
      headers.sort((a, b) => a.x - b.x);
      return { line, headers };
    }
  }
  return null;
}

function clusterCenters(values, tolerance) {
  const sorted = [...values].sort((a, b) => a - b);
  const clusters = [];
  for (const value of sorted) {
    const last = clusters[clusters.length - 1];
    if (!last || value - last.center > tolerance) {
      clusters.push({ center: value, values: [value] });
    } else {
      last.values.push(value);
      last.center = last.values.reduce((sum, item) => sum + item, 0) / last.values.length;
    }
  }
  return clusters;
}

export function numericDayTokens(tokens, headerBox) {
  const out = [];
  for (const token of tokens) {
    const raw = String(token.text || "").trim();
    const compact = raw.replace(/\s+/g, "");
    // Only accept a token that is essentially a bare day number. Stripping all
    // non-digits would turn UI text such as "Request(1)" into day 1.
    if (!/^\d{1,2}[.,]?$/.test(compact)) continue;
    const day = Number(compact.replace(/[.,]$/, ""));
    if (day < 1 || day > 31) continue;
    if (headerBox && token.cy <= headerBox.y + headerBox.height * 0.8) continue;
    out.push({ ...token, day, originalText: token.text });
  }
  return out;
}

function inferCalendarContext(cells, headerWeekdays, referenceDate) {
  const reference = new Date(referenceDate);
  if (!Number.isFinite(reference.getTime())) return null;
  if (headerWeekdays.length < 5 || headerWeekdays[0] === undefined) return null;
  const refYear = reference.getUTCFullYear();
  const refMonth = reference.getUTCMonth() + 1;
  const candidates = [];
  for (const delta of [-1, 0, 1]) {
    const first = new Date(Date.UTC(refYear, refMonth - 1 + delta, 1));
    const year = first.getUTCFullYear();
    const month = first.getUTCMonth() + 1;
    const dayOneWeekday = first.getUTCDay();
    const offset = (dayOneWeekday - headerWeekdays[0] + 7) % 7;
    for (const rowOffset of [0, 1, 2, 3]) {
      let matches = 0;
      let misses = 0;
      for (const cell of cells) {
        const token = cell.dayTokens[0];
        if (!token || !isValidDate(year, month, token.day)) {
          misses += 1;
          continue;
        }
        const weekday = new Date(Date.UTC(year, month - 1, token.day)).getUTCDay();
        const expectedCol = headerWeekdays.indexOf(weekday);
        const expectedRow = Math.floor((offset + token.day - 1) / 7) - rowOffset;
        if (expectedCol === cell.col && expectedRow === cell.row) matches += 1;
        else misses += 1;
      }
      if (matches >= 5 && matches > misses * 3) {
        const origin = addDays(
          { year, month, day: 1 },
          -(offset + rowOffset * 7)
        );
        candidates.push({ year, month, matches, misses, rowOffset, origin });
      }
    }
  }
  const referenceIndex = refYear * 12 + (refMonth - 1);
  candidates.sort(
    (a, b) =>
      b.matches - a.matches ||
      a.misses - b.misses ||
      Math.abs(a.year * 12 + (a.month - 1) - referenceIndex) -
        Math.abs(b.year * 12 + (b.month - 1) - referenceIndex)
  );
  return candidates[0] || null;
}

function buildCalendar(lines, tokens, context, referenceDate = null, { extendRestDays = false } = {}) {
  const header = findWeekdayHeader(lines);
  if (!header) return null;
  const headerBottom = header.line.box.y + header.line.box.height;
  const columnTolerance = Math.max(20, (header.line.box.width || 200) / 14);
  const allDayTokens = numericDayTokens(tokens, header.line.box);
  let columns = clusterCenters(allDayTokens.map((token) => token.cx), columnTolerance);
  if (columns.length < 5 || columns.length > 7) {
    const headerColumns = clusterCenters(header.headers.map((item) => item.x), columnTolerance);
    if (headerColumns.length < 5 || headerColumns.length > 7) return null;
    columns = headerColumns;
  }
  const dayTokens = allDayTokens.filter((token) =>
    columns.some((column) => Math.abs(column.center - token.cx) < (header.line.box.width || 300) / 10)
  );
  if (dayTokens.length < 5) return null;
  const rowClusters = clusterCenters(dayTokens.map((token) => token.cy), 12);
  if (rowClusters.length < 2 && dayTokens.length < 8) return null;
  const rowCenters = rowClusters.map((row) => row.center);
  const rowTolerance = Math.max(14, (rowCenters[1] || rowCenters[0] + 30) - rowCenters[0]) / 2;
  const columnLefts = columns.map((column, index) => {
    const left =
      index === 0
        ? column.center - ((columns[1]?.center || column.center + 40) - column.center) / 2
        : (columns[index - 1].center + column.center) / 2;
    return left;
  });
  const columnRightEdges = columns.map((column, index) => {
    return index === columns.length - 1
      ? column.center + ((column.center - columns[index - 1].center) / 2 || 40)
      : (column.center + columns[index + 1].center) / 2;
  });
  const firstRowY = rowCenters[0];
  const lastRowY =
    rowCenters.length > 1 ? rowCenters[rowCenters.length - 1] : firstRowY + rowTolerance * 2;

  function rowIndexFor(y) {
    if (rowCenters.length <= 1) return Math.max(0, Math.round((y - firstRowY) / Math.max(20, rowTolerance * 2)));
    let best = 0;
    let distance = Infinity;
    for (let index = 0; index < rowCenters.length; index += 1) {
      const candidate = Math.abs(y - rowCenters[index]);
      if (candidate < distance) {
        distance = candidate;
        best = index;
      }
    }
    return best;
  }
  function colIndexFor(x) {
    let best = 0;
    let distance = Infinity;
    for (let index = 0; index < columns.length; index += 1) {
      const candidate = Math.abs(x - columns[index].center);
      if (candidate < distance) {
        distance = candidate;
        best = index;
      }
    }
    return best;
  }

  const cells = [];
  const cellByKey = new Map();
  for (let row = 0; row < rowCenters.length; row += 1) {
    for (let col = 0; col < columns.length; col += 1) {
      const key = `${row}:${col}`;
      const cell = {
        row,
        col,
        cx: columns[col].center,
        cy: rowCenters[row],
        x: columnLefts[col],
        right: columnRightEdges[col],
        y: rowCenters[row] - rowTolerance,
        bottom: rowCenters[row] + rowTolerance,
        dayTokens: [],
        tokens: [],
        date: null,
        day: null
      };
      cellByKey.set(key, cell);
      cells.push(cell);
    }
  }
  for (const token of dayTokens) {
    const row = rowIndexFor(token.cy);
    const col = colIndexFor(token.cx);
    cellByKey.get(`${row}:${col}`).dayTokens.push(token);
  }

  const rowDayTops = new Map();
  for (const token of dayTokens) {
    const row = rowIndexFor(token.cy);
    const top = token.box.y;
    if (!rowDayTops.has(row) || top < rowDayTops.get(row)) rowDayTops.set(row, top);
  }
  for (const cell of cells) {
    const dayTop = rowDayTops.get(cell.row);
    const nextTop = rowDayTops.get(cell.row + 1);
    cell.y = dayTop ?? (rowCenters[cell.row] ?? cell.cy) - rowTolerance;
    cell.bottom = nextTop ? nextTop - 1 : lastRowY + rowTolerance * 1.5;
  }

  const headerSlots = columns.map((column) => {
    const near = header.headers
      .filter((item) => Math.abs(item.x - column.center) <= columnTolerance * 1.5)
      .sort((a, b) => Math.abs(a.x - column.center) - Math.abs(b.x - column.center))[0];
    return near ? near.weekday : null;
  });
  const knownHeaders = headerSlots.filter((value) => value !== null).length;
  let headerWeekdays = [...headerSlots];
  if (knownHeaders >= 5) {
    let bestStart = -1;
    let bestMatches = -1;
    for (let start = 0; start < 7; start += 1) {
      let matches = 0;
      headerSlots.forEach((weekday, index) => {
        if (weekday === null) return;
        if ((start + index) % 7 === weekday) matches += 1;
      });
      if (matches > bestMatches) {
        bestMatches = matches;
        bestStart = start;
      }
    }
    if (bestStart >= 0 && bestMatches >= knownHeaders - 1) {
      headerWeekdays = headerSlots.map((weekday, index) =>
        weekday === null ? (bestStart + index) % 7 : weekday
      );
    }
  }
  let inferredOrigin = null;
  if ((!context.year || !context.month) && referenceDate) {
    const inferred = inferCalendarContext(
      cells.filter((cell) => cell.dayTokens.length),
      headerWeekdays,
      referenceDate
    );
    if (inferred) {
      context.year = inferred.year;
      context.month = inferred.month;
      context.calendarSpan = true;
      context.inferredFromReference = true;
      context.evidence = "message_timestamp_grid";
      inferredOrigin = inferred.origin;
    }
  }
  let origin = inferredOrigin;
  if (!origin && context.year && context.month) {
    const dayOne = cells.find((cell) => cell.dayTokens.some((token) => token.day === 1));
    if (dayOne) {
      const first = dayOne.dayTokens.find((token) => token.day === 1);
      origin = addDays(
        { year: context.year, month: context.month, day: 1 },
        -(dayOne.row * 7 + dayOne.col)
      );
    } else {
      // Anchor the grid to the detected month using the first column weekday.
      // This avoids trusting leading/trailing adjacent-month day numbers when
      // the explicit day "1" was not read.
      const columnStart = headerWeekdays[0];
      if (Number.isInteger(columnStart)) {
        const firstWeekday = new Date(
          Date.UTC(context.year, context.month - 1, 1)
        ).getUTCDay();
        const offset = ((firstWeekday - columnStart) % 7 + 7) % 7;
        origin = addDays({ year: context.year, month: context.month, day: 1 }, -offset);
      }
      const validations = [];
      for (const cell of cells) {
        if (origin) break;
        for (const token of cell.dayTokens) {
          if (!isValidDate(context.year, context.month, token.day)) continue;
          const expectedColumn = columns.findIndex(
            (column) =>
              weekdayNumber(
                ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][
                  new Date(Date.UTC(context.year, context.month - 1, token.day)).getUTCDay()
                ]
              ) === null
                ? false
                : true
          );
          const weekday = new Date(Date.UTC(context.year, context.month - 1, token.day)).getUTCDay();
          const expectedCol = headerWeekdays.findIndex((value) => value === weekday);
          if (expectedCol >= 0 && expectedCol === cell.col) {
            validations.push({ cell, token });
          }
          void expectedColumn;
        }
      }
      if (validations.length >= 3) {
        const base = validations[0];
        origin = addDays(
          { year: context.year, month: context.month, day: base.token.day },
          -(base.cell.row * 7 + base.cell.col)
        );
      }
    }
  }

  for (const cell of cells) {
    if (origin) {
      const date = addDays(origin, cell.row * 7 + cell.col);
      cell.date = date || null;
      cell.day = date?.day ?? cell.dayTokens[0]?.day ?? null;
    } else {
      cell.day = cell.dayTokens[0]?.day ?? null;
    }
  }

  const gridTokens = tokens.filter(
    (token) =>
      token.cy > headerBottom &&
      token.cy < lastRowY + rowTolerance * 2 &&
      columns.some((column) => Math.abs(column.center - token.cx) < (header.line.box.width || 300) / 8)
  );
  for (const cell of cells) {
    cell.tokens = gridTokens.filter(
      (token) =>
        token.cx >= cell.x &&
        token.cx < cell.right &&
        token.cy >= cell.y &&
        token.cy <= cell.bottom &&
        !cell.dayTokens.some(
          (dayToken) =>
            Math.abs(dayToken.cx - token.cx) < 2 && Math.abs(dayToken.cy - token.cy) < 2
        )
    );
  }

  const marks = (tokens.__colorMarks || []).filter((mark) => {
    const box = mark.box || {};
    const cy = (box.y || 0) + (box.height || 0) / 2;
    return cy > headerBottom && cy < lastRowY + rowTolerance * 3;
  });

  const duties = [];
  const partial = [];
  const restDays = [];
  for (const cell of cells) {
    const cellText = cell.tokens.map((token) => token.text).join(" ");
    const dayText = cell.dayTokens.map((token) => token.text).join(" ");
    const combined = cellText.trim();
    const date = cell.date;
    const mark = marks.find((item) => {
      const box = item.box || {};
      const cx = (box.x || 0) + (box.width || 0) / 2;
      const cy = (box.y || 0) + (box.height || 0) / 2;
      return cx >= cell.x && cx < cell.right && cy >= cell.y && cy <= cell.bottom;
    });
    cell.empty = !cellText && !mark;
    if (/^\s*flight\s+[A-Z]{3}\s*$/i.test(cellText)) {
      continue;
    }
    const markKind = mark ? iconKindForMark(mark) : null;
    const details = parseDutyDetails(combined, { date, context, calendarCell: true });
    if (markKind && (details.category === "unknown" || details.category === "other")) {
      applyIconKind(details, markKind);
    }
    const restText = REST_TEXT.test(combined);
    const offWithoutRest = DUTY_LABELS.off.test(combined) && !restText;
    const explicitRest =
      Boolean(date) &&
      !details.dutyCode &&
      !details.route &&
      (restText || (markKind === "rest" && !offWithoutRest));
    if (explicitRest) {
      restDays.push({
        startDate: dateToIso(date),
        endDate: dateToIso(date),
        dateParts: { year: date.year, month: date.month, day: date.day },
        datePrecision: "full",
        yearInferred: Boolean(context.inferredFromReference),
        weekday: weekdayFor(date),
        confidence: 0.9,
        explicitRest: true,
        bbox: cellBox(cell),
        evidence: { rawText: combined }
      });
    }
    if (details.category === "unknown" && !details.dutyCode && !details.route) {
      if (!mark && cell.day) partial.push({ day: cell.day, date: dateToIso(date), bbox: cellBox(cell) });
      continue;
    }
    const hasEvidence = Boolean(
      details.dutyCode || details.route || details.category !== "unknown" || mark || cellText
    );
    if (!hasEvidence) {
      if (cell.day) partial.push({ day: cell.day, date: dateToIso(date), bbox: cellBox(cell) });
      continue;
    }
    const uncertainReasons = [...details.uncertainReasons];
    if (!context.year || !context.month) uncertainReasons.push("calendar month/year missing");
    if (!date) uncertainReasons.push("cell date could not be mapped");
    const duty = {
      category: details.category,
      dutyCode: details.dutyCode,
      safetyPilot: Boolean(details.safetyPilot),
      route: details.route,
      routeCodes: details.routeCodes,
      times: details.times,
      startDate: dateToIso(date),
      endDate: dateToIso(date),
      dateParts: date
        ? { year: date.year, month: date.month, day: date.day }
        : { year: null, month: context.month || null, day: cell.day || null },
      datePrecision: date ? (date.year ? "full" : "month-day") : cell.day ? "day-only" : "none",
      yearInferred: Boolean(context.inferredFromReference),
      weekday: date ? weekdayFor(date) : null,
      confidence: Math.min(0.9, Math.max(0.25, details.confidence * (date ? 1 : 0.65))),
      uncertain: Boolean(uncertainReasons.length),
      uncertainReasons,
      bbox: cellBox(cell),
      evidence: {
        rawText: `${dayText} ${cellText}`.trim(),
        day: cell.day,
        row: cell.row,
        col: cell.col,
        iconType: details.iconType || markKind || null,
        coloredMark: mark ? { color: mark.color, box: mark.box } : null,
        calendarContext: context,
        partialDate: !date
      }
    };
    void dayText;
    duties.push(duty);
  }

  const existingRestDates = new Set(restDays.map((rest) => rest.startDate).filter(Boolean));
  const gapRests = syntheticRestDaysForGaps(duties, existingRestDates);
  if (gapRests.length) restDays.push(...gapRests);
  const restBreakDates = restDays.map((rest) => rest.startDate).filter(Boolean);

  return {
    layoutType: "calendar",
    confidence: context.year && context.month ? 0.82 : 0.5,
    context,
    // Blank calendar cells are days off, not rest days. Never use them to pull
    // a trip's first day backwards. Only an explicit SBY lead-in may move the
    // start, and only via attachUlorStandbys.
    duties: groupCalendarTrips(duties, restBreakDates),
    cells: cells
      .filter((cell) => cell.date)
      .map((cell) => ({
        date: dateToIso(cell.date),
        x: cell.x,
        right: cell.right,
        y: cell.y,
        bottom: cell.bottom,
        row: cell.row,
        col: cell.col,
        empty: Boolean(cell.empty)
      })),
    partial,
    restDays,
    evidence: {
      weekdayHeaders: header.headers.map((item) => item.text),
      columns: columns.length,
      rows: rowCenters.length,
      dayTokens: dayTokens.length,
      origin: origin ? formatDate(origin) : null,
      monthYearVisible: Boolean(context.year && context.month && !context.inferredFromReference),
      monthYearInferred: Boolean(context.inferredFromReference),
      coloredMarks: marks.length
    },
    warnings: [
      ...(!context.year || !context.month ? ["Calendar month/year is not visible; dates are partial."] : []),
      ...(!origin && context.year && context.month ? ["Could not anchor calendar grid to day 1."] : [])
    ]
  };
}

function unionDutyBox(parts) {
  const boxes = parts.map((part) => part.bbox).filter(Boolean);
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  return { x, y, width: right - x, height: bottom - y };
}

function buildCalendarTrip(parts, droppedCode) {
  const first = parts[0];
  const last = parts[parts.length - 1];
  const routeCodes = parts.flatMap((part) => part.routeCodes || []);
  const lastCode = routeCodes[routeCodes.length - 1];
  if (BASE_AIRPORTS.has(lastCode)) routeCodes.pop();
  const hasFlightRoute = routeCodes.some((code) => !BASE_AIRPORTS.has(code));
  const reasons = [...new Set(parts.flatMap((part) => part.uncertainReasons || []))];
  if (!hasFlightRoute) reasons.push("base return only; no flight destination");
  const times = [...new Set(parts.flatMap((part) => part.times || []))];
  let endDate = last.endDate || last.startDate;
  let endParts = last.dateParts;
  if (droppedCode && BASE_AIRPORTS.has(droppedCode) && endDate) {
    const [year, month, day] = String(endDate).split("-").map(Number);
    const next = addDays({ year, month, day }, 1);
    if (next) {
      endDate = dateToIso(next);
      endParts = next;
    }
  }
  const evidence = {
    ...first.evidence,
    baseReturnOnly: !hasFlightRoute,
    rawText: parts
      .map((part) => part.evidence?.rawText)
      .filter(Boolean)
      .join(" | "),
    tripGroup: {
      partCount: parts.length,
      droppedBase: droppedCode || null,
      lastRouteDate: last.startDate || null,
      sourceRoutes: parts.map((part) => part.routeCodes || []),
      sourceParts: parts.map((part) => ({
        date: part.startDate || null,
        routes: part.routeCodes || []
      }))
    }
  };
  return {
    category: hasFlightRoute ? "flight" : "unknown",
    dutyCode: parts.map((part) => part.dutyCode).find(Boolean) || null,
    safetyPilot: parts.some((part) => part.safetyPilot),
    route: hasFlightRoute ? routeCodes.join("–") : null,
    routeCodes: hasFlightRoute ? routeCodes : [],
    times,
    startDate: first.startDate,
    endDate,
    dateParts: {
      ...(first.dateParts || {}),
      endYear: endParts?.year ?? null,
      endMonth: endParts?.month ?? null,
      endDay: endParts?.day ?? null
    },
    datePrecision: first.datePrecision,
    yearInferred: parts.some((part) => part.yearInferred),
    weekday: first.weekday,
    confidence: Math.min(0.9, ...parts.map((part) => part.confidence || 0.5)),
    uncertain: reasons.length > 0,
    uncertainReasons: reasons,
    bbox: unionDutyBox(parts) || first.bbox,
    evidence
  };
}

export function groupCalendarTrips(duties, breakDates = []) {
  const eligible = duties
    .filter(
      (duty) =>
        duty.category === "flight" &&
        Array.isArray(duty.routeCodes) &&
        duty.routeCodes.length > 0
    )
    .sort(
      (a, b) =>
        String(a.startDate || "9999-12-31").localeCompare(String(b.startDate || "9999-12-31")) ||
        (a.bbox?.y || 0) - (b.bbox?.y || 0) ||
        (a.bbox?.x || 0) - (b.bbox?.x || 0)
    );
  if (!eligible.length) return duties;
  const replacements = new Map();
  const consumed = new Set();
  let buffer = [];
  const finalize = (group, droppedCode) => {
    const trip = buildCalendarTrip(group, droppedCode);
    replacements.set(group[0], trip);
    for (const part of group) consumed.add(part);
    buffer = [];
  };
  const isoGap = (from, to) => {
    const a = String(from || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const b = String(to || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!a || !b) return 0;
    return Math.abs(
      dayDiff(
        { year: +b[1], month: +b[2], day: +b[3] },
        { year: +a[1], month: +a[2], day: +a[3] }
      ) || 0
    );
  };
  const contextDates = duties
    .filter(
      (duty) =>
        ["off", "training", "sim", "sby", "office"].includes(duty.category) &&
        duty.startDate
    )
    .map((duty) => duty.startDate);
  const contextBetween = (fromIso, toIso) =>
    Boolean(fromIso && toIso) &&
    (contextDates.some((date) => date > fromIso && date < toIso) ||
      breakDates.some((date) => date > fromIso && date < toIso));
  for (const duty of eligible) {
    const codes = duty.routeCodes;
    const lastCode = codes[codes.length - 1];
    const hasNonBase = codes.some((code) => !BASE_AIRPORTS.has(code));
    const baseOnly = codes.length === 1 && BASE_AIRPORTS.has(lastCode);
    if (buffer.length) {
      const last = buffer[buffer.length - 1];
      const lastDate = last.endDate || last.startDate;
      if (contextBetween(lastDate, duty.startDate)) {
        finalize([...buffer], null);
      } else if (!baseOnly && isoGap(lastDate, duty.startDate) > 2) {
        finalize([...buffer], null);
      }
    }
    if (baseOnly) {
      if (buffer.length) finalize([...buffer, duty], lastCode);
      else finalize([duty], lastCode);
      continue;
    }
    if (!hasNonBase) {
      if (buffer.length) finalize([...buffer, duty], lastCode);
      else finalize([duty], lastCode);
      continue;
    }
    buffer.push(duty);
    if (BASE_AIRPORTS.has(lastCode)) finalize([...buffer], lastCode);
  }
  if (!consumed.size) return duties.map(warnMultiSectorDuty);
  const result = [];
  for (const duty of duties) {
    if (consumed.has(duty)) {
      if (replacements.has(duty)) result.push(replacements.get(duty));
      continue;
    }
    result.push(duty);
  }
  return result.map(warnMultiSectorDuty);
}

function rectOverlapArea(a, b) {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return Math.max(0, right - left) * Math.max(0, bottom - top);
}

function colorChannels(color) {
  const match = String(color || "").match(/^#([0-9a-f]{6})$/i);
  if (!match) return null;
  const value = Number.parseInt(match[1], 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

function hsvFromChannels({ r, g, b }) {
  const rr = r / 255;
  const gg = g / 255;
  const bb = b / 255;
  const max = Math.max(rr, gg, bb);
  const min = Math.min(rr, gg, bb);
  const delta = max - min;
  let hue = 0;
  if (delta > 0) {
    if (max === rr) hue = ((gg - bb) / delta) % 6;
    else if (max === gg) hue = (bb - rr) / delta + 2;
    else hue = (rr - gg) / delta + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  return { h: hue, s: max === 0 ? 0 : delta / max, v: max };
}

export function iconKindForMark(mark) {
  const channels = colorChannels(mark?.color);
  if (!channels) return null;
  const { h, s, v } = hsvFromChannels(channels);
  if (s < 0.25 || v < 0.18) return null;
  const box = mark.box || {};
  const boxArea = Math.max(1, (box.width || 0) * (box.height || 0));
  const fill = Number(mark.area || 0) / boxArea;
  // Trip bars are large solid rectangles; they use the same blue family as the
  // rest icon but are not status icons. Ignore them here and let bar ends /
  // route labels handle the trip.
  if (boxArea >= 12000 && fill >= 0.9) return null;
  if (h >= 95 && h <= 150) return fill >= 0.42 ? "off" : "leave";
  if (h >= 20 && h <= 70) return "sim";
  if (h >= 170 && h <= 198) return "sby";
  if (h >= 200 && h <= 220) return "ad";
  if (h > 220 && h <= 250) return "rest";
  if (h >= 255 && h <= 310) return "us_visa";
  if (
    (h <= 12 || h >= 348) &&
    (box.width || 0) >= 60 &&
    (box.height || 0) >= 60 &&
    fill >= 0.5
  ) {
    return "flight";
  }
  return null;
}

function categoryForIcon(kind) {
  if (kind === "sim") return "sim";
  if (kind === "sby") return "sby";
  if (kind === "flight") return "flight";
  return "off";
}

function applyIconKind(details, kind) {
  if (!kind) return;
  details.category = categoryForIcon(kind);
  details.iconType = kind;
  details.uncertainReasons = [];
  details.confidence = Math.max(
    details.confidence || 0,
    kind === "flight" ? 0.8 : kind === "sim" ? 0.88 : 0.9
  );
}

function cellBox(cell) {
  return {
    x: cell.x,
    y: cell.y,
    width: Math.max(1, cell.right - cell.x),
    height: Math.max(1, cell.bottom - cell.y)
  };
}

function dateAnchorFromLine(line, context) {
  const ranges = parseDateText(line.text, context);
  if (!ranges.length) return [];
  const deduped = [];
  for (const range of ranges) {
    const same = deduped.find(
      (item) =>
        item.start.day === range.start.day &&
        item.start.month === range.start.month &&
        item.end.day === range.end.day &&
        item.end.month === range.end.month &&
        item.start.year === range.start.year
    );
    if (!same) deduped.push(range);
  }
  const sameDay = (a, b) => a.day === b.day && a.month === b.month;
  const isSingle = (item) => item.start.day === item.end.day && item.start.month === item.end.month;
  const coveredBy = (candidate, other) => {
    if (candidate === other) return false;
    if (isSingle(candidate)) {
      // Drop single days that are just the endpoints of a range, including
      // ranges that wrap across a month/year boundary (e.g. 30 Dec - 1 Jan).
      if (sameDay(candidate.start, other.start) || sameDay(candidate.start, other.end)) return true;
      if (
        other.start.month === other.end.month &&
        candidate.start.month === other.start.month
      ) {
        return candidate.start.day >= other.start.day && candidate.start.day <= other.end.day;
      }
      return false;
    }
    if (
      other.start.month === other.end.month &&
      candidate.start.month === candidate.end.month &&
      candidate.start.month === other.start.month
    ) {
      return (
        other.start.day <= candidate.start.day &&
        other.end.day >= candidate.end.day &&
        (other.start.day < candidate.start.day || other.end.day > candidate.end.day)
      );
    }
    return false;
  };
  return deduped.filter((range) => !deduped.some((other) => coveredBy(range, other)));
}

function parseDutyDetails(rawText, { date = null, endDate = null, context = {}, calendarCell = false } = {}) {
  let text = String(rawText || "").replace(/\s+/g, " ").trim();
  if (!text) {
    return {
      category: "unknown",
      dutyCode: null,
      route: null,
      routeCodes: [],
      times: [],
      confidence: 0.2,
      uncertainReasons: ["no readable duty text"]
    };
  }
  const times = [...text.matchAll(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g)].map((match) => match[0]);
  let work = text;
  for (const time of times) work = work.replace(time, " ");
  work = work.replace(/\b20\d{2}\b/g, " ");
  work = work.replace(/\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\b/gi, " ");
  if (date) {
    const dateTexts = [
      `${date.day}`,
      String(date.day).padStart(2, "0"),
      `${date.month}`,
      weekdayFor(date) || ""
    ].filter(Boolean);
    if (endDate) {
      dateTexts.push(
        `${endDate.day}`,
        String(endDate.day).padStart(2, "0"),
        `${endDate.month}`,
        weekdayFor(endDate) || ""
      );
    }
    for (const fragment of new Set(dateTexts.filter(Boolean))) {
      work = work.replace(new RegExp(`\\b${fragment}\\b`, "gi"), " ");
    }
  }
  let category = "unknown";
  if (DUTY_LABELS.off.test(work)) category = "off";
  else if (DUTY_LABELS.sim.test(work)) category = "sim";
  else if (DUTY_LABELS.training.test(work)) category = "training";
  else if (DUTY_LABELS.sby.test(work)) category = "sby";
  else if (DUTY_LABELS.office.test(work)) category = "office";
  else if (DUTY_LABELS.flight.test(work)) category = "flight";
  else if (DUTY_LABELS.other.test(work)) category = "other";

  const codeCandidates = [];
  const suffixPattern = /(?<![\w])(\d{2,6})\s*-\s*([A-Z])(?![\w])/g;
  let match;
  while ((match = suffixPattern.exec(work))) {
    const digits = match[1];
    const suffix = match[2];
    if (digits.length === 4 && /^20\d{2}$/.test(digits)) continue;
    if (date && Number(digits) === date.day && digits.length <= 2) continue;
    const before = work[match.index - 1] || "";
    const after = work[match.index + match[0].length] || "";
    const adjacentSeparator = /[-–—:>]/.test(before) || /[-–—:>]/.test(after);
    const score =
      (digits.startsWith("0") ? 2 : 0) +
      (digits.length === 3 ? 1 : 0) +
      (adjacentSeparator ? 2 : 0) +
      2;
    codeCandidates.push({
      code: `${digits}-${suffix}`,
      digits,
      suffix,
      safetyPilot: suffix === "A",
      score,
      index: match.index,
      end: match.index + match[0].length
    });
  }
  const codePattern = /(?<![\w])(\d{2,6})(?![\w])/g;
  while ((match = codePattern.exec(work))) {
    if (codeCandidates.some((item) => match.index >= item.index && match.index < item.end)) continue;
    const code = match[1];
    if (code.length === 4 && /^20\d{2}$/.test(code)) continue;
    if (date && Number(code) === date.day && code.length <= 2) continue;
    const before = work[match.index - 1] || "";
    const after = work[match.index + code.length] || "";
    const adjacentSeparator = /[-–—:>]/.test(before) || /[-–—:>]/.test(after);
    const score =
      (code.startsWith("0") ? 2 : 0) + (code.length === 3 ? 1 : 0) + (adjacentSeparator ? 2 : 0);
    codeCandidates.push({ code, digits: code, suffix: null, safetyPilot: false, score, index: match.index });
  }
  codeCandidates.sort((a, b) => b.score - a.score || a.index - b.index);
  const selectedCode = codeCandidates[0] || null;
  const dutyCode = selectedCode?.code || null;
  const safetyPilot = Boolean(selectedCode?.safetyPilot);

  const route = extractRouteNearDuty(text, {
    hasDutyCode: Boolean(dutyCode),
    hasFlightLabel: calendarCell || DUTY_LABELS.flight.test(text)
  });
  if (route && category === "unknown") category = "flight";
  let confidence = 0.55;
  if (dutyCode) confidence += 0.15;
  if (route) confidence += 0.15;
  if (category !== "unknown" && !route) confidence += 0.05;
  if (times.length) confidence += 0.05;
  const uncertainReasons = [];
  if (!dutyCode && !route && category === "unknown") uncertainReasons.push("duty not identifiable");
  if (category === "unknown") uncertainReasons.push("unlabeled duty marker");
  if (dutyCode && dutyCode.replace(/-[A-Z]$/i, "").length === 2) {
    uncertainReasons.push("short duty code");
  }
  return {
    category,
    dutyCode,
    safetyPilot,
    route: route?.route || null,
    routeCodes: route?.codes || [],
    times,
    confidence: Math.min(0.98, confidence),
    uncertainReasons
  };
}

function buildList(lines, tokens, context) {
  const colorMarks = tokens.__colorMarks || [];
  const anchors = [];
  for (const line of lines) {
    const ranges = dateAnchorFromLine(line, context);
    for (const range of ranges) {
      anchors.push({ line, range });
    }
  }
  anchors.sort((a, b) => a.line.box.y - b.line.box.y || a.line.box.x - b.line.box.x);
  const uniqueAnchors = [];
  const seen = new Set();
  for (const anchor of anchors) {
    const key = `${anchor.line.box.y}:${anchor.range.start.day}:${anchor.range.start.month}:${anchor.range.end.day}`;
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueAnchors.push(anchor);
  }
  if (!uniqueAnchors.length) return null;

  const duties = [];
  const restDays = [];
  for (let index = 0; index < uniqueAnchors.length; index += 1) {
    const anchor = uniqueAnchors[index];
    const previous = uniqueAnchors[index - 1];
    const next = uniqueAnchors[index + 1];
    const lineHeight = Math.max(12, anchor.line.box.height);
    const bandTop =
      previous
        ? (previous.line.box.y + previous.line.box.height + anchor.line.box.y) / 2
        : anchor.line.box.y - lineHeight * 1.5;
    const bandBottom =
      next
        ? (anchor.line.box.y + anchor.line.box.height + next.line.box.y) / 2
        : anchor.line.box.y + lineHeight * 5.5;
    const bandTokens = tokens.filter(
      (token) =>
        token.cy >= bandTop && token.cy <= bandBottom && token.confidence > 0.08
    );
    const lineTokens = bandTokens.filter((token) => token !== anchor.line);
    const bandText = bandTokens.map((token) => token.text).join(" ");
    if (/(?:\bupdated\s*at|\broster\b|\bopsflash\b|\bfavourites\b|\bnewsfeed\b)/i.test(bandText)) {
      continue;
    }
    const details = parseDutyDetails(bandText, {
      date: anchor.range.start,
      endDate: anchor.range.end,
      context
    });
    const bandMarks = colorMarks.filter((mark) => {
      const box = mark.box || {};
      const cy = (box.y || 0) + (box.height || 0) / 2;
      return cy >= bandTop && cy <= bandBottom;
    });
    const bandKinds = bandMarks.map((mark) => iconKindForMark(mark)).filter(Boolean);
    const bandKind = bandKinds[0] || null;
    if (
      REST_TEXT.test(bandText) &&
      !details.dutyCode &&
      !details.route &&
      bandKind !== "flight"
    ) {
      restDays.push({
        startDate: dateToIso(anchor.range.start),
        endDate: dateToIso(anchor.range.end) || dateToIso(anchor.range.start),
        dateParts: {
          year: anchor.range.start.year,
          month: anchor.range.start.month,
          day: anchor.range.start.day,
          endYear: anchor.range.end.year,
          endMonth: anchor.range.end.month,
          endDay: anchor.range.end.day
        },
        datePrecision: "full",
        yearInferred: Boolean(anchor.range.start.yearInferred || anchor.range.end.yearInferred),
        weekday: anchor.range.start.weekdayCheck
          ? anchor.range.start.weekday
          : weekdayFor(anchor.range.start),
        confidence: anchor.range.confidence,
        explicitRest: true,
        bbox: { ...anchor.line.box },
        evidence: {
          rawText: bandText,
          dateText: anchor.line.text,
          sourceLine: lineTokens.map((token) => token.text)
        }
      });
      continue;
    }
    if (
      details.category === "unknown" &&
      !details.dutyCode &&
      !details.route &&
      bandTokens.length <= 1 &&
      (!bandMarks.length || bandKind === "rest")
    ) {
      restDays.push({
        startDate: dateToIso(anchor.range.start),
        endDate: dateToIso(anchor.range.end) || dateToIso(anchor.range.start),
        dateParts: {
          year: anchor.range.start.year,
          month: anchor.range.start.month,
          day: anchor.range.start.day,
          endYear: anchor.range.end.year,
          endMonth: anchor.range.end.month,
          endDay: anchor.range.end.day
        },
        datePrecision: "full",
        yearInferred: Boolean(anchor.range.start.yearInferred || anchor.range.end.yearInferred),
        weekday: anchor.range.start.weekdayCheck ? anchor.range.start.weekday : weekdayFor(anchor.range.start),
        confidence: anchor.range.confidence,
        explicitRest: bandKind === "rest",
        bbox: { ...anchor.line.box },
        evidence: {
          rawText: bandText,
          dateText: anchor.line.text,
          sourceLine: lineTokens.map((token) => token.text)
        }
      });
      continue;
    }
    if (bandKind && (details.category === "unknown" || details.category === "other")) {
      applyIconKind(details, bandKind);
    }
    const union = bandTokens.reduce(
      (acc, token) => {
        if (!acc) return { ...token.box };
        return {
          x: Math.min(acc.x, token.box.x),
          y: Math.min(acc.y, token.box.y),
          width: Math.max(acc.x + acc.width, token.box.x + token.box.width) - Math.min(acc.x, token.box.x),
          height: Math.max(acc.y + acc.height, token.box.y + token.box.height) - Math.min(acc.y, token.box.y)
        };
      },
      null
    ) || { ...anchor.line.box };
    const uncertainReasons = [...details.uncertainReasons];
    if (!anchor.range.start.year) uncertainReasons.push("year is not visible");
    if (anchor.range.start.weekdayCheck === "mismatch") uncertainReasons.push("weekday does not match date");
    if (anchor.range.confidence < 0.55) uncertainReasons.push("uncertain date OCR");
    const start = anchor.range.start;
    const end = anchor.range.end;
    const startIso = dateToIso(start);
    const endIso = dateToIso(end);
    if (startIso && endIso) {
      const diff = dayDiff(start, end);
      if (diff !== null && (diff < 0 || diff > 31)) {
        uncertainReasons.push("implausible date range");
      }
    }
    duties.push({
      category: details.category,
      dutyCode: details.dutyCode,
      safetyPilot: Boolean(details.safetyPilot),
      route: details.route,
      routeCodes: details.routeCodes,
      times: details.times,
      startDate: startIso,
      endDate: endIso || startIso,
      dateParts: {
        year: start.year,
        month: start.month,
        day: start.day,
        endYear: end.year,
        endMonth: end.month,
        endDay: end.day
      },
      datePrecision: startIso ? "full" : start.year ? "full" : "month-day",
      yearInferred: Boolean(start.yearInferred || end.yearInferred),
      weekday: start.weekdayCheck ? start.weekday : weekdayFor(start),
      confidence: Math.min(0.98, (anchor.range.confidence + details.confidence) / 2),
      uncertain: Boolean(uncertainReasons.length),
      uncertainReasons,
      bbox: union,
      evidence: {
        rawText: bandText,
        dateText: anchor.line.text,
        yearInferred: Boolean(start.yearInferred || end.yearInferred),
        iconType: details.iconType || bandKind || null,
        weekdayCheck: start.weekdayCheck || null,
        sourceLine: lineTokens.map((token) => token.text),
        coloredMarks: bandMarks.map((mark) => ({ color: mark.color, box: mark.box }))
      }
    });
  }
  const isoParts = (value) => {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return match ? { year: +match[1], month: +match[2], day: +match[3] } : null;
  };
  for (let index = 0; index < duties.length; index += 1) {
    const standby = duties[index];
    if (standby.category !== "sby") continue;
    const rawStandby = String(standby.evidence?.rawText || "");
    if (!/\bstandby\s+for\s+ulr\s*\d*\b/i.test(rawStandby)) continue;
    const standbyParts = isoParts(standby.startDate);
    if (!standbyParts) continue;
    const nextIndex = duties.findIndex(
      (candidate, candidateIndex) =>
        candidateIndex > index && candidate.category === "flight" && candidate.startDate
    );
    if (nextIndex < 0) continue;
    const flight = duties[nextIndex];
    const flightParts = isoParts(flight.startDate);
    if (!flightParts) continue;
    const gap = dayDiff(standbyParts, flightParts);
    if (gap === null || gap < 0 || gap > 1) continue;
    flight.startDate = standby.startDate;
    flight.dateParts = {
      ...flight.dateParts,
      year: standby.dateParts?.year ?? standbyParts.year,
      month: standby.dateParts?.month ?? standbyParts.month,
      day: standby.dateParts?.day ?? standbyParts.day
    };
    flight.weekday = standby.weekday || flight.weekday;
    flight.yearInferred = Boolean(flight.yearInferred || standby.yearInferred);
    const flightBox = flight.bbox || { x: 0, y: 0, width: 0, height: 0 };
    const standbyBox = standby.bbox || flightBox;
    flight.bbox = {
      x: Math.min(flightBox.x, standbyBox.x),
      y: Math.min(flightBox.y, standbyBox.y),
      width:
        Math.max(flightBox.x + flightBox.width, standbyBox.x + standbyBox.width) -
        Math.min(flightBox.x, standbyBox.x),
      height:
        Math.max(flightBox.y + flightBox.height, standbyBox.y + standbyBox.height) -
        Math.min(flightBox.y, standbyBox.y)
    };
    flight.evidence = {
      ...(flight.evidence || {}),
      standby: {
        startDate: standby.startDate,
        endDate: standby.endDate,
        times: standby.times || [],
        rawText: rawStandby
      }
    };
  }
  if (!duties.length) return null;
  return {
    layoutType: "list",
    confidence: Math.min(0.95, 0.45 + duties.length * 0.08),
    context,
    duties,
    restDays,
    partial: [],
    evidence: {
      dateAnchors: uniqueAnchors.length,
      duties: duties.length,
      restDays: restDays.length,
      weekdayRows: uniqueAnchors.filter((anchor) => anchor.range.start.weekday).length
    },
    warnings: []
  };
}

function shiftMonth(year, month, delta) {
  const date = new Date(Date.UTC(year, month - 1 + delta, 1));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
}

function inferCaptionDate(caption) {
  const lower = String(caption || "").toLowerCase();
  let month = null;
  const monthMatch = lower.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i
  );
  if (monthMatch) month = monthNumber(monthMatch[1]);
  if (!month && /\b(?:christmas|xmas)\b/i.test(lower)) month = 12;
  if (!month && /\bnew year\b/i.test(lower)) month = 1;
  let day = null;
  const ordinal = lower.match(/\b(\d{1,2})(?:st|nd|rd|th)\b/i);
  if (ordinal) day = Number(ordinal[1]);
  if (!day) {
    const onDay = lower.match(/\bon\s+(?:the\s+)?(\d{1,2})\b/i);
    if (onDay) day = Number(onDay[1]);
  }
  return { month, day };
}

function inferHeaderlessMonth(
  cells,
  context,
  referenceDate,
  captionInfo = null,
  hasWeekdayGrid = true
) {
  const reference = new Date(referenceDate);
  const referenceValid = Number.isFinite(reference.getTime());
  if (!cells.length) return null;
  const referenceYear = referenceValid ? reference.getUTCFullYear() : null;
  const referenceMonth = referenceValid ? reference.getUTCMonth() + 1 : null;
  const referenceDay = referenceValid ? reference.getUTCDate() : 15;
  const captionMonth = captionInfo?.month || null;
  const captionDay = captionInfo?.day || null;
  const captionYear =
    captionMonth && referenceValid
      ? referenceYear + (captionMonth < referenceMonth ? 1 : 0)
      : null;
  const wrap = cells.some((cell, index) => index > 0 && cell.day <= cells[index - 1].day);

  const specs = new Map();
  const addSpec = (year, month, explicit = false) => {
    if (!year || !month) return;
    const key = `${year}-${month}`;
    const existing = specs.get(key);
    if (existing) existing.explicit = existing.explicit || explicit;
    else specs.set(key, { year, month, explicit });
  };
  if (context.year && context.month) {
    addSpec(context.year, context.month, true);
    const prev = shiftMonth(context.year, context.month, -1);
    addSpec(prev.year, prev.month, false);
  }
  if (captionYear && captionMonth) {
    addSpec(captionYear, captionMonth, false);
    const prev = shiftMonth(captionYear, captionMonth, -1);
    addSpec(prev.year, prev.month, false);
  }
  if (referenceValid) {
    addSpec(referenceYear, referenceMonth, false);
    if (referenceDay >= 15) {
      const next = shiftMonth(referenceYear, referenceMonth, 1);
      addSpec(next.year, next.month, false);
    }
    if (wrap && cells[0].day >= 25) {
      const prev = shiftMonth(referenceYear, referenceMonth, -1);
      addSpec(prev.year, prev.month, false);
    }
  }

  const buildCandidate = (spec) => {
    const { year, month } = spec;
    if (!isValidDate(year, month, cells[0].day)) return null;
    let current = { year, month, day: cells[0].day };
    const dates = [];
    let previousDay = cells[0].day;
    for (let index = 0; index < cells.length; index += 1) {
      const cell = cells[index];
      if (index > 0) {
        if (cell.day <= previousDay) {
          const next = shiftMonth(current.year, current.month, 1);
          current = { year: next.year, month: next.month, day: cell.day };
        } else {
          current = { ...current, day: cell.day };
        }
      }
      if (!isValidDate(current.year, current.month, current.day)) return null;
      dates.push({ ...current });
      previousDay = cell.day;
    }
    let matches = 0;
    let misses = 0;
    if (hasWeekdayGrid) {
      let bestMatches = -1;
      let bestMisses = 0;
      for (let offset = 0; offset < 7; offset += 1) {
        let rowMatches = 0;
        let rowMisses = 0;
        for (let index = 0; index < cells.length; index += 1) {
          const date = dates[index];
          const weekday = new Date(
            Date.UTC(date.year, date.month - 1, date.day)
          ).getUTCDay();
          const expectedCol = (weekday - offset + 7) % 7;
          if (expectedCol === cells[index].col) rowMatches += 1;
          else rowMisses += 1;
        }
        if (rowMatches > bestMatches) {
          bestMatches = rowMatches;
          bestMisses = rowMisses;
        }
      }
      matches = Math.max(0, bestMatches);
      misses = bestMisses;
    }
    let captionHit = false;
    if (captionMonth && captionDay) {
      const target = captionYear * 10000 + captionMonth * 100 + captionDay;
      const first = dates[0].year * 10000 + dates[0].month * 100 + dates[0].day;
      const lastDate = dates[dates.length - 1];
      const last = lastDate.year * 10000 + lastDate.month * 100 + lastDate.day;
      captionHit = target >= first && target <= last;
    }
    let publicationBias = 0;
    if (referenceValid) {
      const allEarly = cells.every((cell) => cell.day <= 15);
      const referenceKey = `${referenceYear}-${String(referenceMonth).padStart(2, "0")}-${String(referenceDay).padStart(2, "0")}`;
      const routeIndexes = cells
        .map((cell, index) => ({ cell, index }))
        .filter(({ cell }) =>
          Array.isArray(cell.routeCodes) &&
          cell.routeCodes.some((code) => code && !BASE_AIRPORTS.has(String(code).toUpperCase()))
        );
      if (referenceDay < 15) {
        if (year === referenceYear && month === referenceMonth) publicationBias += 1;
      } else if (routeIndexes.length) {
        const hasFutureRoute = routeIndexes.some(({ index }) => {
          const date = dates[index];
          if (!date) return false;
          const key = `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
          return key > referenceKey;
        });
        if (hasFutureRoute) publicationBias += 2;
      } else if (allEarly) {
        const next = shiftMonth(referenceYear, referenceMonth, 1);
        if (year === next.year && month === next.month) publicationBias += 2;
      }
    }
    return {
      ...spec,
      dates,
      inferred: !spec.explicit,
      matches,
      misses,
      patternConfirmed:
        hasWeekdayGrid &&
        matches >= Math.max(2, Math.ceil(cells.length * 0.7)) &&
        matches > misses,
      captionHit,
      score: matches + (spec.explicit ? 2 : 0) + (captionHit ? 8 : 0) + publicationBias
    };
  };

  const candidates = [...specs.values()].map(buildCandidate).filter(Boolean);
  if (!candidates.length) return null;
  const captionCandidates = candidates.filter((candidate) => candidate.captionHit);
  if (captionCandidates.length) {
    captionCandidates.sort((a, b) => b.score - a.score || a.misses - b.misses);
    if (
      captionCandidates.length > 1 &&
      captionCandidates[0].score === captionCandidates[1].score
    ) {
      return null;
    }
    return captionCandidates[0];
  }
  const contextCandidate = candidates.find((candidate) => candidate.explicit);
  // A month printed in the image is trusted for narrow crops, unless the strip
  // clearly starts on the previous month's last day and wraps.
  if (contextCandidate && (!wrap || cells[0].day < 25)) return contextCandidate;
  candidates.sort(
    (a, b) => b.matches - a.matches || b.score - a.score || a.misses - b.misses
  );
  const best = candidates[0];
  const second = candidates[1];
  if (best.patternConfirmed) return best;
  if (!second || best.score - second.score >= 2) return best;
  return null;
}

function buildCalendarStrip(tokens, context, referenceDate, width, height, captionInfo = null) {
  const dayTokens = numericDayTokens(tokens, null).filter(
    (token) =>
      /^\d{1,2}$/.test(token.originalText.trim()) &&
      (!token.box ||
        (Number(token.box.width) || 0) * (Number(token.box.height) || 0) >= 60)
  );
  if (dayTokens.length < 1 || dayTokens.length > 31) return null;
  const rowClusters = clusterCenters(dayTokens.map((token) => token.cy), 16);
  if (rowClusters.length < 1 || rowClusters.length > 6) return null;
  const rowGroups = rowClusters.map((row) =>
    dayTokens.filter((token) => Math.abs(token.cy - row.center) <= 16)
  );
  if (
    rowGroups.some(
      (group, index) => group.length < (index === rowGroups.length - 1 ? 1 : 3)
    )
  ) {
    return null;
  }
  // Prefer the weekday header positions as the column grid. Clustering only
  // the day tokens loses a column when a day (often "1") was not read, which
  // then shifts every route onto the wrong day.
  const firstDayY = Math.min(...dayTokens.map((token) => token.cy));
  const headerTokens = tokens.filter((token) => {
    const text = String(token.text || "").trim();
    return (
      /^(mon|tue|wed|thu|fri|sat|sun)(day)?$/i.test(text) &&
      token.cy < firstDayY &&
      token.cy > firstDayY - 160
    );
  });
  const columns =
    headerTokens.length >= 2
      ? clusterCenters(headerTokens.map((token) => token.cx), 24)
      : clusterCenters(dayTokens.map((token) => token.cx), Math.max(18, (width || 900) / 40));
  const hasWeekdayGrid = headerTokens.length >= 2 || columns.length === 7;
  if (columns.length < 1 || columns.length > 7) return null;

  const rowIndex = (y) => {
    let best = 0;
    let distance = Infinity;
    for (let index = 0; index < rowClusters.length; index += 1) {
      const candidate = Math.abs(y - rowClusters[index].center);
      if (candidate < distance) {
        distance = candidate;
        best = index;
      }
    }
    return best;
  };
  const colIndex = (x) => {
    let best = 0;
    let distance = Infinity;
    for (let index = 0; index < columns.length; index += 1) {
      const candidate = Math.abs(x - columns[index].center);
      if (candidate < distance) {
        distance = candidate;
        best = index;
      }
    }
    return best;
  };

  const grid = new Map();
  for (const token of dayTokens) {
    const row = rowIndex(token.cy);
    const col = colIndex(token.cx);
    const key = `${row}:${col}`;
    if (grid.has(key)) return null;
    grid.set(key, { row, col, token });
  }
  const ordered = [...grid.values()].sort((a, b) => a.row - b.row || a.col - b.col);
  if (ordered.length !== dayTokens.length) return null;
  const days = ordered.map((cell) => cell.token.day);
  const columnLefts =
    columns.length === 1
      ? [0]
      : columns.map((column, index) =>
          index === 0
            ? column.center - ((columns[1]?.center || column.center + 40) - column.center) / 2
            : (columns[index - 1].center + column.center) / 2
        );
  const columnRights =
    columns.length === 1
      ? [width || columns[0].center * 2]
      : columns.map((column, index) =>
          index === columns.length - 1
            ? column.center + ((column.center - columns[index - 1].center) / 2 || 40)
            : (column.center + columns[index + 1].center) / 2
        );
  const rowTops = rowClusters.map((row) => row.center - 16);
  const rowBottoms = rowClusters.map((row, index) =>
    index + 1 < rowClusters.length
      ? rowClusters[index + 1].center - 16
      : row.center + 280
  );
  const colorMarks = tokens.__colorMarks || [];
  const scribbleBoxes = (tokens.__scribbles || [])
    .map((scribble) => scribble.box)
    .filter(Boolean);
  const scribbleFraction = (box) => {
    const area = Math.max(1, box.width * box.height);
    let covered = 0;
    for (const scribble of scribbleBoxes) covered += rectOverlapArea(box, scribble);
    return Math.min(1, covered / area);
  };
  const preCells = ordered.map((cell) => {
    const { row, col, token } = cell;
    const x = columnLefts[col];
    const right = columnRights[col];
    const top = rowTops[row];
    const bottom = rowBottoms[row];
    const others = tokens.filter(
      (candidate) =>
        !(
          Math.abs(candidate.cx - token.cx) <= 0.5 &&
          Math.abs(candidate.cy - token.cy) <= 0.5
        ) &&
        candidate.cx >= x &&
        candidate.cx < right &&
        candidate.cy >= top &&
        candidate.cy <= bottom
    );
    const text = others.map((candidate) => candidate.text).join(" ").trim();
    const route = text ? extractRouteNearDuty(text, { hasFlightLabel: true }) : null;
    const routeCodes = (route?.codes || []).filter(
      (code) => !OFF_ROUTE_CODES.has(String(code).toUpperCase())
    );
    const marks = colorMarks.filter((mark) => {
      const box = mark.box || {};
      const cx = (box.x || 0) + (box.width || 0) / 2;
      const cy = (box.y || 0) + (box.height || 0) / 2;
      return cx >= x && cx < right && cy >= top && cy <= bottom;
    });
    const bbox = {
      x,
      y: top,
      width: Math.max(1, right - x),
      height: Math.max(1, bottom - top)
    };
    return {
      ...cell,
      text,
      routeCodes,
      marks,
      scribbleFraction: scribbleFraction(bbox),
      empty: !routeCodes.length && !marks.length && !others.length,
      bbox
    };
  });
  const inferred = inferHeaderlessMonth(
    preCells.map((cell) => ({ ...cell, day: cell.token.day })),
    context,
    referenceDate,
    captionInfo,
    hasWeekdayGrid
  );
  if (!inferred) return null;
  const cells = preCells.map((cell, index) => {
    const date = inferred.dates[index];
    return {
      row: cell.row,
      col: cell.col,
      day: cell.token.day,
      date,
      dateIso: dateToIso(date),
      text: cell.text,
      routeCodes: cell.routeCodes,
      marks: cell.marks,
      scribbleFraction: cell.scribbleFraction,
      empty: cell.empty,
      bbox: cell.bbox
    };
  });

  const stripRestDays = [];
  const stripContextDuties = [];
  for (const cell of cells) {
    if (!cell.dateIso) continue;
    const restMark = cell.marks.some((mark) => iconKindForMark(mark) === "rest");
    const restText = REST_TEXT.test(cell.text);
    const offWithoutRest = DUTY_LABELS.off.test(cell.text) && !restText;
    if (!cell.routeCodes.length && (restText || (restMark && !offWithoutRest))) {
      stripRestDays.push({
        startDate: cell.dateIso,
        endDate: cell.dateIso,
        dateParts: { year: cell.date.year, month: cell.date.month, day: cell.date.day },
        datePrecision: "full",
        yearInferred: Boolean(inferred.inferred),
        weekday: weekdayFor(cell.date),
        confidence: 0.9,
        explicitRest: true,
        bbox: cell.bbox,
        evidence: { rawText: cell.text }
      });
    }
    if (!cell.routeCodes.length && DUTY_LABELS.sby.test(cell.text)) {
      stripContextDuties.push({
        category: "sby",
        dutyCode: null,
        safetyPilot: false,
        route: null,
        routeCodes: [],
        times: [],
        startDate: cell.dateIso,
        endDate: cell.dateIso,
        dateParts: { year: cell.date.year, month: cell.date.month, day: cell.date.day },
        datePrecision: "full",
        yearInferred: Boolean(inferred.inferred),
        weekday: weekdayFor(cell.date),
        confidence: 0.9,
        uncertain: false,
        uncertainReasons: [],
        bbox: cell.bbox,
        evidence: { rawText: cell.text, calendarStrip: true, iconType: "sby" }
      });
    }
  }

  const routeCells = cells.filter((cell) => cell.routeCodes.length > 0);
  if (!routeCells.length) return null;
  const parts = routeCells.map((cell) => ({
    category: "flight",
    dutyCode: null,
    safetyPilot: false,
    route: cell.routeCodes.join("–"),
    routeCodes: cell.routeCodes,
    times: [],
    startDate: cell.dateIso,
    endDate: cell.dateIso,
    dateParts: {
      year: cell.date.year,
      month: cell.date.month,
      day: cell.date.day,
      endYear: cell.date.year,
      endMonth: cell.date.month,
      endDay: cell.date.day
    },
    datePrecision: "full",
    yearInferred: inferred.inferred,
    weekday: weekdayFor(cell.date),
    confidence: 0.86,
    uncertain: false,
    uncertainReasons: [],
    bbox: cell.bbox,
    evidence: {
      rawText: `${cell.day} ${cell.text}`.trim(),
      calendarStrip: true,
      routeCodes: cell.routeCodes
    }
  }));
  const stripExistingRestDates = new Set(
    stripRestDays.map((day) => day.startDate).filter(Boolean)
  );
  const stripGapRests = syntheticRestDaysForGaps(
    [...parts, ...stripContextDuties],
    stripExistingRestDates
  );
  if (stripGapRests.length) stripRestDays.push(...stripGapRests);
  const restBreakDates = stripRestDays.map((day) => day.startDate).filter(Boolean);
  let trips = groupCalendarTrips(parts, restBreakDates);
  const routeFirstDate = parts.reduce(
    (min, part) => (part.startDate < min ? part.startDate : min),
    parts[0]?.startDate
  );
  const routeLastDate = parts.reduce(
    (max, part) => (part.startDate > max ? part.startDate : max),
    parts[0]?.startDate
  );
  const restBreaksRoute = restBreakDates.some(
    (date) => date > routeFirstDate && date < routeLastDate
  );
  if (
    rowClusters.length === 1 &&
    parts.length > 1 &&
    trips.length === parts.length &&
    !restBreaksRoute
  ) {
    trips = [buildCalendarTrip(parts, null)];
  }
  const scribbleSegments = [];
  {
    const sortedCells = [...cells]
      .filter((cell) => cell.dateIso)
      .sort((a, b) => String(a.dateIso).localeCompare(String(b.dateIso)));
    let current = null;
    for (const cell of sortedCells) {
      const kinds = (cell.marks || []).map((mark) => iconKindForMark(mark));
      const off =
        /\bXX(?:R|T|H)?\b/i.test(String(cell.text || "")) ||
        kinds.some((kind) => kind === "off" || kind === "leave");
      const tripCell =
        !off &&
        (cell.routeCodes.length > 0 ||
          kinds.some((kind) => kind && kind !== "off" && kind !== "leave"));
      if (!tripCell) {
        if (current) scribbleSegments.push(current);
        current = null;
        continue;
      }
      if (current) {
        const previous = current.cells[current.cells.length - 1];
        const gap = Math.abs(
          (Date.parse(cell.dateIso) - Date.parse(previous.dateIso)) / 86_400_000
        );
        if (gap > 1) {
          scribbleSegments.push(current);
          current = null;
        }
      }
      if (!current) {
        current = { startDate: cell.dateIso, endDate: cell.dateIso, cells: [], scribbled: false };
      }
      current.cells.push(cell);
      current.endDate = cell.dateIso;
      if (cell.scribbleFraction > 0.12) current.scribbled = true;
    }
    if (current) scribbleSegments.push(current);
  }
  if (scribbleSegments.some((segment) => segment.scribbled)) {
    const kept = [];
    for (const trip of trips) {
      const overlapping = scribbleSegments.filter(
        (segment) =>
          segment.startDate <= trip.endDate && segment.endDate >= trip.startDate
      );
      const scribbled = overlapping.some((segment) => segment.scribbled);
      if (!scribbled) {
        kept.push(trip);
        continue;
      }
      const hasNonBase = (trip.routeCodes || []).some((code) => !BASE_AIRPORTS.has(code));
      const readableLabels = overlapping
        .filter((segment) => segment.scribbled)
        .every((segment) =>
          segment.cells.every(
            (cell) => !cell.routeCodes.length || cell.scribbleFraction < 0.1
          )
        );
      if (hasNonBase && readableLabels) {
        kept.push(trip);
        continue;
      }
      if (hasNonBase) {
        kept.push({
          ...trip,
          uncertain: true,
          uncertainReasons: [
            ...new Set([...(trip.uncertainReasons || []), "scribbled_content"])
          ],
          confidence: Math.min(Number(trip.confidence) || 0.5, 0.55)
        });
      }
    }
    trips = kept;
  }
  for (const trip of trips) {
    trip.confidence = Math.min(0.9, (trip.confidence || 0.5) + 0.02);
    trip.evidence = {
      ...(trip.evidence || {}),
      stripGroup: {
        calendarStrip: true,
        droppedBase: trip.evidence?.tripGroup?.droppedBase || null,
        cells: routeCells.map((cell) => ({
          day: cell.day,
          date: cell.dateIso,
          routes: cell.routeCodes,
          bbox: cell.bbox
        }))
      }
    };
  }

  return {
    layoutType: "calendar",
    confidence: 0.86,
    context: {
      ...context,
      year: inferred.year,
      month: inferred.month,
      calendarSpan: true,
      inferredFromReference: Boolean(inferred.inferred),
      patternConfirmed: Boolean(inferred.patternConfirmed),
      evidence: inferred.inferred ? "calendar_strip_message_date" : "calendar_strip"
    },
    duties: [...trips, ...stripContextDuties].sort((a, b) =>
      String(a.startDate || "").localeCompare(String(b.startDate || ""))
    ),
    cells: cells
      .filter((cell) => cell.dateIso)
      .map((cell) => ({
        date: cell.dateIso,
        x: cell.bbox.x,
        right: cell.bbox.x + cell.bbox.width,
        y: cell.bbox.y,
        bottom: cell.bbox.y + cell.bbox.height,
        row: cell.row,
        col: cell.col,
        empty: Boolean(cell.empty),
        text: cell.text || ""
      })),
    restDays: stripRestDays,
    partial: [],
    evidence: {
      calendarStrip: true,
      dayTokens: days,
      columns: columns.length,
      rows: rowClusters.length,
      inferred: Boolean(inferred.inferred)
    },
    warnings: []
  };
}

function previousDayIso(iso) {
  const match = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const previous = addDays(
    { year: +match[1], month: +match[2], day: +match[3] },
    -1
  );
  return previous ? dateToIso(previous) : null;
}

function nextDayIso(iso) {
  const match = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const next = addDays(
    { year: +match[1], month: +match[2], day: +match[3] },
    1
  );
  return next ? dateToIso(next) : null;
}

export function extendDutiesWithRestDays(parsed) {
  const restDays = parsed.restDays || [];
  if (!restDays.length) return parsed;
  for (const duty of parsed.duties || []) {
    if (!duty.startDate || ["off", "training", "sim", "sby"].includes(duty.category)) continue;
    // ULR lead-ins are attached after the standby link exists, so leave them
    // to attachUlorRestDays to keep the SBY and rest in the right order.
    if (
      duty.category === "flight" &&
      Array.isArray(duty.routeCodes) &&
      isUlorRoute(duty.routeCodes)
    ) {
      continue;
    }
    const rest = restDays.find((item) => {
      if (!item.startDate) return false;
      // Only a marked rest day may extend a trip. A blank row is a day off.
      if (item.explicitRest !== true) return false;
      const restEnd = item.endDate || item.startDate;
      if (previousDayIso(duty.startDate) !== restEnd) return false;
      if (item.bbox && duty.bbox && item.bbox.y > duty.bbox.y) return false;
      return true;
    });
    if (!rest) continue;
    const originalFlightStart = duty.startDate;
    duty.startDate = rest.startDate;
    duty.dateParts = {
      ...(duty.dateParts || {}),
      year: rest.dateParts?.year ?? null,
      month: rest.dateParts?.month ?? null,
      day: rest.dateParts?.day ?? null,
      startYear: rest.dateParts?.year ?? null
    };
    duty.yearInferred = Boolean(duty.yearInferred || rest.yearInferred);
    duty.weekday = rest.weekday || duty.weekday;
    duty.evidence = {
      ...(duty.evidence || {}),
      flightStartDate: duty.evidence?.flightStartDate || originalFlightStart,
      restDayBefore: {
        startDate: rest.startDate,
        endDate: rest.endDate,
        rawText: rest.evidence?.rawText || null,
        bbox: rest.bbox || null
      }
    };
    duty.confidence = Math.min(0.98, (duty.confidence || 0.5) + 0.02);
  }
  return parsed;
}

// A single unclassified day between two non-base flight cells is a rest
// boundary (e.g. BOM on 22, rest on 23, ISB on 24) even when the rest icon was
// missed by OCR. Synthesize a rest day so grouping and pairing split it.
// In the dark calendar strip a truly blank outlined cell before a trip is a
// rest day (off days carry an XX label/icon and trip continuation cells are
// covered by the trip bar). Add these after bar ends are known so continuation
// cells are not mistaken for rest days.
export function applyBlankStripRestDays(parsed) {
  if (!parsed || parsed.layoutType !== "calendar") {
    return parsed;
  }
  const cells = Array.isArray(parsed.cells) ? parsed.cells : [];
  const cellByDate = new Map(cells.filter((cell) => cell?.date).map((cell) => [cell.date, cell]));
  const flights = (parsed.duties || []).filter(
    (duty) => duty.category === "flight" && duty.startDate && duty.endDate
  );
  if (!flights.length) return parsed;
  const covered = new Set();
  for (const flight of flights) {
    let cursor = flight.startDate;
    for (let index = 0; index < 60 && cursor && cursor <= flight.endDate; index += 1) {
      covered.add(cursor);
      cursor = nextDayIso(cursor);
    }
  }
  const existing = new Set(
    (parsed.restDays || []).map((rest) => rest?.startDate).filter(Boolean)
  );
  for (const flight of flights) {
    const date = previousDayIso(flight.startDate);
    if (!date || covered.has(date) || existing.has(date)) continue;
    const cell = cellByDate.get(date);
    if (!cell || cell.empty !== true) continue;
    const parts = String(date).split("-").map(Number);
    existing.add(date);
    parsed.restDays = parsed.restDays || [];
    parsed.restDays.push({
      startDate: date,
      endDate: date,
      dateParts: { year: parts[0], month: parts[1], day: parts[2] },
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
    });
  }
  return parsed;
}

function syntheticRestDaysForGaps(allDuties, existingRestDates = new Set()) {
  const flights = (allDuties || []).filter(
    (duty) =>
      duty.category === "flight" &&
      duty.startDate &&
      Array.isArray(duty.routeCodes) &&
      duty.routeCodes.length
  );
  if (flights.length < 2) return [];
  flights.sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)));
  const out = [];
  for (let index = 1; index < flights.length; index += 1) {
    const prev = flights[index - 1];
    const cur = flights[index];
    const diff = Math.abs(Date.parse(cur.startDate) - Date.parse(prev.startDate)) / 86_400_000;
    if (diff !== 2) continue;
    const mid = nextDayIso(prev.startDate);
    if (!mid || existingRestDates.has(mid)) continue;
    const prevLast = prev.routeCodes[prev.routeCodes.length - 1];
    const curLast = cur.routeCodes[cur.routeCodes.length - 1];
    if (BASE_AIRPORTS.has(prevLast) || BASE_AIRPORTS.has(curLast)) continue;
    if (
      (allDuties || []).some(
        (duty) => duty !== prev && duty !== cur && duty.startDate === mid
      )
    ) {
      continue;
    }
    out.push({
      startDate: mid,
      endDate: mid,
      datePrecision: "full",
      yearInferred: Boolean(prev.yearInferred || cur.yearInferred),
      confidence: 0.5,
      explicitRest: true,
      synthetic: true,
      evidence: { rawText: "REST" }
    });
    existingRestDates.add(mid);
  }
  return out;
}

// Assign rest days to flight strips with a greedy "pair from the left" rule,
// scoped to off/leave/context-bounded segments:
//   R F R F -> [R F][R F]     F R F R -> [F R][F R]
//   R F R   -> [R F R]        F R F   -> [F R][F]
// A merged flight that still contains an internal rest day is first split there.
export function pairFlightsWithRestDays(parsed) {
  const duties = Array.isArray(parsed?.duties) ? parsed.duties : [];
  const rests = Array.isArray(parsed?.restDays)
    ? parsed.restDays.filter((rest) => {
        if (!rest?.startDate) return false;
        if (!rest.synthetic) return true;
        // Drop a synthesized gap-rest that the previous strip's bar actually
        // covers (e.g. the second day of a back-to-back trip, not a rest).
        return !duties.some(
          (duty) =>
            duty.category === "flight" &&
            duty.startDate &&
            duty.endDate &&
            duty.startDate <= rest.startDate &&
            (rest.endDate || rest.startDate) <= duty.endDate
        );
      })
    : [];
  if (!rests.length) return parsed;
  const isFlight = (duty) =>
    duty.category === "flight" && duty.startDate && duty.endDate;
  const boundaryCategories = new Set(["off", "training", "sim", "sby", "office"]);

  // Split any flight duty that still spans an internal rest day.
  const splitDuties = [];
  for (const duty of duties) {
    if (!isFlight(duty)) {
      splitDuties.push(duty);
      continue;
    }
    const internal = rests
      .filter((rest) => rest.startDate > duty.startDate && rest.startDate < duty.endDate)
      .sort((a, b) => a.startDate.localeCompare(b.startDate));
    if (!internal.length) {
      splitDuties.push(duty);
      continue;
    }
    let segStart = duty.startDate;
    const pieces = [];
    for (const rest of internal) {
      const segEnd = previousDayIso(rest.startDate);
      if (segEnd && segEnd >= segStart) pieces.push({ start: segStart, end: segEnd });
      segStart = nextDayIso(rest.endDate || rest.startDate) || rest.startDate;
    }
    if (segStart && segStart <= duty.endDate) pieces.push({ start: segStart, end: duty.endDate });
    for (const piece of pieces) {
      splitDuties.push({
        ...duty,
        startDate: piece.start,
        endDate: piece.end,
        dateParts: duty.dateParts ? { ...duty.dateParts } : duty.dateParts
      });
    }
  }

  const offDates = new Set();
  for (const duty of splitDuties) {
    if (boundaryCategories.has(duty.category) && duty.startDate) offDates.add(duty.startDate);
  }
  const tokens = [];
  for (const duty of splitDuties) {
    if (isFlight(duty)) {
      tokens.push({ type: "flight", duty, start: duty.startDate, end: duty.endDate });
    }
  }
  for (const rest of rests) {
    tokens.push({ type: "rest", rest, start: rest.startDate, end: rest.endDate || rest.startDate });
  }
  for (const date of offDates) tokens.push({ type: "off", start: date, end: date });
  tokens.sort(
    (a, b) =>
      a.start.localeCompare(b.start) ||
      (a.type === "off" ? -1 : b.type === "off" ? 1 : 0)
  );

  const segments = [];
  let current = [];
  for (const token of tokens) {
    if (token.type === "off") {
      if (current.length) segments.push(current);
      current = [];
      continue;
    }
    current.push(token);
  }
  if (current.length) segments.push(current);

  const consumed = new Set();
  const groups = [];
  for (const segment of segments) {
    let i = 0;
    while (i < segment.length) {
      const token = segment[i];
      const next = segment[i + 1];
      if (token.type === "flight") {
        if (next && next.type === "rest" && previousDayIso(next.start) === token.end) {
          const after = segment[i + 2];
          const nextDepartsEarly =
            after &&
            after.type === "flight" &&
            after.duty.departsBetweenMidnightAnd8 === true;
          const blankCellLead =
            next.rest?.source === "blank_cell" &&
            after &&
            after.type === "flight" &&
            previousDayIso(after.start) === next.start;
          if (nextDepartsEarly || blankCellLead) {
            // The strip after the rest departs between midnight and 08:00, or
            // the rest is a blank cell immediately before the next trip, so it
            // belongs to that trip as a lead-in rather than this flight.
            groups.push({ flight: token, leads: [], trails: [] });
            i += 1;
          } else {
            groups.push({ flight: token, leads: [], trails: [next] });
            consumed.add(next.rest);
            i += 2;
          }
        } else {
          groups.push({ flight: token, leads: [], trails: [] });
          i += 1;
        }
      } else if (token.type === "rest") {
        if (next && next.type === "flight" && previousDayIso(next.start) === token.end) {
          groups.push({ flight: next, leads: [token], trails: [] });
          consumed.add(token.rest);
          i += 2;
        } else {
          const last = groups[groups.length - 1];
          if (last && !last.trails.length && previousDayIso(token.start) === last.flight.end) {
            last.trails.push(token);
            consumed.add(token.rest);
          }
          i += 1;
        }
      } else {
        i += 1;
      }
    }
  }

  for (const group of groups) {
    const duty = group.flight.duty;
    const lead = group.leads[0];
    const trail = group.trails[group.trails.length - 1];
    const evidence = { ...(duty.evidence || {}) };
    if (lead) {
      const originalFlightStart = duty.startDate;
      duty.startDate = lead.start;
      evidence.flightStartDate = evidence.flightStartDate || originalFlightStart;
      evidence.restDayBefore = { startDate: lead.start, endDate: lead.end };
      duty.yearInferred = Boolean(duty.yearInferred || lead.rest?.yearInferred);
    }
    if (trail) {
      duty.endDate = trail.end;
      evidence.restDayAfter = { startDate: trail.start, endDate: trail.end };
    }
    duty.evidence = evidence;
  }

  parsed.duties = splitDuties;
  parsed.restDays = rests.filter((rest) => !consumed.has(rest));
  return parsed;
}

export function shiftContextDutiesAfterFlights(parsed) {
  const contextCategories = new Set(["off", "training", "sim", "sby", "office"]);
  const flights = (parsed.duties || []).filter(
    (duty) => duty.category === "flight" && duty.startDate && duty.endDate
  );
  if (!flights.length) return parsed;
  const kept = [];
  for (const duty of parsed.duties || []) {
    if (
      !contextCategories.has(duty.category) ||
      !duty.startDate ||
      !duty.endDate
    ) {
      kept.push(duty);
      continue;
    }
    let startDate = duty.startDate;
    for (const flight of flights) {
      if (duty.startDate <= flight.endDate && duty.endDate >= flight.startDate) {
        const next = nextDayIso(flight.endDate);
        if (next && next > startDate) startDate = next;
      }
    }
    if (startDate > duty.endDate) continue;
    if (startDate !== duty.startDate) {
      duty.startDate = startDate;
      const [year, month, day] = startDate.split("-").map(Number);
      duty.dateParts = {
        ...(duty.dateParts || {}),
        year,
        month,
        day,
        startYear: year
      };
      duty.weekday = weekdayFor({ year, month, day });
      duty.evidence = {
        ...(duty.evidence || {}),
        contextShift: {
          source: "flight_end",
          startDate
        }
      };
    }
    kept.push(duty);
  }
  parsed.duties = kept;
  return parsed;
}

function isoDaySpan(startIso, endIso) {
  const start = String(startIso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const end = String(endIso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!start || !end) return null;
  const diff = dayDiff(
    { year: +start[1], month: +start[2], day: +start[3] },
    { year: +end[1], month: +end[2], day: +end[3] }
  );
  return diff === null ? null : diff + 1;
}

function iconInsideBox(icon, bbox) {
  if (!icon?.box || !bbox) return false;
  const cx = icon.box.x + icon.box.width / 2;
  const cy = icon.box.y + icon.box.height / 2;
  return (
    cx >= bbox.x &&
    cx <= bbox.x + bbox.width &&
    cy >= bbox.y &&
    cy <= bbox.y + bbox.height
  );
}

export function attachUlorStandbys(parsed) {
  const duties = parsed?.duties || [];
  const isoParts = (value) => {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return match ? { year: +match[1], month: +match[2], day: +match[3] } : null;
  };
  for (let index = 0; index < duties.length; index += 1) {
    const standby = duties[index];
    if (standby.category !== "sby") continue;
    const standbyStart = isoParts(standby.startDate);
    if (!standbyStart) continue;
    const standbyEnd = isoParts(standby.endDate || standby.startDate) || standbyStart;
    const nextIndex = duties.findIndex(
      (candidate, candidateIndex) =>
        candidateIndex > index &&
        candidate.category === "flight" &&
        candidate.startDate &&
        Array.isArray(candidate.routeCodes) &&
        isUlorRoute(candidate.routeCodes)
    );
    if (nextIndex < 0) continue;
    const flight = duties[nextIndex];
    const flightStart = isoParts(flight.startDate);
    if (!flightStart) continue;
    const gap = dayDiff(standbyEnd, flightStart);
    if (gap === null || gap < 0 || gap > 1) continue;

    const originalFlightStart = flight.startDate;
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(String(flight.startDate)) ||
      standby.startDate < flight.startDate
    ) {
      flight.startDate = standby.startDate;
      flight.dateParts = {
        ...flight.dateParts,
        year: standby.dateParts?.year ?? standbyStart.year,
        month: standby.dateParts?.month ?? standbyStart.month,
        day: standby.dateParts?.day ?? standbyStart.day
      };
      flight.weekday = standby.weekday || flight.weekday;
    }
    flight.yearInferred = Boolean(flight.yearInferred || standby.yearInferred);
    const flightBox = flight.bbox || { x: 0, y: 0, width: 0, height: 0 };
    const standbyBox = standby.bbox || flightBox;
    flight.bbox = {
      x: Math.min(flightBox.x, standbyBox.x),
      y: Math.min(flightBox.y, standbyBox.y),
      width:
        Math.max(flightBox.x + flightBox.width, standbyBox.x + standbyBox.width) -
        Math.min(flightBox.x, standbyBox.x),
      height:
        Math.max(flightBox.y + flightBox.height, standbyBox.y + standbyBox.height) -
        Math.min(flightBox.y, standbyBox.y)
    };
    const tripGroup = flight.evidence?.tripGroup;
    if (tripGroup) {
      const parts = Array.isArray(tripGroup.sourceParts) ? tripGroup.sourceParts : [];
      if (!parts.some((part) => part.date === standby.startDate)) {
        parts.push({ date: standby.startDate, routes: [] });
        parts.sort((a, b) => String(a.date).localeCompare(String(b.date)));
      }
      tripGroup.sourceParts = parts;
      tripGroup.partCount = parts.length;
    }
    flight.evidence = {
      ...(flight.evidence || {}),
      flightStartDate: flight.evidence?.flightStartDate || originalFlightStart,
      standby: {
        startDate: standby.startDate,
        endDate: standby.endDate,
        times: standby.times || [],
        rawText: standby.evidence?.rawText || ""
      }
    };
    if (tripGroup) flight.evidence.tripGroup = tripGroup;
  }
  return parsed;
}

export function attachUlorRestDays(parsed) {
  const duties = parsed?.duties || [];
  const isoParts = (value) => {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return match ? { year: +match[1], month: +match[2], day: +match[3] } : null;
  };
  for (const flight of duties) {
    if (flight.category !== "flight") continue;
    if (!flight.startDate) continue;
    if (!Array.isArray(flight.routeCodes) || !isUlorRoute(flight.routeCodes)) continue;
    if (flight.evidence?.restDayBefore) continue;
    const standby = flight.evidence?.standby || null;
    // A marked rest day immediately before the trip, or immediately before an
    // attached standby, belongs to the trip. A plain day off never does.
    const followDate = standby?.startDate || flight.startDate;
    const previous = previousDayIso(followDate);
    if (!previous) continue;
    let restDay = (parsed.restDays || []).find(
      (item) =>
        item.explicitRest === true &&
        item.startDate &&
        (item.endDate || item.startDate) === previous
    );
    if (!restDay) {
      const restDuty = duties.find(
        (duty) =>
          duty !== flight &&
          (duty.iconType === "rest" || duty.evidence?.iconType === "rest") &&
          duty.startDate &&
          (duty.endDate || duty.startDate) === previous &&
          (!duty.bbox || !flight.bbox || duty.bbox.y <= flight.bbox.y)
      );
      if (restDuty) {
        restDay = {
          startDate: restDuty.startDate,
          endDate: restDuty.endDate || restDuty.startDate,
          evidence: restDuty.evidence
        };
      }
    }
    if (!restDay) continue;
    const rest = {
      startDate: restDay.startDate,
      endDate: restDay.endDate || restDay.startDate,
      rawText: restDay.evidence?.rawText || null
    };
    const restStart = isoParts(rest.startDate);
    if (!restStart) continue;

    const originalFlightStart = flight.startDate;
    flight.startDate = rest.startDate;
    flight.dateParts = {
      ...(flight.dateParts || {}),
      year: restStart.year,
      month: restStart.month,
      day: restStart.day,
      startYear: restStart.year
    };
    flight.weekday = weekdayFor(restStart) || flight.weekday;
    flight.yearInferred = Boolean(flight.yearInferred || rest.yearInferred);
    flight.evidence = {
      ...(flight.evidence || {}),
      flightStartDate: flight.evidence?.flightStartDate || originalFlightStart,
      restDayBefore: {
        startDate: rest.startDate,
        endDate: rest.endDate,
        rawText: rest.rawText || null
      }
    };
    const tripGroup = flight.evidence?.tripGroup;
    if (tripGroup) {
      const parts = Array.isArray(tripGroup.sourceParts) ? tripGroup.sourceParts : [];
      if (!parts.some((part) => part.date === rest.startDate)) {
        parts.push({ date: rest.startDate, routes: [] });
        parts.sort((a, b) => String(a.date).localeCompare(String(b.date)));
      }
      tripGroup.sourceParts = parts;
      tripGroup.partCount = parts.length;
      flight.evidence.tripGroup = tripGroup;
    }
  }
  return parsed;
}

export function applyFlightIconTypes(parsed, icons = []) {
  for (const duty of parsed.duties || []) {
    if (duty.category !== "flight") {
      duty.flightType = null;
      if (duty.evidence) duty.evidence.flightType = null;
      continue;
    }
    if (
      !Array.isArray(duty.routeCodes) ||
      !duty.routeCodes.some((code) => !BASE_AIRPORTS.has(String(code).toUpperCase()))
    ) {
      duty.flightType = null;
      if (duty.evidence) duty.evidence.flightType = null;
      continue;
    }
    const inside = (icons || []).filter((icon) => iconInsideBox(icon, duty.bbox));
    const types = inside.map((icon) => icon.type).filter(Boolean);
    const hasLayover = types.includes("layover");
    const hasTurnaround = types.includes("turnaround");
    if (!hasLayover && !hasTurnaround) {
      duty.flightType = null;
      duty.evidence = {
        ...(duty.evidence || {}),
        flightType: null,
        flightIcons: types
      };
      continue;
    }
    const parts = duty.evidence?.tripGroup?.sourceParts || [];
    const partDates = parts
      .map((part) => part.date)
      .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(String(date || "")))
      .sort();
    const routeStart = partDates[0] || duty.startDate;
    const routeEnd = partDates[partDates.length - 1] || duty.endDate;
    const span = isoDaySpan(routeStart, routeEnd);
    const flightType =
      span !== null && span <= 2 && hasTurnaround && !hasLayover ? "TA" : "LO";
    duty.flightType = flightType;
    duty.evidence = {
      ...(duty.evidence || {}),
      flightType,
      flightIcons: types
    };
  }
  return parsed;
}

function resolveMonthYear(month, referenceDate) {
  if (!month) return null;
  const reference = new Date(referenceDate);
  if (!Number.isFinite(reference.getTime())) return null;
  const refIndex = reference.getUTCFullYear() * 12 + reference.getUTCMonth();
  let best = null;
  for (const delta of [-1, 0, 1]) {
    const year = reference.getUTCFullYear() + delta;
    const distance = Math.abs(year * 12 + (month - 1) - refIndex);
    if (!best || distance < best.distance) best = { year, distance };
  }
  return best?.year ?? null;
}

export function parseLayout(
  ocrResult,
  { referenceDate = null, extendRestDays = false, forcedMonth = null, caption = "" } = {}
) {
  const width = Number(ocrResult.width || 0);
  const height = Number(ocrResult.height || 0);
  const rawTokens = (ocrResult.tokens || []).map(normalizeToken).filter((token) => token.text);
  rawTokens.__colorMarks = ocrResult.color_marks || [];
  rawTokens.__scribbles = ocrResult.scribbles || [];
  const lines = groupLines(rawTokens);
  const context = extractContext(rawTokens);
  const captionInfo = inferCaptionDate(caption);
  context.detectedMonth = context.month;
  context.detectedYear = context.year;
  context.detectedEvidence = context.evidence;
  if (context.monthOnly && !context.year && referenceDate) {
    context.year = resolveMonthYear(context.month, referenceDate);
  }
  if (forcedMonth && /^\d{4}-\d{2}$/.test(String(forcedMonth))) {
    const [year, month] = String(forcedMonth).split("-").map(Number);
    context.year = year;
    context.month = month;
    context.calendarSpan = true;
    context.forcedFromUpload = true;
    context.evidence = "upload_month_confirmation";
  }
  const calendar = buildCalendar(lines, rawTokens, context, referenceDate, { extendRestDays });
  if (calendar) {
    const hasDate = calendar.duties.some((duty) => duty.startDate);
    const confidence = calendar.confidence;
    const layout = {
      ...calendar,
      width,
      height,
      tokens: rawTokens.map((token) => ({
        text: token.text,
        confidence: token.confidence,
        box: token.box
      })),
      lines: lines.map((line) => ({
        text: line.text,
        confidence: line.confidence,
        box: line.box
      }))
    };
    if (!hasDate && calendar.duties.length > 0) {
      layout.warnings.push("Date evidence is partial; confirmation is required.");
      layout.confidence = Math.min(layout.confidence, 0.45);
    }
    applyRouteSectorWarnings(layout);
    return maybeUncertainFromCalendar(layout, calendar);
  }
  const strip = buildCalendarStrip(rawTokens, context, referenceDate, width, height, captionInfo);
  if (strip) {
    const layout = {
      ...strip,
      width,
      height,
      tokens: rawTokens.map((token) => ({
        text: token.text,
        confidence: token.confidence,
        box: token.box
      })),
      lines: lines.map((line) => ({
        text: line.text,
        confidence: line.confidence,
        box: line.box
      }))
    };
    return applyRouteSectorWarnings(layout);
  }
  const list = buildList(lines, rawTokens, context);
  if (list) {
    const layout = {
      ...list,
      width,
      height,
      tokens: rawTokens.map((token) => ({
        text: token.text,
        confidence: token.confidence,
        box: token.box
      })),
      lines: lines.map((line) => ({
        text: line.text,
        confidence: line.confidence,
        box: line.box
      }))
    };
    return applyRouteSectorWarnings(layout);
  }
  const dateLike = lines.some((line) => parseDateText(line.text, context).length > 0);
  const rosterWords = lines.some((line) =>
    /\b(roster|schedule|flight duty|report|sign on|sign off|briefing|debriefing)\b/i.test(line.text)
  );
  if (dateLike || rosterWords) {
    return {
      layoutType: "uncertain",
      confidence: 0.35,
      context,
      duties: [],
      partial: [],
      evidence: { dateLike, rosterWords },
      warnings: ["Layout could not be identified with confidence."],
      width,
      height,
      tokens: rawTokens.map((token) => ({ text: token.text, confidence: token.confidence, box: token.box })),
      lines: lines.map((line) => ({ text: line.text, confidence: line.confidence, box: line.box }))
    };
  }
  return {
    layoutType: "non_roster",
    confidence: 0.8,
    context,
    duties: [],
    partial: [],
    evidence: { dateLike: false, rosterWords: false },
    warnings: ["No roster, date, or duty layout evidence found."],
    width,
    height,
    tokens: rawTokens.map((token) => ({ text: token.text, confidence: token.confidence, box: token.box })),
    lines: lines.map((line) => ({ text: line.text, confidence: line.confidence, box: line.box }))
  };
}

function maybeUncertainFromCalendar(layout, calendar) {
  if (!calendar.duties.length) {
    return {
      ...layout,
      layoutType: "uncertain",
      warnings: [...layout.warnings, "Calendar grid detected but no duty cells were readable."]
    };
  }
  if (!calendar.duties.some((duty) => duty.startDate) && calendar.partial.length) {
    return {
      ...layout,
      warnings: [...layout.warnings, "Calendar dates are partial; no dated offer may be confirmed."]
    };
  }
  return layout;
}

export function parseDutyFromText(text, { date = null, context = {} } = {}) {
  const duty = parseDutyDetails(text, { date, context });
  if (duty && duty.route) {
    if (duty.category === "unknown") duty.category = "flight";
    warnMultiSectorDuty(duty);
  }
  return duty;
}

export function detectUntrustedRosterOverlay(tokens) {
  return (tokens || []).filter((token) => /\b\d{6}\b/.test(token.text));
}

export function dateRangeCoversDate(duty, iso) {
  if (!duty?.startDate || !iso) return null;
  const end = duty.endDate || duty.startDate;
  return compareDate(
    { year: +iso.slice(0, 4), month: +iso.slice(5, 7), day: +iso.slice(8, 10) },
    { year: +end.slice(0, 4), month: +end.slice(5, 7), day: +end.slice(8, 10) }
  ) <= 0 &&
    compareDate(
      { year: +iso.slice(0, 4), month: +iso.slice(5, 7), day: +iso.slice(8, 10) },
      { year: +duty.startDate.slice(0, 4), month: +duty.startDate.slice(5, 7), day: +duty.startDate.slice(8, 10) }
    ) >= 0;
}
