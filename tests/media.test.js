import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "b777-media-test-"));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "media-test-secret";

const sharp = (await import("sharp")).default;
const { closeDb } = await import("../src/db.js");
const { validateAndStoreImage } = await import("../src/media.js");

after(() => {
  try {
    closeDb();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("uploads are converted to WebP before deduplication", async () => {
  const png = await sharp({
    create: {
      width: 24,
      height: 16,
      channels: 3,
      background: { r: 20, g: 80, b: 160 }
    }
  })
    .png()
    .toBuffer();
  const first = await validateAndStoreImage(png);
  assert.match(first.path, /\.webp$/);
  assert.equal(first.mime, "image/webp");
  assert.equal(fs.existsSync(first.path), true);
  const second = await validateAndStoreImage(png);
  assert.equal(second.sha256, first.sha256);
  assert.equal(second.path, first.path);
});
