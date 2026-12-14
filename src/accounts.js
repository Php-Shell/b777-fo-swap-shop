import crypto from "node:crypto";
import { getDb, hashPassword, nowIso } from "./db.js";
import { config } from "./config.js";
import { findDuplicateSignup } from "./device.js";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const USERNAME_PATTERN = /^\d{6}$/;
const STAFF_NUMBER_PATTERN = /^\d{6}$/;

export function normalizeUsername(value) {
  return String(value || "").trim().toLowerCase();
}

export function validateDisplayName(value) {
  const name = String(value || "").trim().replace(/\s+/g, " ");
  if (!name || name.length > 80) {
    throw accountError("invalid_display_name");
  }
  return name;
}

export function validateUsername(value) {
  const username = normalizeUsername(value);
  if (!USERNAME_PATTERN.test(username)) {
    throw accountError("invalid_username");
  }
  return username;
}

export function validateStaffNumber(value) {
  const staffNumber = String(value || "").trim();
  if (!STAFF_NUMBER_PATTERN.test(staffNumber)) {
    throw accountError("invalid_staff_number");
  }
  return staffNumber;
}

export function validatePassword(value) {
  const password = String(value || "");
  if (password.length < 8) throw accountError("password_too_short");
  if (password.length > 200) throw accountError("password_too_long");
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    throw accountError("password_needs_letter_and_number");
  }
  return password;
}

function accountError(code) {
  return Object.assign(new Error(code), { code });
}

function generateReferralId(db) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    let value = "";
    for (let index = 0; index < 8; index += 1) {
      value += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
    }
    const existing = db.prepare("SELECT 1 FROM users WHERE referral_id = ? LIMIT 1").get(value);
    if (!existing) return value;
  }
  throw accountError("referral_id_generation_failed");
}

export function ensureUserReferralId(db, userId) {
  const user = db.prepare("SELECT referral_id FROM users WHERE id = ?").get(userId);
  if (user?.referral_id) return user.referral_id;
  const referralId = generateReferralId(db);
  db.prepare("UPDATE users SET referral_id = ? WHERE id = ?").run(referralId, userId);
  return referralId;
}

function randomCode(prefix, groups) {
  let value = "";
  for (let index = 0; index < groups * 4; index += 1) {
    value += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  }
  const parts = [];
  for (let index = 0; index < groups; index += 1) {
    parts.push(value.slice(index * 4, index * 4 + 4));
  }
  return `${prefix}-${parts.join("-")}`;
}

