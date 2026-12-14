import { config } from "./config.js";
import { nowIso } from "./db.js";
import { flightDateForDuty } from "./marketTime.js";

export const ROSTER_SHARE_ROLES = new Set(["partner", "children", "friend", "family"]);
export const MAX_ROSTER_SHARE_CONTACTS = 5;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

function safeJson(value, fallback) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function isoDate(value) {
  return ISO.test(String(value || "")) ? String(value) : null;
}

function formatDate(value) {
  const iso = isoDate(value);
  return iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "";
}

function formatRange(start, end) {
  const first = formatDate(start);
  const last = formatDate(end);
  if (!first) return "";
  if (!last || last === first) return first;
  return `${first} – ${last}`;
}

function formatTimes(times) {
  const values = Array.isArray(times) ? times.filter(Boolean).map(String) : [];
  if (!values.length) return "";
  if (values.length === 1) return values[0];
  return `${values[0]}–${values[values.length - 1]}`;
}

export function normalizeRosterShareContacts(input) {
  const contacts = [];
  const seen = new Set();
  const source = Array.isArray(input) ? input : [];
  for (const item of source) {
    if (contacts.length >= MAX_ROSTER_SHARE_CONTACTS) break;
    const email = String(item?.email || "").trim().toLowerCase();
    const role = String(item?.role || "").trim().toLowerCase();
    if (!email) continue;
    if (!EMAIL_RE.test(email)) return { error: "invalid_email" };
    if (!ROSTER_SHARE_ROLES.has(role)) return { error: "invalid_role" };
    if (seen.has(email)) continue;
    seen.add(email);
    contacts.push({ email, role });
  }
  if (!contacts.length) return { error: "no_recipients" };
  return { contacts };
}

export function getRosterShareSettings(db, userId) {
  const row = db
    .prepare("SELECT contacts_json, gender FROM roster_share_settings WHERE user_id = ?")
    .get(userId);
  const contacts = safeJson(row?.contacts_json, []);
  return {
    contacts: (Array.isArray(contacts) ? contacts : [])
      .filter((contact) => contact?.email && ROSTER_SHARE_ROLES.has(contact.role))
      .slice(0, MAX_ROSTER_SHARE_CONTACTS)
      .map((contact) => ({
        email: String(contact.email).toLowerCase(),
        role: contact.role
      })),
    gender: ["male", "female"].includes(row?.gender) ? row.gender : null
  };
}

export function saveRosterShareSettings(db, userId, { contacts, gender }) {
  db.prepare(
    `INSERT INTO roster_share_settings (user_id, contacts_json, gender, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       contacts_json = excluded.contacts_json, gender = excluded.gender,
       updated_at = excluded.updated_at`
  ).run(userId, JSON.stringify(contacts || []), gender || null, nowIso());
}

function cleanFlightNumber(code) {
  const value = String(code || "").trim();
  if (/^[58]\d{3,4}$/.test(value)) return value.slice(1);
  return value;
}

function routeCodes(route) {
  return String(route || "")
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter((token) => /^[A-Z]{3}$/.test(token));
}

function destinationCodes(route) {
  const codes = routeCodes(route);
  if (codes.length <= 1) return codes;
  const body =
    codes[0] === codes[codes.length - 1] ? codes.slice(1, -1) : codes.slice(1);
  const seen = new Set();
  const out = [];
  for (const code of body) {
    if (seen.has(code)) continue;
    seen.add(code);
    out.push(code);
  }
  return out.length ? out : [codes[codes.length - 1]];
}

function dutyLabel(duty) {
  if (duty.category === "flight") {
    return [cleanFlightNumber(duty.code) || "Flight", duty.route].filter(Boolean).join(" ");
  }
  if (duty.category === "sim") return "SIM";
  if (duty.category === "sby") return "SBY";
  if (duty.category === "off") return "OFF";
  if (duty.category === "training") return "TRG";
  if (duty.category === "office") return "OFFICE";
  return "DUTY";
}

function cellLabelsFor(duty) {
  if (duty.category === "flight") {
    const codes = destinationCodes(duty.route);
    return codes.length ? codes : ["Flight"];
  }
  if (duty.category === "sim") return ["SIM"];
  if (duty.category === "sby") return ["SBY"];
  if (duty.category === "off") return ["Off"];
  if (duty.category === "training") return ["TRG"];
  if (duty.category === "office") return ["Office"];
  return ["Duty"];
}

