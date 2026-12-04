const DAY_MS = 86_400_000;
const DUBAI_OFFSET_MS = 4 * 60 * 60 * 1000;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

export function dubaiDateKey(date = new Date()) {
  return new Date(date.getTime() + DUBAI_OFFSET_MS).toISOString().slice(0, 10);
}

function addDateKey(dateKey, days) {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function startOfDubaiDay(dateKey) {
  return new Date(`${dateKey}T00:00:00+04:00`);
}

export function minimumVisibleDutyDate(now = new Date()) {
  const cutoff = new Date(now.getTime() + DAY_MS);
  let dateKey = dubaiDateKey(cutoff);
  if (startOfDubaiDay(dateKey).getTime() < cutoff.getTime()) {
    dateKey = addDateKey(dateKey, 1);
  }
  return dateKey;
}

export function isDutyVisible(startDate, now = new Date()) {
  if (!DATE_KEY.test(String(startDate || ""))) return false;
  return startDate >= minimumVisibleDutyDate(now);
}

export function isDutyExpiringSoon(startDate, now = new Date()) {
  if (!isDutyVisible(startDate, now)) return false;
  return startOfDubaiDay(startDate).getTime() <= now.getTime() + 2 * DAY_MS;
}
