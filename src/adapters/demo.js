import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { getDb } from "../db.js";
import { createSource, registerPersonalRoster } from "../ingest.js";
import { validateAndStoreImage } from "../media.js";

const demoDirectory = path.join(config.rootDir, "fixtures", "demo");

export async function replayDemoEvents(actorUserId) {
  const manifestPath = path.join(demoDirectory, "events.json");
  if (!fs.existsSync(manifestPath)) {
    throw Object.assign(new Error("demo_manifest_missing"), { code: "demo_manifest_missing" });
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const db = getDb();
  const results = [];
  for (const event of manifest.events || []) {
    let owner = null;
    if (event.ownerUsername) {
      owner = db.prepare("SELECT id FROM users WHERE lower(username) = ?").get(event.ownerUsername.toLowerCase());
      if (!owner) {
        results.push({ id: event.id, inserted: false, error: "owner_not_found" });
        continue;
      }
    }
    let media = null;
    if (event.file) {
      const filePath = path.join(demoDirectory, path.basename(event.file));
      if (!fs.existsSync(filePath)) {
        results.push({ id: event.id, inserted: false, error: "fixture_missing" });
        continue;
      }
      media = await validateAndStoreImage(fs.readFileSync(filePath));
    }
    const occurredAt = new Date(
      Date.now() - Math.max(0, Number(event.occurredMinutesAgo || 0)) * 60_000
    ).toISOString();
    const created = createSource({
      adapter: "demo",
      groupKey: "demo",
      groupName: "B777 FO swap shop (demo)",
      externalMessageId: event.id,
      senderKey: event.senderKey,
      senderLabel: event.senderLabel,
      occurredAt,
      quotedExternalId: event.quotedExternalId || null,
      caption: event.caption || "",
      media,
      mediaStatus: event.file ? "available" : "none",
      sourceKind: event.sourceKind || "market",
      ownerUserId: owner?.id || null
    });
    if (created.inserted && event.sourceKind === "personal" && owner) {
      registerPersonalRoster(created.sourceId, owner.id);
    }
    results.push({ id: event.id, sourceId: created.sourceId, inserted: created.inserted });
  }
  void actorUserId;
  return results;
}
