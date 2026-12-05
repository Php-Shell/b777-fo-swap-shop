import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "b777-webauthn-test-"));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "webauthn-test-secret";
process.env.APP_PUBLIC_URL = "https://crewsouk.app";
process.env.WEBAUTHN_RP_ID = "crewsouk.app";

const { initializeDatabase, getDb, nowIso, closeDb } = await import("../src/db.js");
const { webauthnLoginOptions } = await import("../src/webauthn.js");

initializeDatabase();

after(() => {
  try {
    closeDb();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

function createUser(username) {
  const db = getDb();
  return Number(
    db
      .prepare(
        "INSERT INTO users (username, display_name, role, password_hash, active, staff_number, created_at) VALUES (?, ?, 'crew', 'x', 1, ?, ?)"
      )
      .run(username, username, username, nowIso()).lastInsertRowid
  );
}

function addCredential(userId, credentialId, rpId) {
  getDb()
    .prepare(
      `INSERT INTO webauthn_credentials
        (user_id, credential_id, public_key, counter, transports_json, device_type, backed_up, rp_id, created_at)
       VALUES (?, ?, 'x', 0, '[]', 'multiDevice', 1, ?, ?)`
    )
    .run(userId, credentialId, rpId, nowIso());
}

function mockRequest(username) {
  return {
    body: username === undefined ? {} : { username },
    get: (name) => (String(name).toLowerCase() === "origin" ? "https://crewsouk.app" : "")
  };
}

function mockResponse() {
  const out = { json: null, cookies: [] };
  return {
    cookie: (name, value, options) => out.cookies.push({ name, value, options }),
    clearCookie: () => {},
    json: (value) => {
      out.json = value;
    },
    out
  };
}

async function runOptions(username) {
  const req = mockRequest(username);
  const res = mockResponse();
  let error = null;
  await webauthnLoginOptions(req, res, (value) => {
    error = value;
  });
  return { res, error };
}

test("username login only offers credentials saved for the current site address", async () => {
  const userId = createUser("510001");
  addCredential(userId, "cred-current", "crewsouk.app");
  addCredential(userId, "cred-foreign", "b777-fo-swap-shop.netlify.app");

  const { res, error } = await runOptions("510001");
  assert.equal(error, null);
  const ids = (res.out.json.allowCredentials || []).map((credential) => credential.id);
  assert.deepEqual(ids, ["cred-current"]);
});

test("a credential from an old address returns a clear wrong-origin error", async () => {
  const userId = createUser("510002");
  addCredential(userId, "cred-old", "b777-fo-swap-shop.netlify.app");

  const { error } = await runOptions("510002");
  assert.ok(error);
  assert.equal(error.code, "biometric_wrong_origin");
});

test("legacy credentials without a recorded address are re-registered on this site", async () => {
  const userId = createUser("510003");
  addCredential(userId, "cred-legacy", null);
  const { error } = await runOptions("510003");
  assert.ok(error);
  assert.equal(error.code, "biometric_wrong_origin");
});

test("usernameless login asks the device for any passkey for the site", async () => {
  const { res, error } = await runOptions(undefined);
  assert.equal(error, null);
  assert.equal(Array.isArray(res.out.json.allowCredentials), true);
  assert.equal(res.out.json.allowCredentials.length, 0);
  assert.equal(res.out.json.rpId, "crewsouk.app");
  const challenge = getDb()
    .prepare("SELECT user_id FROM webauthn_challenges ORDER BY created_at DESC, rowid DESC LIMIT 1")
    .get();
  assert.equal(challenge.user_id, 0);
});
