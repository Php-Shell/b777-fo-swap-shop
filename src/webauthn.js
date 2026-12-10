import crypto from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse
} from "@simplewebauthn/server";
import { config } from "./config.js";
import { getDb, nowIso } from "./db.js";
import { createSessionForUser } from "./auth.js";
import { buildClientMeta } from "./device.js";

const RP_NAME = "CrewSouk";
const CHALLENGE_COOKIE = "wa_challenge";
const CHALLENGE_PATH = "/api/auth/webauthn";
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

function fail(code, status = 400) {
  throw Object.assign(new Error(code), { code, status });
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

function webauthnContext(req) {
  const configured = new URL(config.appPublicUrl);
  let origin = configured.origin;
  const header = req.get("origin");
  if (header) {
    origin = header;
  } else if (req.get("referer")) {
    try {
      origin = new URL(req.get("referer")).origin;
    } catch {
      // keep configured origin
    }
  }
  const allowed = new Set();
  const addOrigin = (value) => {
    try {
      const url = new URL(value);
      if (url.protocol === "http:" || url.protocol === "https:") allowed.add(url.origin);
    } catch {
      // ignore invalid configured values
    }
  };
  addOrigin(configured.origin);
  const hostname = configured.hostname;
  const isLocal = hostname === "localhost" || hostname === "127.0.0.1" || /^\d+\.\d+\.\d+\.\d+$/.test(hostname);
  if (!isLocal) {
    const bare = hostname.replace(/^www\./, "");
    addOrigin(`${configured.protocol}//${bare}`);
    addOrigin(`${configured.protocol}//www.${bare}`);
  }
  for (const value of String(config.webauthnOrigins || "").split(",")) {
    if (value.trim()) addOrigin(value.trim());
  }
  if (config.nodeEnv !== "production") {
    addOrigin(`http://localhost:${config.port}`);
    addOrigin(`http://127.0.0.1:${config.port}`);
  }
  let url;
  try {
    url = new URL(origin);
  } catch {
    fail("webauthn_origin_not_allowed", 400);
  }
  if (!allowed.has(url.origin)) fail("webauthn_origin_not_allowed", 400);
  const configuredRpId = String(config.webauthnRpId || "").trim();
  const underConfiguredRpId =
    configuredRpId &&
    (url.hostname === configuredRpId || url.hostname.endsWith(`.${configuredRpId}`));
  return {
    origin: url.origin,
    rpID: underConfiguredRpId ? configuredRpId : url.hostname,
    secure: url.protocol === "https:"
  };
}

function setChallengeCookie(res, id, secure) {
  res.cookie(CHALLENGE_COOKIE, id, {
    httpOnly: true,
    sameSite: "strict",
    secure,
    path: CHALLENGE_PATH,
    maxAge: CHALLENGE_TTL_MS
  });
}

function clearChallengeCookie(res, secure) {
  res.clearCookie(CHALLENGE_COOKIE, {
    httpOnly: true,
    sameSite: "strict",
    secure,
    path: CHALLENGE_PATH
  });
}

function storeChallenge({ userId, type, challenge, rpID, origin }) {
  const db = getDb();
  const timestamp = nowIso();
  const id = crypto.randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS).toISOString();
  db.transaction(() => {
    db.prepare("DELETE FROM webauthn_challenges WHERE expires_at <= ?").run(timestamp);
    db.prepare(
      `INSERT INTO webauthn_challenges
        (id, user_id, type, challenge, rp_id, origin, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, userId, type, challenge, rpID, origin, expiresAt, timestamp);
  })();
  return id;
}

function consumeChallenge(req) {
  const db = getDb();
  const id = parseCookies(req.headers.cookie || "")[CHALLENGE_COOKIE];
  if (!id) fail("webauthn_challenge_expired", 400);
  const row = db.prepare("SELECT * FROM webauthn_challenges WHERE id = ?").get(id);
  if (!row) fail("webauthn_challenge_expired", 400);
  db.prepare("DELETE FROM webauthn_challenges WHERE id = ?").run(id);
  if (row.expires_at <= nowIso()) fail("webauthn_challenge_expired", 400);
  return row;
}

function getUserHandle(db, userId) {
  const row = db.prepare("SELECT webauthn_user_handle FROM users WHERE id = ?").get(userId);
  if (row?.webauthn_user_handle) {
    return Buffer.from(row.webauthn_user_handle, "base64url");
  }
  const handle = crypto.randomBytes(32).toString("base64url");
  db.prepare("UPDATE users SET webauthn_user_handle = ? WHERE id = ?").run(handle, userId);
  return Buffer.from(handle, "base64url");
}

function transportsFor(row) {
  try {
    const value = JSON.parse(row.transports_json || "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function localTransports(row) {
  const values = transportsFor(row).filter((transport) => transport !== "hybrid");
  return values.length ? values : ["internal"];
}

function credentialRows(db, userId) {
  return db
    .prepare(
      `SELECT id, credential_id, public_key, counter, transports_json, device_type, backed_up,
              aaguid, rp_id, discoverable, created_at, last_used_at
       FROM webauthn_credentials WHERE user_id = ? ORDER BY created_at DESC`
    )
    .all(userId);
}

function rowsForRp(rows, rpID) {
  return rows.filter((row) => row.rp_id === rpID);
}

export function listBiometricCredentials(req, res) {
  const rows = credentialRows(getDb(), req.user.id);
  res.json({
    credentials: rows.map((row) => ({
      id: row.id,
      deviceType: row.device_type || "unknown",
      backedUp: Boolean(row.backed_up),
      discoverable: Boolean(row.discoverable),
      rpId: row.rp_id || null,
      createdAt: row.created_at,
      lastUsedAt: row.last_used_at
    }))
  });
}

export function deleteBiometricCredential(req, res) {
  const id = Number(req.params.id);
  const result = getDb()
    .prepare("DELETE FROM webauthn_credentials WHERE id = ? AND user_id = ?")
    .run(id, req.user.id);
  if (!result.changes) return res.status(404).json({ error: "credential_not_found" });
  return res.json({ ok: true });
}

export async function webauthnRegisterOptions(req, res, next) {
  try {
    const db = getDb();
    const { origin, rpID, secure } = webauthnContext(req);
    const rows = credentialRows(db, req.user.id);
    const usable = rowsForRp(rows, rpID);
    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID,
      userID: getUserHandle(db, req.user.id),
      userName: req.user.staff_number || req.user.username,
      userDisplayName: req.user.display_name || req.user.staff_number || req.user.username,
      attestationType: "none",
      excludeCredentials: usable.map((row) => ({
        id: row.credential_id,
        transports: transportsFor(row)
      })),
      authenticatorSelection: {
        authenticatorAttachment: "platform",
        residentKey: "required",
        requireResidentKey: true,
        userVerification: "required"
      },
      timeout: 60_000
    });
    const challengeId = storeChallenge({
      userId: req.user.id,
      type: "registration",
      challenge: options.challenge,
      rpID,
      origin
    });
    setChallengeCookie(res, challengeId, secure);
    res.json(options);
  } catch (error) {
    next(error);
  }
}

export async function webauthnRegisterVerify(req, res, next) {
  try {
    const db = getDb();
    const challenge = consumeChallenge(req);
    if (challenge.type !== "registration" || challenge.user_id !== req.user.id) {
      fail("webauthn_challenge_expired", 400);
    }
    const response = req.body?.response;
    if (!response) fail("webauthn_verification_failed", 400);
    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response,
        expectedChallenge: challenge.challenge,
        expectedOrigin: challenge.origin,
        expectedRPID: challenge.rp_id,
        requireUserVerification: true
      });
    } catch {
      fail("webauthn_verification_failed", 400);
    }
    if (!verification?.verified || !verification.registrationInfo?.credential) {
      fail("webauthn_verification_failed", 400);
    }
    const info = verification.registrationInfo;
    const credential = info.credential;
    const existing = db
      .prepare("SELECT user_id FROM webauthn_credentials WHERE credential_id = ?")
      .get(credential.id);
    if (existing) {
      fail("webauthn_credential_exists", 409);
    }
    const transports = credential.transports || response.response?.transports || [];
    const discoverable =
      req.body?.discoverable === true ||
      response?.clientExtensionResults?.credProps?.rk === true;
    const timestamp = nowIso();
    const result = db
      .prepare(
        `INSERT INTO webauthn_credentials
          (user_id, credential_id, public_key, counter, transports_json, device_type,
           backed_up, aaguid, rp_id, discoverable, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        req.user.id,
        credential.id,
        Buffer.from(credential.publicKey).toString("base64url"),
        credential.counter || 0,
        JSON.stringify(transports),
        info.credentialDeviceType || null,
        info.credentialBackedUp ? 1 : 0,
        info.aaguid || null,
        challenge.rp_id,
        discoverable ? 1 : 0,
        timestamp
      );
    clearChallengeCookie(res, challenge.origin.startsWith("https:"));
    res.status(201).json({
      ok: true,
      credential: {
        id: Number(result.lastInsertRowid),
        deviceType: info.credentialDeviceType || "unknown",
        backedUp: Boolean(info.credentialBackedUp)
      }
    });
  } catch (error) {
    next(error);
  }
}

export async function webauthnLoginOptions(req, res, next) {
  try {
    const db = getDb();
    const username = String(req.body?.username || "").trim().toLowerCase();
    const { origin, rpID, secure } = webauthnContext(req);
    let user = null;
    let rows = [];
    if (username) {
      user = db
        .prepare(
          `SELECT * FROM users
           WHERE active = 1 AND (lower(username) = ? OR (staff_number IS NOT NULL AND staff_number = ?))
           LIMIT 1`
        )
        .get(username, username);
      if (!user) fail("biometric_not_registered", 404);
      const allRows = credentialRows(db, user.id);
      rows = rowsForRp(allRows, rpID);
      if (!rows.length) {
        fail(
          allRows.length ? "biometric_wrong_origin" : "biometric_not_registered",
          allRows.length ? 409 : 404
        );
      }
    }
    const options = await generateAuthenticationOptions({
      rpID,
      allowCredentials: rows.map((row) => ({
        id: row.credential_id,
        transports: localTransports(row)
      })),
      userVerification: "required",
      timeout: 60_000
    });
    options.hints = ["client-device"];
    const challengeId = storeChallenge({
      userId: user?.id ?? 0,
      type: "authentication",
      challenge: options.challenge,
      rpID,
      origin
    });
    setChallengeCookie(res, challengeId, secure);
    res.json(options);
  } catch (error) {
    next(error);
  }
}

export async function webauthnLoginVerify(req, res, next) {
  try {
    const db = getDb();
    const username = String(req.body?.username || "").trim().toLowerCase();
    const response = req.body?.response;
    if (!response) fail("webauthn_verification_failed", 400);
    const credentialId = response.id || response.rawId;
    if (!credentialId) fail("webauthn_verification_failed", 400);
    const stored = db
      .prepare("SELECT * FROM webauthn_credentials WHERE credential_id = ?")
      .get(credentialId);
    if (!stored) fail("biometric_not_registered", 404);
    const user = db
      .prepare("SELECT * FROM users WHERE id = ? AND active = 1")
      .get(stored.user_id);
    if (!user) fail("biometric_not_registered", 404);
    if (
      username &&
      String(user.username || "").toLowerCase() !== username &&
      String(user.staff_number || "") !== username
    ) {
      fail("webauthn_verification_failed", 401);
    }
    const challenge = consumeChallenge(req);
    if (challenge.type !== "authentication") {
      fail("webauthn_challenge_expired", 400);
    }
    if (challenge.user_id !== 0 && challenge.user_id !== user.id) {
      fail("webauthn_challenge_expired", 400);
    }
    if (stored.rp_id && stored.rp_id !== challenge.rp_id) {
      fail("biometric_wrong_origin", 409);
    }
    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge.challenge,
        expectedOrigin: challenge.origin,
        expectedRPID: challenge.rp_id,
        credential: {
          id: stored.credential_id,
          publicKey: Buffer.from(stored.public_key, "base64url"),
          counter: stored.counter,
          transports: transportsFor(stored)
        },
        requireUserVerification: true
      });
    } catch {
      fail("webauthn_verification_failed", 401);
    }
    if (!verification?.verified) fail("webauthn_verification_failed", 401);
    const info = verification.authenticationInfo;
    db.prepare(
      `UPDATE webauthn_credentials
       SET counter = ?, last_used_at = ?, device_type = ?, backed_up = ?,
           rp_id = COALESCE(rp_id, ?)
       WHERE id = ?`
    ).run(
      info.newCounter ?? stored.counter,
      nowIso(),
      info.credentialDeviceType || stored.device_type,
      info.credentialBackedUp ? 1 : 0,
      challenge.rp_id,
      stored.id
    );
    clearChallengeCookie(res, challenge.origin.startsWith("https:"));
    res.json(createSessionForUser(res, user, buildClientMeta(req, req.body?.client)));
  } catch (error) {
    next(error);
  }
}


