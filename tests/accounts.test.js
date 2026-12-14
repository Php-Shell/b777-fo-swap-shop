import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "b777-accounts-test-"));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "accounts-test-secret";

const { initializeDatabase, getDb, nowIso, verifyPassword, closeDb } = await import("../src/db.js");
const {
  createInvite,
  createPasswordReset,
  findValidPasswordResetCode,
  getInvite,
  listInvites,
  markInviteOpened,
  registerWithInvite,
  resetPasswordWithCode,
  revokeInvite,
  validatePassword
} = await import("../src/accounts.js");
const {
  buildInvitationEmailHtml,
  buildInvitationEmailText,
  buildInvitationLink,
  buildInvitationSubject,
  buildPasswordResetEmailHtml,
  buildPasswordResetEmailText,
  buildPasswordResetLink
} = await import("../src/mailer.js");

initializeDatabase();

after(() => {
  try {
    closeDb();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

function adminUser() {
  return getDb().prepare("SELECT * FROM users WHERE role = 'admin' LIMIT 1").get();
}

function errorCode(fn) {
  try {
    fn();
  } catch (error) {
    return error.code;
  }
  return null;
}

test("seed accounts always have a six-digit staff number", () => {
  const users = getDb().prepare("SELECT username, staff_number FROM users").all();
  assert.ok(users.length >= 1);
  for (const user of users) {
    assert.match(user.staff_number || "", /^\d{6}$/);
  }
  assert.match(adminUser().staff_number || "", /^\d{6}$/);
});

test("work-email invitations bind the staff number to the account", () => {
  const admin = adminUser();
  const { code, invite } = createInvite({
    createdBy: admin.id,
    label: "Bound staff number",
    maxUses: 1,
    expiresInDays: 7,
    staffNumber: "777777"
  });
  assert.equal(invite.staffNumber, "777777");
  assert.equal(errorCode(() => registerWithInvite({
    inviteCode: code,
    username: "888888",
    displayName: "Wrong Number",
    password: "password-long-enough-1"
  })), "invite_staff_number_mismatch");
  assert.equal(getDb().prepare("SELECT uses FROM invites WHERE id = ?").get(invite.id).uses, 0);
  const user = registerWithInvite({
    inviteCode: code,
    username: "777777",
    displayName: "Bound Crew",
    password: "password-long-enough-1"
  });
  assert.equal(user.staff_number, "777777");
});

test("invitation email highlights the code and puts the referral at the end", () => {
  const text = buildInvitationEmailText({
    code: "CS-ABCD-EFGH",
    referralId: "9EB3588E",
    inviterName: "Operations admin",
    staffNumber: "123456"
  });
  const lines = text.split("\n");
  const codeIndex = lines.indexOf("CS-ABCD-EFGH");
  const ignoreIndex = lines.findIndex((line) => line.includes("ignore this email"));
  assert.equal(lines[codeIndex - 1], "Invitation code:");
  assert.ok(codeIndex < ignoreIndex);
  assert.equal(lines.at(-1), "You've been invited by referral 9EB3588E.");
  assert.equal(text.includes("Referral ID:"), false);
  assert.match(text, /staff number 123456/);
});

test("passwords need 8 characters, a letter, and a number", () => {
  assert.equal(validatePassword("abc12345"), "abc12345");
  assert.equal(errorCode(() => validatePassword("abc1234")), "password_too_short");
  assert.equal(errorCode(() => validatePassword("abcdefgh")), "password_needs_letter_and_number");
  assert.equal(errorCode(() => validatePassword("12345678")), "password_needs_letter_and_number");
});

test("invitation links point at the branded join route with the code and staff number", () => {
  const link = new URL(buildInvitationLink({ code: "CS-ABCD-EFGH", staffNumber: "123456" }));
  assert.equal(link.pathname, "/invite/CS-ABCD-EFGH");
  assert.equal(link.searchParams.get("staff"), "123456");
  assert.match(buildInvitationEmailText({ code: "CS-ABCD-EFGH" }), /\/invite\/CS-ABCD-EFGH/);
});

test("invitation email includes a matching HTML link and escapes inviter text", () => {
  const html = buildInvitationEmailHtml({
    code: "CS-ABCD-EFGH",
    inviterName: 'Ops <script>alert("x")</script>',
    staffNumber: "123456"
  });
  assert.match(html, /\/invite\/CS-ABCD-EFGH\?staff=123456/);
  assert.equal(html.includes("<script>"), false);
  assert.match(html, /&lt;script&gt;/);
  assert.equal(
    buildInvitationSubject({ inviterName: "Operations admin" }),
    "Operations admin invited you to CrewSouk"
  );
});

test("reset codes are unique and email links carry the code and username", () => {
  const admin = adminUser();
  const { code } = createInvite({ createdBy: admin.id, maxUses: 1, expiresInDays: 7 });
  const user = registerWithInvite({
    inviteCode: code,
    username: "777788",
    password: "password-long-enough-1"
  });
  const first = createPasswordReset({ userId: user.id, createdBy: admin.id });
  const second = createPasswordReset({ userId: user.id, createdBy: admin.id });
  assert.match(second.code, /^RST-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.notEqual(first.code, second.code);
  assert.ok(findValidPasswordResetCode({ userId: user.id, resetCode: second.code }));
  const link = new URL(buildPasswordResetLink({ code: second.code, username: "777788" }));
  assert.equal(link.pathname, `/reset/${second.code}`);
  assert.equal(link.searchParams.get("u"), "777788");
  const text = buildPasswordResetEmailText({ code: second.code, username: "777788" });
  assert.match(text, /Reset code:/);
  assert.ok(text.includes(second.code));
  const html = buildPasswordResetEmailHtml({ code: second.code, username: "777788" });
  assert.ok(html.includes(second.code));
  assert.match(html, /777788/);
});

test("registration does not require a display name", () => {
  const admin = adminUser();
  const { code } = createInvite({
    createdBy: admin.id,
    label: "No display name",
    maxUses: 1,
    expiresInDays: 7
  });
  const user = registerWithInvite({
    inviteCode: code,
    username: "999901",
    password: "password-long-enough-1"
  });
  assert.equal(user.display_name, "999901");
  assert.equal(user.staff_number, "999901");
});

test("database refuses accounts without a valid six-digit staff number", () => {
  const db = getDb();
  const insert = db.prepare(
    `INSERT INTO users
      (username, display_name, role, password_hash, active, created_at, staff_number, referral_id)
     VALUES (?, ?, 'crew', 'x', 1, ?, ?, ?)`
  );
  const before = db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
  assert.throws(() => insert.run("999998", "No Staff", nowIso(), null, "BADSTF01"), /staff_number_required/);
  assert.throws(() => insert.run("999999", "Bad Staff", nowIso(), "12AB56", "BADSTF02"), /staff_number_required/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users").get().n, before);
});

test("invitation codes create crew accounts and are consumed", () => {
  const admin = adminUser();
  const { code, invite } = createInvite({
    createdBy: admin.id,
    label: "Test referral",
    maxUses: 1,
    expiresInDays: 7
  });
  assert.match(code, /^CS-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const stored = getDb().prepare("SELECT code_hash, code_hint FROM invites WHERE id = ?").get(invite.id);
  assert.notEqual(stored.code_hash, code);
  assert.equal(stored.code_hint, code.slice(-4));
  const user = registerWithInvite({
    inviteCode: ` ${code.toLowerCase()} `,
    username: "111111",
    displayName: "New Crew",
    password: "correct horse battery 1"
  });
  assert.equal(user.role, "crew");
  assert.equal(user.username, "111111");
  assert.equal(user.staff_number, "111111");
  assert.match(user.referral_id, /^[A-Z2-9]{8}$/);
  assert.notEqual(user.referral_id, invite.referralId);
  assert.equal(user.referred_by_user_id, admin.id);
  assert.equal(verifyPassword("correct horse battery 1", user.password_hash), true);
  assert.equal(errorCode(() => registerWithInvite({
    inviteCode: code,
    username: "222222",
    displayName: "Another Crew",
    password: "another correct horse 1"
  })), "invite_exhausted");
  const reloaded = getDb().prepare("SELECT uses, max_uses FROM invites WHERE id = ?").get(invite.id);
  assert.equal(reloaded.uses, 1);
});

test("duplicate usernames are rejected without consuming an invitation", () => {
  const admin = adminUser();
  const { code, invite } = createInvite({
    createdBy: admin.id,
    label: "Duplicate test",
    maxUses: 2,
    expiresInDays: 7
  });
  registerWithInvite({
    inviteCode: code,
    username: "333333",
    displayName: "Duplicate One",
    password: "password-long-enough-1"
  });
  const usedBefore = getDb().prepare("SELECT uses FROM invites WHERE id = ?").get(invite.id).uses;
  assert.equal(errorCode(() => registerWithInvite({
    inviteCode: code,
    username: "333333",
    displayName: "Duplicate Two",
    password: "password-long-enough-1"
  })), "username_taken");
  assert.equal(getDb().prepare("SELECT uses FROM invites WHERE id = ?").get(invite.id).uses, usedBefore);
});

test("expired and revoked invitation codes are rejected", () => {
  const admin = adminUser();
  const expired = createInvite({ createdBy: admin.id, maxUses: 1, expiresInDays: 1 });
  getDb().prepare("UPDATE invites SET expires_at = ? WHERE id = ?").run("2000-01-01T00:00:00.000Z", expired.invite.id);
  assert.equal(errorCode(() => registerWithInvite({
    inviteCode: expired.code,
    username: "444444",
    displayName: "Expired User",
    password: "password-long-enough-1"
  })), "invite_expired");

  const revoked = createInvite({ createdBy: admin.id, maxUses: 1, expiresInDays: 7 });
  revokeInvite(revoked.invite.id, admin.id);
  assert.equal(errorCode(() => registerWithInvite({
    inviteCode: revoked.code,
    username: "555555",
    displayName: "Revoked User",
    password: "password-long-enough-1"
  })), "invite_revoked");
});

test("password reset codes are one-time, invalidate older codes, and clear sessions", () => {
  const admin = adminUser();
  const { code } = createInvite({ createdBy: admin.id, maxUses: 1, expiresInDays: 7 });
  const user = registerWithInvite({
    inviteCode: code,
    username: "666666",
    displayName: "Reset User",
    password: "initial password long 1"
  });
  const first = createPasswordReset({ userId: user.id, createdBy: admin.id });
  const second = createPasswordReset({ userId: user.id, createdBy: admin.id });
  assert.equal(errorCode(() => resetPasswordWithCode({
    username: "666666",
    resetCode: first.code,
    newPassword: "replacement password 1"
  })), "invalid_reset_code");

  getDb().prepare(
    "INSERT INTO sessions (id, user_id, csrf_token, expires_at, created_at) VALUES ('reset-session', ?, 'csrf', ?, ?)"
  ).run(user.id, new Date(Date.now() + 60_000).toISOString(), nowIso());
  resetPasswordWithCode({
    username: "666666",
    resetCode: second.code,
    newPassword: "replacement password 1"
  });
  const updated = getDb().prepare("SELECT * FROM users WHERE id = ?").get(user.id);
  assert.equal(verifyPassword("replacement password 1", updated.password_hash), true);
  assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?").get(user.id).n, 0);
  assert.equal(errorCode(() => resetPasswordWithCode({
    username: "666666",
    resetCode: second.code,
    newPassword: "another replacement password 1"
  })), "invalid_reset_code");
});

test("invitations track recipient, link opens, account creation and login", () => {
  const admin = adminUser();
  const { code, invite } = createInvite({
    createdBy: admin.id,
    label: "Tracked invite",
    invitedTo: "pilot@example.com",
    maxUses: 1,
    expiresInDays: 7
  });
  assert.equal(invite.invitedTo, "pilot@example.com");
  assert.equal(invite.opened, false);
  assert.equal(invite.openCount, 0);
  assert.equal(invite.accountCreated, false);
  assert.equal(invite.createdByStaffNumber, admin.staff_number);

  markInviteOpened(code);
  markInviteOpened(code);
  const opened = getInvite(invite.id);
  assert.equal(opened.opened, true);
  assert.equal(opened.openCount, 2);
  assert.ok(opened.openedAt);
  assert.ok(opened.lastOpenedAt >= opened.openedAt);

  const user = registerWithInvite({
    inviteCode: code,
    username: "555555",
    displayName: "Tracked Pilot",
    password: "initial password long 1"
  });
  assert.ok(user.id);
  const tracked = listInvites(200).find((item) => item.id === invite.id);
  assert.ok(tracked);
  assert.equal(tracked.accountCreated, true);
  assert.equal(tracked.accountLoggedIn, true);
  assert.equal(tracked.redemptions.length, 1);
  assert.equal(tracked.redemptions[0].username, "555555");
  assert.equal(tracked.redemptions[0].hasLoggedIn, true);
});