function leadInMarkers(duty) {
  const evidence = duty.evidence || {};
  const nested = evidence.evidence || {};
  const standby = evidence.standby || nested.standby;
  const rest = evidence.restDayBefore || nested.restDayBefore;
  const markers = [];
  const standbyStart = isoDate(standby?.startDate);
  if (standbyStart) {
    markers.push({
      start: standbyStart,
      end: isoDate(standby.endDate) || standbyStart,
      label: "SBY"
    });
  }
  const restStart = isoDate(rest?.startDate);
  if (restStart) {
    markers.push({
      start: restStart,
      end: isoDate(rest.endDate) || restStart,
      label: "REST"
    });
  }
  return markers;
}

function prepareDuties(rows) {
  return (rows || [])
    .map((row) => {
      const start = isoDate(row.start_date);
      if (!start) return null;
      const end = isoDate(row.end_date) || start;
      const category = row.category || "unknown";
      const evidence = safeJson(row.evidence_json, {});
      const times = safeJson(row.times_json, []);
      const flightDate =
        category === "flight"
          ? flightDateForDuty({
              startDate: start,
              endDate: end,
              evidence_json: row.evidence_json
            })
          : null;
      const calendarStart = flightDate && flightDate >= start ? flightDate : start;
      const duty = {
        id: row.id,
        category,
        code: row.duty_code || row.flight_number || null,
        route: row.route || null,
        start,
        end,
        calendarStart,
        flightDate,
        times,
        evidence
      };
      duty.label = dutyLabel(duty);
      duty.cellLabels = cellLabelsFor(duty);
      duty.markers = leadInMarkers(duty);
      return duty;
    })
    .filter(Boolean)
    .sort((a, b) => a.start.localeCompare(b.start) || a.id - b.id);
}

function monthGrid(monthKey, duties) {
  const [year, month] = String(monthKey).split("-").map(Number);
  if (!year || !month) return [];
  const first = new Date(Date.UTC(year, month - 1, 1));
  const offset = (first.getUTCDay() + 6) % 7;
  const start = new Date(first.getTime() - offset * 86_400_000);
  const cells = [];
  for (let index = 0; index < 42; index += 1) {
    const date = new Date(start.getTime() + index * 86_400_000);
    const iso = date.toISOString().slice(0, 10);
    const labels = new Map();
    for (const duty of duties) {
      if (iso >= duty.calendarStart && iso <= duty.end) {
        for (const label of duty.cellLabels) {
          labels.set(`${duty.category}:${label}`, {
            short: label,
            category: duty.category
          });
        }
      }
      for (const marker of duty.markers) {
        if (iso >= marker.start && iso <= marker.end) {
          const short = marker.label === "REST" ? "Rest" : marker.label;
          labels.set(`sby:${short}`, { short, category: "sby" });
        }
      }
    }
    cells.push({
      iso,
      day: date.getUTCDate(),
      inMonth: date.getUTCMonth() === month - 1,
      labels: [...labels.values()]
    });
  }
  return cells;
}

function categoryColors(category) {
  if (category === "flight") return { color: "#0f3345", background: "#dcebed", border: "#b9d5d9" };
  if (category === "sim") return { color: "#7a5a14", background: "#f7ecd2", border: "#e8d3a2" };
  if (category === "sby") return { color: "#5b5b5b", background: "#eee9df", border: "#dcd5c7" };
  if (category === "off") return { color: "#7a7469", background: "#f3efe6", border: "#e4ddd0" };
  return { color: "#1d5a63", background: "#e2f0f1", border: "#c4dcdf" };
}

function categoryName(category) {
  if (category === "flight") return "Flight";
  if (category === "sim") return "SIM";
  if (category === "sby") return "SBY";
  if (category === "off") return "Off";
  if (category === "training") return "Training";
  if (category === "office") return "Office";
  return "Duty";
}

function roleIntro(role, { name, relationship, monthLabel }) {
  const who = name || "";
  if (role === "partner") {
    return who
      ? `Hi my love — ${who} here. Here's my ${monthLabel} roster so you know when I'm home and when I'm flying.`
      : `Hi my love — here's my ${monthLabel} roster so you know when I'm home and when I'm flying.`;
  }
  if (role === "children") {
    return `Hi! Here's ${who || relationship}'s ${monthLabel} schedule. The days with flights are the days I'll be away.`;
  }
  if (role === "friend") {
    return who
      ? `Hey! I'm ${who} — sharing my ${monthLabel} roster so you know when I'm around.`
      : `Hey! I'm sharing my ${monthLabel} roster so you know when I'm around.`;
  }
  return who
    ? `Hi! ${who} here — here's my ${monthLabel} roster, I thought you'd like to see my month.`
    : `Hi! Here's my ${monthLabel} roster — I thought you'd like to see my month.`;
}

