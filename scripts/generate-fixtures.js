import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { config } from "../src/config.js";

const demoDir = path.join(config.rootDir, "fixtures", "demo");
const evalDir = path.join(config.rootDir, "fixtures", "eval");
fs.mkdirSync(demoDir, { recursive: true });
fs.mkdirSync(evalDir, { recursive: true });

function esc(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function text(x, y, value, { size = 28, weight = 500, fill = "#172033", anchor = "start", family = "Arial, Helvetica, sans-serif", letter = 0 } = {}) {
  return `<text x="${x}" y="${y}" font-family="${family}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}" letter-spacing="${letter}">${esc(value)}</text>`;
}

function listSvg({ dark = false, title = "B777 FO ROSTER - DECEMBER 2026", rows = [], overlay = "", width = 1200, height = 900, footer = "" }) {
  const bg = dark ? "#101820" : "#ffffff";
  const fg = dark ? "#f4f7fb" : "#172033";
  const muted = dark ? "#9db0c5" : "#64748b";
  const line = dark ? "#314257" : "#d8e0ea";
  const accent = dark ? "#63d2a2" : "#0f8a5f";
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">`;
  svg += `<rect width="100%" height="100%" fill="${bg}"/>`;
  svg += text(56, 72, title, { size: 30, weight: 700, fill: fg });
  svg += `<line x1="56" y1="98" x2="${width - 56}" y2="98" stroke="${line}" stroke-width="2"/>`;
  svg += text(56, 132, "DATE", { size: 17, weight: 700, fill: muted, letter: 2 });
  svg += text(420, 132, "DUTY", { size: 17, weight: 700, fill: muted, letter: 2 });
  svg += text(620, 132, "ROUTE", { size: 17, weight: 700, fill: muted, letter: 2 });
  svg += text(900, 132, "LOCAL TIME", { size: 17, weight: 700, fill: muted, letter: 2 });
  rows.forEach((row, index) => {
    const y = 190 + index * 92;
    svg += `<line x1="56" y1="${y - 45}" x2="${width - 56}" y2="${y - 45}" stroke="${line}" stroke-width="1"/>`;
    svg += text(56, y, row.date, { size: 26, weight: 600, fill: row.muted ? muted : fg });
    if (row.dot) {
      svg += `<circle cx="446" cy="${y - 9}" r="17" fill="${row.dot}"/>`;
    } else {
      svg += text(420, y, row.code || "", { size: 27, weight: 700, fill: accent });
      svg += text(620, y, row.route || "", { size: 27, weight: 600, fill: fg });
      svg += text(900, y, row.times || "", { size: 24, weight: 500, fill: fg });
    }
    if (row.note) svg += text(420, y + 26, row.note, { size: 14, weight: 500, fill: muted });
  });
  if (overlay) {
    svg += `<rect x="${width - 310}" y="${height - 74}" width="266" height="44" rx="6" fill="${dark ? "#13222a" : "#eef4f8"}" stroke="${line}"/>`;
    svg += text(width - 288, height - 44, overlay, { size: 18, weight: 700, fill: fg });
  }
  if (footer) svg += text(56, height - 32, footer, { size: 15, fill: muted });
  svg += "</svg>";
  return svg;
}

function singleCardSvg({ code = "045", route = "FRA", date = "THU 17 DEC 2026", times = "07:30 - 18:45", overlay = "STAFF 004521" }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="920" height="640">
    <rect width="100%" height="100%" fill="#f3f6f9"/>
    <rect x="70" y="60" width="780" height="500" rx="24" fill="#ffffff" stroke="#93a4b8" stroke-width="3"/>
    <rect x="70" y="60" width="780" height="86" rx="24" fill="#15324a"/>
    <text x="110" y="116" font-family="Arial, Helvetica, sans-serif" font-size="32" font-weight="700" fill="#ffffff">DUTY DETAILS</text>
    ${text(112, 226, date, { size: 40, weight: 700, fill: "#12243a" })}
    ${text(112, 334, `${code}  -  ${route}`, { size: 62, weight: 700, fill: "#0c7a58" })}
    ${text(112, 428, times, { size: 34, weight: 500, fill: "#12243a" })}
    ${text(112, 500, "B777 FIRST OFFICER", { size: 20, fill: "#63758a", letter: 2 })}
    ${text(560, 610, overlay, { size: 24, weight: 700, fill: "#12243a" })}
  </svg>`;
}

function calendarSvg({ includeMonth = true, tiny = false } = {}) {
  const width = tiny ? 760 : 1180;
  const height = tiny ? 650 : 900;
  const cellW = (width - 80) / 7;
  const cellH = tiny ? 78 : 112;
  const top = tiny ? 124 : 188;
  const headerTop = includeMonth ? top - 52 : 84;
  const dayNames = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
  const labels = {
    "17": tiny ? "045 FRA" : "045 FRA",
    "18": "OFF",
    "19": tiny ? "210 GIG-EZE-GIG" : "210 GIG-EZE-GIG",
    "22": "045 MNL",
    "24": "TRAINING"
  };
  const colors = { "18": "#d9b3a4", "19": "#9cc8ea", "22": "#a7d8bd", "24": "#d3c2e8" };
  const first = new Date(Date.UTC(2026, 11, 1));
  const start = new Date(Date.UTC(2026, 10, 30));
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">`;
  svg += `<rect width="100%" height="100%" fill="#ffffff"/>`;
  if (includeMonth) {
    svg += text(52, tiny ? 50 : 66, "DECEMBER 2026", { size: tiny ? 27 : 36, weight: 700, fill: "#14243a" });
    svg += text(width - 52, tiny ? 50 : 66, "B777 FO", { size: tiny ? 16 : 20, fill: "#65778c", anchor: "end" });
  }
  dayNames.forEach((name, index) => {
    svg += text(40 + index * cellW + cellW / 2, headerTop, name, {
      size: tiny ? 12 : 18,
      weight: 700,
      fill: "#51667c",
      anchor: "middle"
    });
  });
  for (let row = 0; row < 5; row += 1) {
    for (let col = 0; col < 7; col += 1) {
      const date = new Date(start.getTime() + (row * 7 + col) * 86_400_000);
      const day = date.getUTCDate();
      const month = date.getUTCMonth();
      const inMonth = month === 11;
      const x = 40 + col * cellW;
      const y = top + row * cellH;
      svg += `<rect x="${x}" y="${y}" width="${cellW - 4}" height="${cellH - 4}" fill="${inMonth ? "#fbfcfe" : "#f3f5f8"}" stroke="#c9d4e0" stroke-width="1"/>`;
      if (inMonth && colors[String(day)]) {
        svg += `<rect x="${x + 4}" y="${y + cellH * 0.56}" width="${cellW - 12}" height="${tiny ? 14 : 23}" fill="${colors[String(day)]}" opacity="0.85"/>`;
      }
      svg += text(x + (tiny ? 6 : 9), y + (tiny ? 18 : 24), String(day), {
        size: tiny ? 12 : 18,
        weight: inMonth ? 700 : 500,
        fill: inMonth ? "#1c2d43" : "#94a1b1"
      });
      if (inMonth && labels[String(day)]) {
        svg += text(x + (tiny ? 7 : 10), y + (tiny ? 39 : 54), labels[String(day)], {
          size: tiny ? 9 : 14,
          weight: 700,
          fill: "#13233a"
        });
      }
    }
  }
  svg += "</svg>";
  return svg;
}

function blankIconSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="620">
    <rect width="100%" height="100%" fill="#f7f8fa"/>
    <rect x="70" y="80" width="760" height="430" rx="20" fill="#ffffff" stroke="#cbd5e1" stroke-width="2"/>
    <text x="110" y="150" font-family="Arial, Helvetica, sans-serif" font-size="26" font-weight="700" fill="#24364d">FRI 18 DEC 2026</text>
    <circle cx="420" cy="270" r="38" fill="#e45757"/>
    <text x="110" y="360" font-family="Arial, Helvetica, sans-serif" font-size="22" fill="#65758a">Imported from roster</text>
    <text x="110" y="448" font-family="Arial, Helvetica, sans-serif" font-size="18" fill="#8a98aa">No duty label was attached to the coloured marker.</text>
  </svg>`;
}

function unrelatedSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="700">
    <rect width="100%" height="100%" fill="#f5f1e8"/>
    <text x="80" y="100" font-family="Courier New, monospace" font-size="42" font-weight="700" fill="#3a3124">CREW CAFE RECEIPT</text>
    <text x="80" y="190" font-family="Courier New, monospace" font-size="28" fill="#3a3124">FLAT WHITE .......... 4.50</text>
    <text x="80" y="245" font-family="Courier New, monospace" font-size="28" fill="#3a3124">SANDWICH ............ 8.00</text>
    <text x="80" y="300" font-family="Courier New, monospace" font-size="28" fill="#3a3124">TOTAL ............... 12.50</text>
    <text x="80" y="420" font-family="Courier New, monospace" font-size="58" font-weight="700" fill="#3a3124">123456</text>
    <text x="80" y="500" font-family="Courier New, monospace" font-size="26" fill="#3a3124">ORDER 123456 THANK YOU</text>
    <text x="80" y="600" font-family="Courier New, monospace" font-size="22" fill="#746650">NO ROSTER OR DUTY INFORMATION</text>
  </svg>`;
}