export async function webauthnTestOptions(req, res, next) {
  try {
    const db = getDb();
    const { origin, rpID, secure } = webauthnContext(req);
    const rows = rowsForRp(credentialRows(db, req.user.id), rpID);
    if (!rows.length) fail("biometric_not_registered", 404);
    const options = await generateAuthenticationOptions({
      rpID,
      allowCredentials: rows.map((row) => ({
        id: row.credential_id,
        transports: localTransports(row)
      })),
      userVerification: "required",
      timeout: 60_000
    });
    options.hints = ["client-device"];
    const challengeId = storeChallenge({
      userId: req.user.id,
      type: "test",
      challenge: options.challenge,
      rpID,
      origin
    });
    setChallengeCookie(res, challengeId, secure);
    res.json(options);
  } catch (error) {
    next(error);
  }
}

export async function webauthnTestVerify(req, res, next) {
  try {
    const db = getDb();
    const response = req.body?.response;
    if (!response) fail("webauthn_verification_failed", 400);
    const credentialId = response.id || response.rawId;
    if (!credentialId) fail("webauthn_verification_failed", 400);
    const stored = db
      .prepare("SELECT * FROM webauthn_credentials WHERE credential_id = ?")
      .get(credentialId);
    if (!stored || stored.user_id !== req.user.id) fail("biometric_not_registered", 404);
    const challenge = consumeChallenge(req);
    if (challenge.type !== "test" || challenge.user_id !== req.user.id) {
      fail("webauthn_challenge_expired", 400);
    }
    if (stored.rp_id && stored.rp_id !== challenge.rp_id) {
      fail("biometric_wrong_origin", 409);
    }
    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge.challenge,
        expectedOrigin: challenge.origin,
        expectedRPID: challenge.rp_id,
        credential: {
          id: stored.credential_id,
          publicKey: Buffer.from(stored.public_key, "base64url"),
          counter: stored.counter,
          transports: transportsFor(stored)
        },
        requireUserVerification: true
      });
    } catch {
      fail("webauthn_verification_failed", 401);
    }
    if (!verification?.verified) fail("webauthn_verification_failed", 401);
    const info = verification.authenticationInfo;
    db.prepare(
      `UPDATE webauthn_credentials
       SET counter = ?, last_used_at = ?, device_type = ?, backed_up = ?,
           rp_id = COALESCE(rp_id, ?)
       WHERE id = ?`
    ).run(
      info.newCounter ?? stored.counter,
      nowIso(),
      info.credentialDeviceType || stored.device_type,
      info.credentialBackedUp ? 1 : 0,
      challenge.rp_id,
      stored.id
    );
    clearChallengeCookie(res, challenge.origin.startsWith("https:"));
    res.json({
      ok: true,
      deviceType: info.credentialDeviceType || stored.device_type || "unknown",
      backedUp: Boolean(info.credentialBackedUp)
    });
  } catch (error) {
    next(error);
  }
}