export function normalizeCode(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function codeHash(value) {
  return crypto.createHash("sha256").update(normalizeCode(value)).digest("hex");
}

function codeHint(value) {
  const normalized = normalizeCode(value);
  return normalized.slice(-4);
}

function inviteStatus(invite, timestamp = nowIso()) {
  if (invite.revoked_at) return "revoked";
  if (invite.uses >= invite.max_uses) return "exhausted";
  if (invite.expires_at <= timestamp) return "expired";
  return "active";
}

export function createInvite({
  createdBy,
  label = "",
  maxUses = 1,
  expiresInDays = 7,
  staffNumber = null,
  invitedTo = null
}) {
  const db = getDb();
  const uses = Number.parseInt(maxUses, 10);
  const days = Number.parseInt(expiresInDays, 10);
  if (!Number.isInteger(uses) || uses < 1 || uses > 20) throw accountError("invalid_invite_uses");
  if (!Number.isInteger(days) || days < 1 || days > 90) throw accountError("invalid_invite_expiry");
  const boundStaffNumber = staffNumber ? validateStaffNumber(staffNumber) : null;
  const cleanLabel = String(label || "").trim().slice(0, 80);
  const cleanInvitedTo = String(invitedTo || "").trim().slice(0, 254) || null;
  const timestamp = nowIso();
  const expiresAt = new Date(Date.now() + days * 86_400_000).toISOString();
  const code = randomCode("CS", 2);
  const referralId = ensureUserReferralId(db, createdBy);
  const result = db
    .prepare(
      `INSERT INTO invites
        (code_hash, code_hint, label, role, max_uses, uses, expires_at, created_by,
         referral_id, staff_number, invited_to, created_at)
       VALUES (?, ?, ?, 'crew', ?, 0, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      codeHash(code),
      codeHint(code),
      cleanLabel,
      uses,
      expiresAt,
      createdBy,
      referralId,
      boundStaffNumber,
      cleanInvitedTo,
      timestamp
    );
  const inviteId = Number(result.lastInsertRowid);
  db.prepare(
    "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, meta_json, created_at) VALUES (?, 'invite_created', 'invite', ?, ?, ?)"
  ).run(
    createdBy,
    inviteId,
    JSON.stringify({ label: cleanLabel, maxUses: uses, expiresAt, invitedTo: cleanInvitedTo }),
    timestamp
  );
  return {
    code,
    invite: getInvite(inviteId)
  };
}

export function markInviteOpened(code) {
  const db = getDb();
  const normalized = normalizeCode(code);
  if (!normalized) return null;
  const invite = db
    .prepare("SELECT id, first_opened_at FROM invites WHERE code_hash = ?")
    .get(codeHash(normalized));
  if (!invite) return null;
  const timestamp = nowIso();
  db.transaction(() => {
    db.prepare(
      `UPDATE invites SET
         first_opened_at = COALESCE(first_opened_at, ?),
         last_opened_at = ?,
         open_count = open_count + 1
       WHERE id = ?`
    ).run(timestamp, timestamp, invite.id);
    if (!invite.first_opened_at) {
      db.prepare(
        "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, meta_json, created_at) VALUES (NULL, 'invite_opened', 'invite', ?, ?, ?)"
      ).run(invite.id, JSON.stringify({ codeHint: normalized.slice(-4) }), timestamp);
    }
  })();
  return invite.id;
}

export function getInvite(id) {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT i.*, u.display_name AS creator_name, u.username AS creator_username,
              u.staff_number AS creator_staff_number
       FROM invites i LEFT JOIN users u ON u.id = i.created_by WHERE i.id = ?`
    )
    .get(id);
  return row ? serializeInvite(row) : null;
}

export function listInvites(limit = 100) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT i.*, u.display_name AS creator_name, u.username AS creator_username,
              u.staff_number AS creator_staff_number
       FROM invites i LEFT JOIN users u ON u.id = i.created_by
       ORDER BY i.created_at DESC LIMIT ?`
    )
    .all(limit);
  return rows.map((row) => serializeInvite(row));
}

function serializeInvite(row) {
  const db = getDb();
  const redemptions = db
    .prepare(
      `SELECT r.created_at, u.username, u.display_name, u.last_login_at, u.staff_number
       FROM invite_redemptions r JOIN users u ON u.id = r.user_id
       WHERE r.invite_id = ? ORDER BY r.created_at`
    )
    .all(row.id)
    .map((redemption) => ({
      createdAt: redemption.created_at,
      username: redemption.username,
      displayName: redemption.display_name,
      staffNumber: redemption.staff_number || null,
      lastLoginAt: redemption.last_login_at || null,
      hasLoggedIn: Boolean(redemption.last_login_at)
    }));
  const openCount = Number(row.open_count || 0);
  return {
    id: row.id,
    codeHint: row.code_hint,
    referralId: row.referral_id,
    staffNumber: row.staff_number || null,
    invitedTo: row.invited_to || row.staff_number || null,
    label: row.label,
    role: row.role,
    maxUses: row.max_uses,
    uses: row.uses,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    status: inviteStatus(row),
    createdBy: row.creator_name || null,
    createdByUsername: row.creator_username || null,
    createdByStaffNumber: row.creator_staff_number || null,
    createdAt: row.created_at,
    opened: openCount > 0,
    openedAt: row.first_opened_at || null,
    lastOpenedAt: row.last_opened_at || null,
    openCount,
    accountCreated: redemptions.length > 0,
    accountLoggedIn: redemptions.some((redemption) => redemption.hasLoggedIn),
    redemptions
  };
}

export function revokeInvite(id, actorUserId) {
  const db = getDb();
  const invite = db.prepare("SELECT * FROM invites WHERE id = ?").get(id);
  if (!invite) throw accountError("invite_not_found");
  if (invite.revoked_at) return getInvite(id);
  const timestamp = nowIso();
  db.transaction(() => {
    db.prepare("UPDATE invites SET revoked_at = ? WHERE id = ?").run(timestamp, id);
    db.prepare(
      "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, meta_json, created_at) VALUES (?, 'invite_revoked', 'invite', ?, '{}', ?)"
    ).run(actorUserId, id, timestamp);
  })();
  return getInvite(id);
}

export function registerWithInvite({ inviteCode, username, displayName, password, client = null, termsAcceptedAt = null }) {
  const db = getDb();
  const normalizedUsername = validateUsername(username);
  const suppliedName = String(displayName ?? "").trim();
  const name = validateDisplayName(suppliedName || normalizedUsername);
  const validPassword = validatePassword(password);
  const normalizedCode = normalizeCode(inviteCode);
  if (!normalizedCode) throw accountError("invalid_invite_code");
  const hash = codeHash(normalizedCode);
  const timestamp = nowIso();
  const transaction = db.transaction(() => {
    const invite = db.prepare("SELECT * FROM invites WHERE code_hash = ?").get(hash);
    if (!invite) throw accountError("invalid_invite_code");
    if (invite.revoked_at) throw accountError("invite_revoked");
    if (invite.expires_at <= timestamp) throw accountError("invite_expired");
    if (invite.uses >= invite.max_uses) throw accountError("invite_exhausted");
    const boundStaffNumber = invite.staff_number ? validateStaffNumber(invite.staff_number) : null;
    if (boundStaffNumber && normalizedUsername !== boundStaffNumber) {
      throw accountError("invite_staff_number_mismatch");
    }
    const staffNumber = boundStaffNumber || normalizedUsername;
    const existing = db
      .prepare("SELECT id FROM users WHERE lower(username) = ? OR staff_number = ?")
      .get(normalizedUsername, staffNumber);
    if (existing) throw accountError("username_taken");
    const duplicateExempt = config.duplicateSignupStaffAllowlist.includes(staffNumber);
    if (client && !duplicateExempt && findDuplicateSignup(db, client)) {
      throw accountError("duplicate_account_detected");
    }
    const userReferralId = generateReferralId(db);
    const userResult = db
      .prepare(
        `INSERT INTO users
          (username, display_name, role, password_hash, active, last_login_at,
           staff_number, referral_id, referred_by_user_id, created_at,
           terms_accepted_at)
         VALUES (?, ?, 'crew', ?, 1, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        normalizedUsername,
        name,
        hashPassword(validPassword),
        timestamp,
        staffNumber,
        userReferralId,
        invite.created_by || null,
        timestamp,
        termsAcceptedAt || timestamp
      );
    const userId = Number(userResult.lastInsertRowid);
    const update = db
      .prepare(
        "UPDATE invites SET uses = uses + 1 WHERE id = ? AND uses < max_uses AND revoked_at IS NULL AND expires_at > ?"
      )
      .run(invite.id, timestamp);
    if (update.changes !== 1) throw accountError("invite_exhausted");
    db.prepare(
      "INSERT INTO invite_redemptions (invite_id, user_id, created_at) VALUES (?, ?, ?)"
    ).run(invite.id, userId, timestamp);
    db.prepare(
      "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, meta_json, created_at) VALUES (?, 'invite_redeemed', 'invite', ?, ?, ?)"
    ).run(userId, invite.id, JSON.stringify({ userId }), timestamp);
    if (client) {
      db.prepare(
        `INSERT INTO signup_signals
          (user_id, staff_number, referral_id, invite_id, ip, device_id, fingerprint,
           screen, timezone, language, platform, user_agent, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        userId,
        staffNumber,
        userReferralId,
        invite.id,
        client.ip || null,
        client.deviceId || null,
        client.fingerprint || null,
        client.screen || null,
        client.timezone || null,
        client.language || null,
        client.platform || null,
        client.userAgent || null,
        JSON.stringify(client.metadata || {}),
        timestamp
      );
    }
    return db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
  });
  return transaction.immediate();
}

export function listUsers(limit = 500) {
  const db = getDb();
  return db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.role, u.active, u.last_login_at, u.created_at,
              u.staff_number, u.referral_id,
              (SELECT i.label FROM invite_redemptions r JOIN invites i ON i.id = r.invite_id
               WHERE r.user_id = u.id ORDER BY r.created_at LIMIT 1) AS invite_label,
              (SELECT c.display_name FROM invite_redemptions r
               JOIN invites i ON i.id = r.invite_id JOIN users c ON c.id = i.created_by
               WHERE r.user_id = u.id ORDER BY r.created_at LIMIT 1) AS invited_by
       FROM users u ORDER BY u.created_at DESC, u.id DESC LIMIT ?`
    )
    .all(limit)
    .map((row) => ({
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      staffNumber: row.staff_number,
      referralId: row.referral_id,
      role: row.role,
      active: Boolean(row.active),
      lastLoginAt: row.last_login_at,
      createdAt: row.created_at,
      inviteLabel: row.invite_label,
      invitedBy: row.invited_by
    }));
}

export function createPasswordReset({ userId, createdBy, expiresMinutes = 30 }) {
  const db = getDb();
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
  if (!user) throw accountError("user_not_found");
  if (!user.active) throw accountError("user_inactive");
  const minutes = Number.parseInt(expiresMinutes, 10) || 30;
  const clamped = Math.min(24 * 60, Math.max(5, minutes));
  const timestamp = nowIso();
  const expiresAt = new Date(Date.now() + clamped * 60_000).toISOString();
  let code = "";
  let hash = "";
  for (let attempt = 0; attempt < 8; attempt += 1) {
    code = randomCode("RST", 3);
    hash = codeHash(code);
    if (!db.prepare("SELECT 1 FROM password_resets WHERE code_hash = ?").get(hash)) break;
  }
  db.transaction(() => {
    db.prepare("UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL").run(
      timestamp,
      userId
    );
    db.prepare(
      `INSERT INTO password_resets
        (user_id, code_hash, code_hint, expires_at, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(userId, hash, codeHint(code), expiresAt, createdBy, timestamp);
    db.prepare(
      "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, meta_json, created_at) VALUES (?, 'password_reset_created', 'user', ?, '{}', ?)"
    ).run(createdBy, userId, timestamp);
  })();
  return { code, username: user.username, expiresAt };
}

export function findValidPasswordResetCode({ userId, resetCode }) {
  const hash = codeHash(resetCode);
  if (!hash) return null;
  return (
    getDb()
      .prepare(
        "SELECT * FROM password_resets WHERE user_id = ? AND code_hash = ? AND used_at IS NULL AND expires_at > ?"
      )
      .get(userId, hash, nowIso()) || null
  );
}

export function resetPasswordWithCode({ username, resetCode, newPassword }) {
  const db = getDb();
  const normalizedUsername = normalizeUsername(username);
  const validPassword = validatePassword(newPassword);
  const hash = codeHash(resetCode);
  if (!normalizedUsername || !hash) throw accountError("invalid_reset_code");
  const timestamp = nowIso();
  const transaction = db.transaction(() => {
    const user = db
      .prepare("SELECT * FROM users WHERE lower(username) = ? AND active = 1")
      .get(normalizedUsername);
    if (!user) throw accountError("invalid_reset_code");
    const reset = db
      .prepare(
        "SELECT * FROM password_resets WHERE user_id = ? AND code_hash = ? AND used_at IS NULL"
      )
      .get(user.id, hash);
    if (!reset || reset.expires_at <= timestamp) throw accountError("invalid_reset_code");
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(
      hashPassword(validPassword),
      user.id
    );
    db.prepare("UPDATE password_resets SET used_at = ? WHERE id = ?").run(timestamp, reset.id);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
    db.prepare(
      "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, meta_json, created_at) VALUES (NULL, 'password_reset_completed', 'user', ?, '{}', ?)"
    ).run(user.id, timestamp);
  });
  transaction.immediate();
  return { ok: true };
}
