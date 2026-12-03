const FORBIDDEN_KEYS = new Set([
  "caption",
  "text",
  "body",
  "message",
  "raw",
  "qr",
  "qrcode",
  "secret",
  "session",
  "password",
  "token",
  "media",
  "ocr",
  "chat"
]);

function safeFields(fields = {}) {
  const out = {};
  for (const [key, value] of Object.entries(fields)) {
    if (FORBIDDEN_KEYS.has(key.toLowerCase())) continue;
    if (value === undefined) continue;
    if (typeof value === "string") {
      out[key] = value.slice(0, 240);
    } else if (typeof value === "number" || typeof value === "boolean" || value === null) {
      out[key] = value;
    } else if (Array.isArray(value)) {
      out[key] = value.slice(0, 20).map((item) =>
        typeof item === "string" ? item.slice(0, 120) : typeof item === "number" ? item : "[redacted]"
      );
    } else {
      out[key] = "[redacted]";
    }
  }
  return out;
}

function write(level, event, fields) {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...safeFields(fields)
  });
  if (level === "error") console.error(line);
  else console.log(line);
}

export const log = {
  info: (event, fields) => write("info", event, fields),
  warn: (event, fields) => write("warn", event, fields),
  error: (event, fields) => write("error", event, fields)
};
