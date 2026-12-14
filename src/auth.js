import crypto from "node:crypto";
import { config } from "./config.js";
import { getDb, nowIso, verifyPassword } from "./db.js";
import { buildClientMeta, ensureSignupSignal } from "./device.js";
import { validatePassword } from "./accounts.js";
import { createNotification } from "./notifications.js";

const attempts = new Map();

function rateLimit(scope, limit = 12) {
  return (req, res, next) => {
    const key = `${scope}:${req.ip || "unknown"}`;
    const now = Date.now();
    const entry = attempts.get(key) || { count: 0, reset: now + 60_000 };
    if (now > entry.reset) {
      entry.count = 0;
      entry.reset = now + 60_000;
    }
    entry.count += 1;
    attempts.set(key, entry);
    if (entry.count > limit) {
      return res.status(429).json({ error: "too_many_attempts" });
    }
    return next();
  };
}

export const loginRateLimit = rateLimit("login", 12);
export const registerRateLimit = rateLimit("register", 8);
export const resetRateLimit = rateLimit("reset", 8);

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function parseCookies(header = "") {
  const out = {};
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      out[key] = "";
    }
  }
  return out;
}

export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    displayName: user.display_name,
    role: user.role,
    staffNumber: user.staff_number || null,
    previewOnboarding: Boolean(user.preview_onboarding),
    pushPromptPending: user.push_prompted_at == null
  };
}

function hasValidStaffNumber(user) {
  return /^\d{6}$/.test(String(user?.staff_number || ""));
}

export function loadUser(req, _res, next) {
  req.user = null;
  req.session = null;
  const raw = parseCookies(req.headers.cookie || "")[config.cookieName];
  if (!raw) return next();
  const db = getDb();
  const row = db
    .prepare(
      `SELECT s.id AS session_id, s.csrf_token, s.expires_at, s.last_seen_at,
              u.id, u.username, u.display_name, u.role, u.active, u.staff_number, u.referral_id,
              u.preview_onboarding, u.push_prompted_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id = ?`
    )
    .get(sha256(raw));
  if (!row || row.expires_at <= nowIso() || !row.active) return next();
  req.user = {
    id: row.id,
    username: row.username,
    display_name: row.display_name,
    role: row.role,
    active: row.active,
    staff_number: row.staff_number,
    preview_onboarding: row.preview_onboarding,
    push_prompted_at: row.push_prompted_at
  };
  req.session = { id: row.session_id, csrfToken: row.csrf_token };
  const sessionMeta = buildClientMeta(req);
  ensureSignupSignal(db, row, sessionMeta);
  if (!row.last_seen_at || Date.now() - Date.parse(row.last_seen_at) > 5 * 60_000) {
    const meta = sessionMeta;
    db.prepare(
      `UPDATE sessions
       SET last_seen_at = ?, ip = ?, user_agent = ?,
           device_type = COALESCE(device_type, ?),
           device_name = COALESCE(device_name, ?),
           browser = COALESCE(browser, ?),
           os = COALESCE(os, ?)
       WHERE id = ?`
    ).run(
      nowIso(),
      meta.ip || null,
      meta.userAgent || null,
      meta.deviceType,
      meta.deviceName,
      meta.browser,
      meta.os,
      row.session_id
    );
  }
  return next();
}

export function requireSession(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "authentication_required" });
  return next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "authentication_required" });
  if (!hasValidStaffNumber(req.user)) {
    return res.status(403).json({ error: "staff_number_required" });
  }
  return next();
}

export function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "authentication_required" });
  if (!hasValidStaffNumber(req.user)) {
    return res.status(403).json({ error: "staff_number_required" });
  }
  if (req.user.role !== "admin") return res.status(403).json({ error: "admin_required" });
  return next();
}

export function requireCsrf(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const token = req.get("x-csrf-token") || "";
  if (!req.session || !token || token !== req.session.csrfToken) {
    return res.status(403).json({ error: "invalid_csrf_token" });
  }
  return next();
}

