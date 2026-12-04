import crypto from "node:crypto";

function clip(value, max) {
  if (value === undefined || value === null) return "";
  return String(value).trim().slice(0, max);
}

export function clientIp(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const ip = forwarded || String(req.headers["x-real-ip"] || "").trim() || req.ip || "";
  return ip.replace(/^::ffff:/, "").slice(0, 64);
}

export function parseUserAgent(value) {
  const ua = String(value || "");
  const lower = ua.toLowerCase();
  let os = "Unknown OS";
  if (/iphone|ipod/.test(lower)) os = "iOS";
  else if (/ipad/.test(lower)) os = "iPadOS";
  else if (/android/.test(lower)) os = "Android";
  else if (/windows nt/.test(lower)) os = "Windows";
  else if (/mac os x|macintosh/.test(lower)) os = "macOS";
  else if (/cros/.test(lower)) os = "ChromeOS";
  else if (/linux/.test(lower)) os = "Linux";

  let deviceType = "Desktop";
  let deviceName = "Computer";
  if (/ipad/.test(lower) || (/android/.test(lower) && !/mobile/.test(lower)) || /tablet/.test(lower)) {
    deviceType = "Tablet";
    deviceName = /ipad/.test(lower) ? "iPad" : "Android tablet";
  } else if (/iphone|ipod|android.*mobile|mobile/.test(lower)) {
    deviceType = "Phone";
    deviceName = /iphone|ipod/.test(lower) ? "iPhone" : "Android phone";
  } else if (/mac os x|macintosh/.test(lower)) {
    deviceName = "Mac";
  } else if (/windows nt/.test(lower)) {
    deviceName = "Windows PC";
  } else if (/cros/.test(lower)) {
    deviceName = "Chromebook";
  } else if (/linux/.test(lower)) {
    deviceName = "Linux PC";
  }

  let browser = "Browser";
  const browserMatch =
    ua.match(/Edg\/([\d.]+)/) ||
    ua.match(/OPR\/([\d.]+)/) ||
    ua.match(/SamsungBrowser\/([\d.]+)/) ||
    ua.match(/FxiOS\/([\d.]+)/) ||
    ua.match(/Firefox\/([\d.]+)/) ||
    ua.match(/Chrome\/([\d.]+)/) ||
    ua.match(/Version\/([\d.]+).*Safari/);
  if (/Edg\//.test(ua)) browser = "Edge";
  else if (/OPR\//.test(ua)) browser = "Opera";
  else if (/SamsungBrowser\//.test(ua)) browser = "Samsung Internet";
  else if (/FxiOS\/|Firefox\//.test(ua)) browser = "Firefox";
  else if (/Chrome\/|CriOS\//.test(ua)) browser = "Chrome";
  else if (/Safari\//.test(ua)) browser = "Safari";
  if (browserMatch) browser = `${browser} ${browserMatch[1].split(".")[0]}`;

  return { deviceType, deviceName, browser, os };
}

export function buildClientMeta(req, client = {}) {
  const source = client && typeof client === "object" ? client : {};
  const userAgent = clip(req.get("user-agent"), 512);
  const parsed = parseUserAgent(userAgent);
  const platform = clip(source.platform, 80) || parsed.os;
  const screen = clip(source.screen, 32);
  const viewport = clip(source.viewport, 32);
  const timezone = clip(source.timezone, 80);
  const language = clip(source.language, 32);
  const deviceId = clip(source.deviceId, 128);
  let { deviceType, deviceName, os } = parsed;
  if (/ipad/i.test(platform)) {
    deviceType = "Tablet";
    deviceName = "iPad";
    os = "iPadOS";
  } else if (/iphone/i.test(platform)) {
    deviceType = "Phone";
    deviceName = "iPhone";
    os = "iOS";
  }
  const fingerprint = crypto
    .createHash("sha256")
    .update([userAgent, screen, timezone, language, platform].join("|"))
    .digest("hex");
  return {
    ip: clientIp(req),
    userAgent,
    deviceId,
    deviceType,
    deviceName,
    browser: parsed.browser,
    os,
    screen,
    viewport,
    timezone,
    language,
    platform,
    touch: Boolean(source.touch),
    fingerprint,
    metadata: {
      screen,
      viewport,
      timezone,
      language,
      platform,
      touch: Boolean(source.touch)
    }
  };
}

export function findDuplicateSignup(db, meta) {
  if (!meta) return null;
  const params = [meta.deviceId || "", meta.fingerprint || ""];
  let sql = `SELECT u.username FROM signup_signals s JOIN users u ON u.id = s.user_id
    WHERE (s.device_id IS NOT NULL AND s.device_id <> '' AND s.device_id = ?)
       OR (s.fingerprint IS NOT NULL AND s.fingerprint <> '' AND s.fingerprint = ?)`;
  if (meta.ip && meta.userAgent) {
    sql += ` OR (s.ip = ? AND s.user_agent = ?)`;
    params.push(meta.ip, meta.userAgent);
  }
  if (meta.ip && meta.screen && meta.timezone) {
    sql += ` OR (s.ip = ? AND s.screen = ? AND s.timezone = ?)`;
    params.push(meta.ip, meta.screen, meta.timezone);
  }
  sql += " LIMIT 1";
  return db.prepare(sql).get(...params) || null;
}

export function listUserDevices(db, userId, currentSessionId) {
  const rows = db
    .prepare(
      `SELECT id, ip, user_agent, device_type, device_name, browser, os, screen, timezone,
              created_at, last_seen_at
       FROM sessions
       WHERE user_id = ? AND expires_at > ?
       ORDER BY COALESCE(last_seen_at, created_at) DESC, created_at DESC`
    )
    .all(userId, new Date().toISOString());
  return rows.map((row) => {
    const parsed = parseUserAgent(row.user_agent || "");
    return {
      deviceType: row.device_type || parsed.deviceType,
      deviceName: row.device_name || parsed.deviceName,
      browser: row.browser || parsed.browser,
      os: row.os || parsed.os,
      screen: row.screen || null,
      timezone: row.timezone || null,
      createdAt: row.created_at,
      lastSeenAt: row.last_seen_at || row.created_at,
      current: row.id === currentSessionId
    };
  });
}

export function ensureSignupSignal(db, user, meta) {
  if (!user?.id || !meta) return;
  const exists = db
    .prepare(
      `SELECT 1 FROM signup_signals WHERE user_id = ? AND (
        (device_id IS NOT NULL AND device_id <> '' AND device_id = ?) OR
        (fingerprint IS NOT NULL AND fingerprint <> '' AND fingerprint = ?)
      ) LIMIT 1`
    )
    .get(user.id, meta.deviceId || "", meta.fingerprint || "");
  if (exists) return;
  db.prepare(
    `INSERT INTO signup_signals
      (user_id, staff_number, referral_id, invite_id, ip, device_id, fingerprint,
       screen, timezone, language, platform, user_agent, metadata_json, created_at)
     VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    user.id,
    user.staff_number || null,
    user.referral_id || null,
    meta.ip || null,
    meta.deviceId || null,
    meta.fingerprint || null,
    meta.screen || null,
    meta.timezone || null,
    meta.language || null,
    meta.platform || null,
    meta.userAgent || null,
    JSON.stringify(meta.metadata || {}),
    new Date().toISOString()
  );
}
