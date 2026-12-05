import fs from "node:fs";
import sharp from "sharp";
import { addDays, dateToIso } from "./dates.js";

function nextDateIso(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const next = addDays({ year: +match[1], month: +match[2], day: +match[3] }, 1);
  return next ? dateToIso(next) : null;
}

function sampleColor(pixels, cell, scaleX, scaleY) {
  const { data, width, height, channels } = pixels;
  const startX = Math.max(
    0,
    Math.min(width - 5, Math.floor((cell.x + (cell.right - cell.x) * 0.72) * scaleX))
  );
  const startY = Math.max(
    0,
    Math.min(height - 5, Math.floor((cell.y + (cell.bottom - cell.y) * 0.18) * scaleY))
  );
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let y = startY; y < startY + 5; y += 1) {
    for (let x = startX; x < startX + 5; x += 1) {
      const offset = (y * width + x) * channels;
      r += data[offset];
      g += data[offset + 1];
      b += data[offset + 2];
      count += 1;
    }
  }
  if (!count) return null;
  r /= count;
  g /= count;
  b /= count;
  return { r, g, b, max: Math.max(r, g, b), min: Math.min(r, g, b) };
}

function colorDistance(left, right) {
  return Math.hypot(left.r - right.r, left.g - right.g, left.b - right.b);
}

function isBarColor(color) {
  return Boolean(color) && color.max > 60 && color.max - color.min > 22;
}

function setTripEnd(duty, endDate, lastRouteDate, extended) {
  if (!endDate) return;
  duty.endDate = endDate;
  const [year, month, day] = endDate.split("-").map(Number);
  duty.dateParts = {
    ...(duty.dateParts || {}),
    endYear: year,
    endMonth: month,
    endDay: day
  };
  duty.evidence = {
    ...(duty.evidence || {}),
    barEnd: {
      source: "preview_color",
      endDate,
      lastRouteDate,
      extended
    }
  };
}

export async function applyCalendarBarEnds(parsed, source, previewPath = null) {
  if (!parsed || parsed.layoutType !== "calendar") return parsed;
  if (!Array.isArray(parsed.cells) || !parsed.cells.length) return parsed;
  if (!Array.isArray(parsed.duties) || !parsed.duties.length) return parsed;
  const imagePath = previewPath || source?.media_preview_path || source?.media_path;
  if (!imagePath || !fs.existsSync(imagePath)) return parsed;
  let pixels;
  try {
    const { data, info } = await sharp(imagePath).raw().toBuffer({ resolveWithObject: true });
    pixels = { data, width: info.width, height: info.height, channels: info.channels };
  } catch {
    return parsed;
  }
  if (!pixels.width || !pixels.height || !parsed.width || !parsed.height) return parsed;
  const scaleX = pixels.width / parsed.width;
  const scaleY = pixels.height / parsed.height;
  const cellsByDate = new Map(
    parsed.cells.filter((cell) => cell.date).map((cell) => [cell.date, cell])
  );
  for (const duty of parsed.duties) {
    if (duty.category !== "flight") continue;
    const lastRouteDate = duty.evidence?.tripGroup?.lastRouteDate;
    if (!lastRouteDate) continue;
    const lastCell = cellsByDate.get(lastRouteDate);
    if (!lastCell) continue;
    const base = sampleColor(pixels, lastCell, scaleX, scaleY);
    let endDate = lastRouteDate;
    if (isBarColor(base)) {
      let cursor = lastRouteDate;
      while (true) {
        const next = nextDateIso(cursor);
        if (!next) break;
        const nextCell = cellsByDate.get(next);
        if (!nextCell) break;
        const color = sampleColor(pixels, nextCell, scaleX, scaleY);
        if (!isBarColor(color) || colorDistance(base, color) > 55) break;
        endDate = next;
        cursor = next;
      }
    }
    setTripEnd(duty, endDate, lastRouteDate, endDate !== lastRouteDate);
  }
  return parsed;
}