export function createSessionForUser(res, user, meta = {}) {
  const db = getDb();
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const csrfToken = crypto.randomBytes(24).toString("base64url");
  const timestamp = nowIso();
  const expires = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
  const existingSessions = db
    .prepare("SELECT device_id, user_agent, screen, timezone FROM sessions WHERE user_id = ?")
    .all(user.id);
  const deviceKey =
    meta.deviceId ||
    meta.fingerprint ||
    `${meta.userAgent || ""}|${meta.screen || ""}|${meta.timezone || ""}`;
  const knownDevice = existingSessions.some((session) => {
    if (meta.deviceId) return session.device_id === meta.deviceId;
    return (
      (session.user_agent || "") === (meta.userAgent || "") &&
      (session.screen || "") === (meta.screen || "") &&
      (session.timezone || "") === (meta.timezone || "")
    );
  });
  const newDevice = existingSessions.length > 0 && !knownDevice;
  db.transaction(() => {
    db.prepare(
      `INSERT INTO sessions
        (id, user_id, csrf_token, expires_at, created_at, ip, user_agent, device_id,
         device_type, device_name, browser, os, screen, timezone, language, platform, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      sha256(rawToken),
      user.id,
      csrfToken,
      expires,
      timestamp,
      meta.ip || null,
      meta.userAgent || null,
      meta.deviceId || null,
      meta.deviceType || null,
      meta.deviceName || null,
      meta.browser || null,
      meta.os || null,
      meta.screen || null,
      meta.timezone || null,
      meta.language || null,
      meta.platform || null,
      timestamp
    );
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(timestamp);
    db.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").run(timestamp, user.id);
    ensureSignupSignal(db, user, meta);
  })();
  if (newDevice) {
    try {
      const detail = [
        meta.deviceName || "A new device",
        meta.browser,
        meta.os,
        meta.timezone
      ]
        .filter(Boolean)
        .join(" · ");
      createNotification(db, {
        userId: user.id,
        kind: "security",
        title: "New sign-in on a new device",
        body: `${detail}. If this wasn’t you, change your password in Settings.`,
        link: "/#settings",
        dedupeKey: `security-device:${user.id}:${deviceKey}`,
        mirror: false,
        push: true
      });
    } catch {
      // notifications are best-effort
    }
  }
  const secure = config.nodeEnv === "production" ? "; Secure" : "";
  res.append(
    "Set-Cookie",
    `${config.cookieName}=${encodeURIComponent(rawToken)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=172800${secure}`
  );
  return { user: publicUser({ ...user, last_login_at: timestamp }), csrfToken };
}

export function login(req, res) {
  const username = String(req.body?.username || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (!username || !password) return res.status(400).json({ error: "missing_credentials" });
  const user = getDb()
    .prepare(
      `SELECT * FROM users
       WHERE active = 1 AND (lower(username) = ? OR (staff_number IS NOT NULL AND staff_number = ?))
       LIMIT 1`
    )
    .get(username, username);
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: "invalid_credentials" });
  }
  return res.json(createSessionForUser(res, user, buildClientMeta(req, req.body?.client)));
}

export function logout(req, res) {
  if (req.session) getDb().prepare("DELETE FROM sessions WHERE id = ?").run(req.session.id);
  const secure = config.nodeEnv === "production" ? "; Secure" : "";
  res.append(
    "Set-Cookie",
    `${config.cookieName}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`
  );
  return res.json({ ok: true });
}

export function changePassword(req, res) {
  const current = String(req.body?.currentPassword || "");
  const next = String(req.body?.newPassword || "");
  try {
    validatePassword(next);
  } catch (error) {
    return res.status(400).json({ error: error.code || "password_too_short" });
  }
  const db = getDb();
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
  if (!user || !verifyPassword(current, user.password_hash)) {
    return res.status(401).json({ error: "invalid_current_password" });
  }
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(next, salt, 64).toString("hex");
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(`scrypt$${salt}$${hash}`, req.user.id);
  db.prepare("DELETE FROM sessions WHERE user_id = ? AND id <> ?").run(req.user.id, req.session.id);
  return res.json({ ok: true });
}

export function sessionInfo(req, res) {
  if (!req.user) return res.json({ user: null, csrfToken: null });
  return res.json({ user: publicUser(req.user), csrfToken: req.session.csrfToken });
}