export function buildRosterShareEmail({
  userName,
  role = "family",
  gender = null,
  monthKey,
  monthLabel,
  duties = []
}) {
  const relationship =
    gender === "female" ? "mom" : gender === "male" ? "dad" : "parent";
  const fromLabel =
    role === "children" && gender === "female"
      ? "Mom"
      : role === "children" && gender === "male"
        ? "Dad"
        : "Your favorite pilot";
  const safeMonth = monthLabel || monthKey || "this month";
  const prepared = prepareDuties(duties);
  const cells = monthGrid(monthKey, prepared);
  const personalName =
    userName && !/^\d{6}$/.test(String(userName).trim()) ? String(userName).trim() : "";
  const intro = roleIntro(role, { name: personalName, relationship, monthLabel: safeMonth });
  const closing =
    role === "friend"
      ? `See you soon,\n${fromLabel}`
      : `Lots of love,\n${fromLabel}`;
  const subject = `${fromLabel} — ${safeMonth} roster`;
  const base = String(config.appPublicUrl || "https://crewsouk.app").replace(/\/+$/, "");
  const logo = `${base}/brand/crewsouk-logo-transparent.png`;

  const list = prepared.filter((duty) => ["flight", "sim"].includes(duty.category));
  const detailLines = list.map((duty) => {
    const range = formatRange(duty.start, duty.end);
    const times = formatTimes(duty.times);
    const flightNote =
      duty.flightDate && duty.flightDate !== duty.start
        ? ` · flight ${formatDate(duty.flightDate)}`
        : "";
    return `${range} · ${duty.label}${times ? ` · ${times}` : ""}${flightNote}`;
  });

  const text = [
    intro,
    "",
    `${safeMonth} calendar`,
    ...detailLines,
    "",
    closing
  ]
    .filter((line) => line !== null)
    .join("\n");

  const calendarRows = [];
  for (let row = 0; row < 6; row += 1) {
    const rowCells = cells.slice(row * 7, row * 7 + 7);
    if (!rowCells.some((cell) => cell.inMonth)) continue;
    calendarRows.push(`
      <tr>
        ${rowCells
          .map((cell, column) => {
            const chips = cell.labels
              .map(({ short, category }) => {
                const colors = categoryColors(category);
                return `<div style="display:block;margin:0 0 2px;padding:1px 3px;border-radius:4px;background:${colors.background};color:${colors.color};font-size:8.5px;font-weight:700;line-height:1.35;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(short)}</div>`;
              })
              .join("");
            const weekend = column >= 5;
            const background = cell.inMonth
              ? weekend
                ? "#fbf7ee"
                : "#fffdf8"
              : "#f6f1e8";
            return `<td style="width:14.28%;height:74px;vertical-align:top;padding:4px;border:1px solid #ece4d6;background:${background};">
              <div style="font-size:10.5px;font-weight:700;line-height:1;color:${cell.inMonth ? "#0f3345" : "#b7ae9f"};margin-bottom:3px;">${cell.day}</div>
              <div style="overflow:hidden;">${chips}</div>
            </td>`;
          })
          .join("")}
      </tr>`);
  }
  const legend = [
    ["Flight", "flight"],
    ["SIM", "sim"],
    ["SBY / Rest", "sby"],
    ["Off", "off"],
    ["Other", "other"]
  ]
    .map(([label, category]) => {
      const colors = categoryColors(category);
      return `<span style="display:inline-block;margin:0 10px 0 0;font-size:9.5px;color:#7a7469;white-space:nowrap;"><span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${colors.color};margin-right:4px;"></span>${label}</span>`;
    })
    .join("");

  const listRows = list
    .map((duty) => {
      const colors = categoryColors(duty.category);
      const times = formatTimes(duty.times);
      const flightNote =
        duty.flightDate && duty.flightDate !== duty.start
          ? `<div style="margin:3px 0 0;font-size:11px;color:#7a7469;">Flight date: ${escapeHtml(formatDate(duty.flightDate))}</div>`
          : "";
      const markerNote = duty.markers.length
        ? `<div style="margin:3px 0 0;font-size:11px;color:#7a7469;">${duty.markers
            .map((marker) => `${escapeHtml(marker.label)} ${escapeHtml(formatDate(marker.start))}`)
            .join(" · ")}</div>`
        : "";
      return `<tr>
        <td style="padding:10px 0;border-bottom:1px solid #efe8da;vertical-align:top;">
          <div style="font-size:12px;color:#7a7469;">${escapeHtml(formatRange(duty.start, duty.end))}</div>
          <div style="margin-top:2px;font-size:14px;font-weight:700;color:#0f3345;">${escapeHtml(duty.label)}</div>
          ${times ? `<div style="margin-top:2px;font-size:12px;color:#4a6b70;">${escapeHtml(times)}</div>` : ""}
          ${flightNote}${markerNote}
        </td>
        <td style="padding:10px 0;border-bottom:1px solid #efe8da;text-align:right;vertical-align:top;">
          <span style="display:inline-block;padding:2px 6px;border-radius:5px;border:1px solid ${colors.border};background:${colors.background};color:${colors.color};font-size:10px;font-weight:700;">${escapeHtml(categoryName(duty.category))}</span>
        </td>
      </tr>`;
    })
    .join("");

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light" />
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="margin:0;padding:0;background:#f4f0e7;color:#0f3345;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">${escapeHtml(intro)}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f4f0e7;padding:28px 14px;">
      <tr>
        <td align="center">
          <table role="presentation" width="640" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:640px;background:#fffdf8;border:1px solid #e4ddd0;border-radius:20px;overflow:hidden;">
            <tr>
              <td style="padding:24px 26px 8px;">
                <img src="${logo}" width="40" height="40" alt="CrewSouk" style="display:block;border-radius:10px;background:#f4f0e7;padding:4px;" />
              </td>
            </tr>
            <tr>
              <td style="padding:8px 26px 0;">
                <p style="margin:0 0 8px;font-size:10px;letter-spacing:0.18em;text-transform:uppercase;color:#a5791a;font-weight:800;">A roster from ${escapeHtml(fromLabel)}</p>
                <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:34px;line-height:1.1;font-weight:400;color:#0f3345;">${escapeHtml(fromLabel)}</h1>
                <p style="margin:6px 0 0;font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:#9a9386;font-weight:700;">My ${escapeHtml(safeMonth)} roster</p>
                <p style="margin:14px 0 0;font-size:15px;line-height:1.65;color:#3f5a60;">${escapeHtml(intro)}</p>
              </td>
            </tr>
            <tr>
              <td style="padding:20px 26px 0;">
                <div style="border:1px solid #ece4d6;border-radius:16px;overflow:hidden;background:#fffdf8;">
                  <div style="padding:10px 14px;background:#0f3345;">
                    <span style="font-size:10px;letter-spacing:0.18em;text-transform:uppercase;color:#f4f0e7;font-weight:800;">${escapeHtml(safeMonth)}</span>
                  </div>
                  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;table-layout:fixed;border-collapse:collapse;">
                    <tr>
                      ${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
                        .map(
                          (day) =>
                            `<th style="padding:7px 3px;background:#f1ece1;border-bottom:1px solid #ece4d6;font-size:9px;letter-spacing:0.02em;text-transform:uppercase;color:#7a7469;font-weight:800;white-space:nowrap;">${day}</th>`
                        )
                        .join("")}
                    </tr>
                    ${calendarRows.join("")}
                  </table>
                  <div style="padding:8px 12px 9px;background:#fbf7ee;border-top:1px solid #ece4d6;line-height:1.6;">${legend}</div>
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:24px 26px 0;">
                <p style="margin:0 0 4px;font-size:10px;letter-spacing:0.16em;text-transform:uppercase;color:#a5791a;font-weight:800;">Duties this month</p>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                  ${listRows || `<tr><td style="padding:12px 0;font-size:13px;color:#7a7469;">No dated duties in this roster.</td></tr>`}
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:22px 26px 24px;">
                <p style="margin:0;font-size:15px;line-height:1.7;color:#0f3345;white-space:pre-line;">${escapeHtml(closing)}</p>
              </td>
            </tr>
            <tr>
              <td style="padding:0 26px 22px;">
                <p style="margin:0;font-size:10px;line-height:1.6;color:#9a9386;text-align:center;">
                  Shared with CrewSouk · <a href="${base}" style="color:#7a7469;text-decoration:underline;">crewsouk.app</a><br />
                  This is a personal roster, not an airline confirmation.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html, fromName: fromLabel };
}
