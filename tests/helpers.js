export function token(text, x, y, width = Math.max(30, text.length * 11), height = 24, confidence = 0.94) {
  return { text, confidence, box: { x, y, width, height } };
}

export function ocrResult(tokens, { width = 1200, height = 900, colorMarks = [], deskewed = false } = {}) {
  return {
    width,
    height,
    tokens,
    color_marks: colorMarks,
    deskewed,
    variant: deskewed ? "deskewed" : "original",
    warnings: [],
    cpu_seconds: 0.01,
    ocr_version: "test"
  };
}

export function listResult() {
  return ocrResult([
    token("B777 FO ROSTER - DECEMBER 2026", 50, 40, 500, 34),
    token("THU 17 DEC 2026", 50, 130),
    token("045", 420, 130),
    token("FRA", 620, 130),
    token("07:30 - 18:45", 900, 130),
    token("FRI 18 DEC 2026", 50, 220),
    token("OFF", 420, 220),
    token("SAT 19 DEC 2026", 50, 310),
    token("112", 420, 310),
    token("GIG-EZE-GIG", 620, 310),
    token("MON 21 DEC 2026", 50, 400),
    token("TRAINING", 420, 400),
    token("SIM", 620, 400)
  ]);
}

export function singleResult() {
  return ocrResult([
    token("THU 17 DEC 2026", 100, 100, 450, 34),
    token("045  -  FRA", 100, 210, 450, 50),
    token("07:30 - 18:45", 100, 300, 320, 30),
    token("STAFF 004521", 600, 520, 240, 26)
  ]);
}

export function calendarResult({ includeHeader = true } = {}) {
  const tokens = [];
  if (includeHeader) tokens.push(token("DECEMBER 2026", 40, 40, 280, 30));
  tokens.push(token("MON TUE WED THU FRI SAT SUN", 40, 100, 700, 24));
  const start = Date.UTC(2026, 10, 30);
  for (let row = 0; row < 5; row += 1) {
    for (let col = 0; col < 7; col += 1) {
      const date = new Date(start + (row * 7 + col) * 86_400_000);
      const day = date.getUTCDate();
      const x = 40 + col * 100;
      const y = 150 + row * 100;
      tokens.push(token(String(day), x + 6, y + 6, 24, 20, 0.72));
      if (date.getUTCMonth() === 11 && day === 17) tokens.push(token("045 FRA", x + 6, y + 32, 76, 18, 0.68));
      if (date.getUTCMonth() === 11 && day === 19) tokens.push(token("112 GIG-EZE-GIG", x + 6, y + 32, 92, 16, 0.55));
    }
  }
  return ocrResult(tokens, { width: 760, height: 700 });
}
