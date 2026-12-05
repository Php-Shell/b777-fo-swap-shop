import { dubaiDateKey } from "./marketTime.js";

export function monthKeyFromDateKey(dateKey) {
  return /^\d{4}-\d{2}/.test(String(dateKey || "")) ? String(dateKey).slice(0, 7) : null;
}

export function addMonthsToMonthKey(monthKey, delta) {
  const match = String(monthKey || "").match(/^(\d{4})-(\d{2})$/);
  if (!match) return null;
  const date = new Date(Date.UTC(+match[1], +match[2] - 1 + Number(delta || 0), 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function allowedRosterMonths(reference = new Date()) {
  const current = monthKeyFromDateKey(dubaiDateKey(reference));
  return [current, addMonthsToMonthKey(current, 1)].filter(Boolean);
}

export function currentRosterMonth(reference = new Date()) {
  return monthKeyFromDateKey(dubaiDateKey(reference));
}

export function rosterMonthLabel(monthKey) {
  const match = String(monthKey || "").match(/^(\d{4})-(\d{2})$/);
  if (!match) return "";
  return new Intl.DateTimeFormat("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  }).format(new Date(Date.UTC(+match[1], +match[2] - 1, 1)));
}