async function renderSvg(svg, filename) {
  await sharp(Buffer.from(svg)).png().toFile(filename);
}

async function renderPhoto(sourcePath, filename) {
  const rotated = await sharp(sourcePath)
    .rotate(-1.4, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  await sharp({
    create: {
      width: 1320,
      height: 1000,
      channels: 3,
      background: { r: 39, g: 45, b: 54 }
    }
  })
    .composite([{ input: rotated, left: 60, top: 70 }])
    .png()
    .toFile(filename);
}

async function main() {
  const lightRows = [
    { date: "TUE 15 DEC 2026", code: "078", route: "MNL", times: "08:00 - 17:00" },
    { date: "WED 16 DEC 2026", code: "OFF", route: "", times: "" },
    { date: "THU 17 DEC 2026", code: "045", route: "FRA", times: "07:30 - 18:45" },
    { date: "FRI 18 DEC 2026", dot: "#e45757" },
    { date: "SAT 19 DEC 2026", code: "112", route: "GIG-EZE-GIG", times: "22:10 - 12:30" },
    { date: "MON 21 DEC 2026", code: "TRAINING", route: "SIM", times: "09:00 - 13:00" },
    { date: "TUE 22 DEC 2026", code: "045", route: "MNL", times: "07:30 - 18:45" }
  ];
  await renderSvg(
    listSvg({ rows: lightRows, overlay: "STAFF 004521", footer: "Synthetic demo fixture. No real crew data." }),
    path.join(demoDir, "list-light.png")
  );
  await renderSvg(
    listSvg({
      dark: true,
      title: "B777 FO SWAP NOTES - 19 DEC 2026",
      rows: [
        { date: "THU 17 DEC 2026", code: "045", route: "FRA", times: "07:30 - 18:45" },
        { date: "FRI 18 DEC 2026", code: "OFF", route: "", times: "" },
        { date: "SAT 19 DEC 2026", code: "210", route: "GIG-EZE-GIG", times: "22:10 - 12:30" },
        { date: "SUN 20 DEC 2026", code: "333", route: "MNL", times: "10:15 - 21:00" }
      ],
      overlay: "STAFF 998877",
      footer: "Synthetic demo fixture."
    }),
    path.join(demoDir, "list-dark.png")
  );
  await renderSvg(singleCardSvg({}), path.join(demoDir, "single-045.png"));
  await renderSvg(singleCardSvg({ code: "333", route: "MNL", date: "SUN 20 DEC 2026", times: "10:15 - 21:00", overlay: "STAFF 112233" }), path.join(demoDir, "single-mnl.png"));
  await renderSvg(cardWithPhotoNote(), path.join(demoDir, "photo-note.png"));
  await renderSvg(calendarSvg({ includeMonth: true }), path.join(demoDir, "calendar-month.png"));
  await renderSvg(calendarSvg({ includeMonth: false }), path.join(demoDir, "calendar-headerless.png"));
  await renderSvg(calendarSvg({ includeMonth: true, tiny: true }), path.join(demoDir, "calendar-tiny.png"));
  await renderSvg(blankIconSvg(), path.join(demoDir, "blank-icon.png"));
  await renderSvg(unrelatedSvg(), path.join(demoDir, "unrelated-six-digits.png"));
  await renderSvg(
    listSvg({
      title: "MY ROSTER - DECEMBER 2026",
      rows: [
        { date: "TUE 15 DEC 2026", code: "078", route: "MNL", times: "08:00 - 17:00" },
        { date: "WED 16 DEC 2026", code: "OFF", route: "", times: "" },
        { date: "THU 17 DEC 2026", code: "OFF", route: "", times: "" },
        { date: "FRI 18 DEC 2026", code: "OFF", route: "", times: "" },
        { date: "SAT 19 DEC 2026", code: "078", route: "MNL", times: "07:30 - 18:45" },
        { date: "MON 21 DEC 2026", code: "OFF", route: "", times: "" },
        { date: "TUE 22 DEC 2026", code: "045", route: "FRA", times: "07:30 - 18:45" }
      ],
      footer: "Synthetic personal roster for the demo crew account."
    }),
    path.join(demoDir, "personal-crew.png")
  );
  await renderPhoto(path.join(demoDir, "list-light.png"), path.join(demoDir, "photo-screen.png"));

  const events = [
    {
      id: "demo-msg-1",
      adapter: "demo",
      sourceKind: "market",
      senderKey: "demo:alex",
      senderLabel: "Demo FO Alex",
      occurredMinutesAgo: 48,
      caption: "Offering my 045 FRA on Thu 17 Dec. Looking for GIG or EZE 19-21 Dec.",
      file: "single-045.png"
    },
    {
      id: "demo-msg-2",
      adapter: "demo",
      sourceKind: "market",
      senderKey: "demo:blair",
      senderLabel: "Demo FO Blair",
      occurredMinutesAgo: 33,
      caption: "Available to swap 210 GIG-EZE-GIG on Sat 19 Dec. Looking for MNL. Staff 998877.",
      file: "list-dark.png"
    },
    {
      id: "demo-msg-3",
      adapter: "demo",
      sourceKind: "market",
      senderKey: "demo:casey",
      senderLabel: "Demo FO Casey",
      occurredMinutesAgo: 24,
      caption: "Offering 045 FRA on 17 Dec, looking for MNL.",
      file: "calendar-month.png"
    },
    {
      id: "demo-msg-4",
      adapter: "demo",
      sourceKind: "personal",
      ownerUsername: "crew",
      senderKey: "demo:crew",
      senderLabel: "Demo crew upload",
      occurredMinutesAgo: 20,
      caption: "My roster for the demo.",
      file: "personal-crew.png"
    },
    {
      id: "demo-msg-5",
      adapter: "demo",
      sourceKind: "market",
      senderKey: "demo:alex",
      senderLabel: "Demo FO Alex",
      occurredMinutesAgo: 12,
      caption: "Repost with update: offering 045 FRA 17 Dec, now looking for 20-22 Dec only. Can only do back-to-back.",
      file: "single-045.png"
    },
    {
      id: "demo-msg-6",
      adapter: "demo",
      sourceKind: "market",
      senderKey: "demo:casey",
      senderLabel: "Demo FO Casey",
      occurredMinutesAgo: 9,
      caption: "Can swap my 333 MNL on 20 Dec, looking for FRA. Staff 112233.",
      file: "single-mnl.png"
    },
    {
      id: "demo-msg-7",
      adapter: "demo",
      sourceKind: "market",
      senderKey: "demo:mallory",
      senderLabel: "Demo FO Mallory",
      occurredMinutesAgo: 8,
      caption: "Found this receipt, not a roster.",
      file: "unrelated-six-digits.png"
    },
    {
      id: "demo-msg-8",
      adapter: "demo",
      sourceKind: "market",
      senderKey: "demo:riley",
      senderLabel: "Demo FO Riley",
      occurredMinutesAgo: 7,
      caption: "Offering this duty.",
      file: "calendar-headerless.png"
    },
    {
      id: "demo-msg-9",
      adapter: "demo",
      sourceKind: "market",
      senderKey: "demo:jordan",
      senderLabel: "Demo FO Jordan",
      occurredMinutesAgo: 6,
      caption: "Can swap my 045 FRA 17 Dec, looking for MNL.",
      file: "photo-screen.png"
    },
    {
      id: "demo-msg-10",
      adapter: "demo",
      sourceKind: "market",
      senderKey: "demo:sam",
      senderLabel: "Demo FO Sam",
      occurredMinutesAgo: 5,
      caption: "Offering 18 Dec.",
      file: "blank-icon.png"
    },
    {
      id: "demo-msg-11",
      adapter: "demo",
      sourceKind: "market",
      senderKey: "demo:alex",
      senderLabel: "Demo FO Alex",
      occurredMinutesAgo: 3,
      caption: "Correction: the FRA swap is taken. No longer available.",
      quotedExternalId: "demo-msg-1"
    },
    {
      id: "demo-msg-12",
      adapter: "demo",
      sourceKind: "market",
      senderKey: "demo:blair",
      senderLabel: "Demo FO Blair",
      occurredMinutesAgo: 2,
      caption: "Staff ID follow-up 998877.",
      staffFollowup: true
    }
  ];
  fs.writeFileSync(path.join(demoDir, "events.json"), JSON.stringify({ version: 1, events }, null, 2));

  await renderSvg(
    listSvg({
      title: "EVAL ROSTER - DECEMBER 2026",
      rows: [
        { date: "THU 17 DEC 2026", code: "045", route: "FRA", times: "07:30 - 18:45" },
        { date: "FRI 18 DEC 2026", code: "OFF", route: "", times: "" },
        { date: "SAT 19 DEC 2026", code: "112", route: "GIG-EZE-GIG", times: "22:10 - 12:30" },
        { date: "MON 21 DEC 2026", code: "TRAINING", route: "SIM", times: "09:00 - 13:00" }
      ],
      overlay: "STAFF 445566",
      footer: "Synthetic evaluation fixture."
    }),
    path.join(evalDir, "eval-list.png")
  );
  await renderSvg(calendarSvg({ includeMonth: true }), path.join(evalDir, "eval-calendar.png"));
  await renderSvg(calendarSvg({ includeMonth: false }), path.join(evalDir, "eval-headerless-calendar.png"));
  await renderPhoto(path.join(evalDir, "eval-list.png"), path.join(evalDir, "eval-photo.png"));
  fs.writeFileSync(
    path.join(evalDir, "labels.json"),
    JSON.stringify(
      {
        version: 1,
        samples: [
          {
            file: "eval-list.png",
            layout: "list",
            offers: [{ startDate: "2026-12-17", endDate: "2026-12-17", dutyCode: "045", route: "FRA", category: "flight" }],
            staffId: "445566",
            ambiguous: false
          },
          {
            file: "eval-calendar.png",
            layout: "calendar",
            offers: [],
            staffId: null,
            ambiguous: true
          },
          {
            file: "eval-headerless-calendar.png",
            layout: "calendar",
            offers: [],
            staffId: null,
            ambiguous: true
          },
          {
            file: "eval-photo.png",
            layout: "list",
            offers: [{ startDate: "2026-12-17", endDate: "2026-12-17", dutyCode: "045", route: "FRA", category: "flight" }],
            staffId: "445566",
            ambiguous: false
          }
        ]
      },
      null,
      2
    )
  );
  console.log("Synthetic fixtures generated.");
}

function cardWithPhotoNote() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="760">
    <rect width="100%" height="100%" fill="#454b54"/>
    <rect x="70" y="60" width="960" height="620" rx="28" fill="#fdfefe" stroke="#c6d0db" stroke-width="3"/>
    <text x="110" y="130" font-family="Arial, Helvetica, sans-serif" font-size="22" fill="#718196">PHOTOGRAPHED SCREEN</text>
    <text x="110" y="240" font-family="Arial, Helvetica, sans-serif" font-size="46" font-weight="700" fill="#17283e">THU 17 DEC 2026</text>
    <text x="110" y="360" font-family="Arial, Helvetica, sans-serif" font-size="72" font-weight="700" fill="#0c7a58">045 - FRA</text>
    <text x="110" y="460" font-family="Arial, Helvetica, sans-serif" font-size="38" fill="#17283e">07:30 - 18:45</text>
    <text x="110" y="565" font-family="Arial, Helvetica, sans-serif" font-size="24" fill="#718196">B777 FIRST OFFICER</text>
    <text x="600" y="640" font-family="Arial, Helvetica, sans-serif" font-size="23" font-weight="700" fill="#17283e">STAFF 004521</text>
  </svg>`;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
