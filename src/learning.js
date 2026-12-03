import { nowIso } from "./db.js";

export function feedbackSignature({ layout = "unknown", duty = {}, caption = "" }) {
  const text = String(caption || "")
    .replace(/\b\d{6}\b/g, "{staff}")
    .replace(/\b\d{1,2}\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/gi, "{date}")
    .replace(/\b[A-Z]{3}\b/g, "{route}")
    .replace(/\b\d{1,4}\b/g, "{n}")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .slice(0, 160);
  return [layout, duty.category || "unknown", duty.route ? "{route}" : "-", text].join("|");
}

export function recordReviewFeedback(db, { signature, decision, sourceId = null, offerId = null }) {
  db.prepare(
    "INSERT INTO review_feedback (signature, decision, source_id, offer_id, created_at) VALUES (?, ?, ?, ?, ?)"
  ).run(signature, decision, sourceId, offerId, nowIso());
}

export function isTrustedSignature(db, signature, threshold = 2) {
  const row = db
    .prepare(
      `SELECT
         SUM(CASE WHEN decision = 'approve' THEN 1 ELSE 0 END) AS approvals,
         SUM(CASE WHEN decision = 'reject' THEN 1 ELSE 0 END) AS rejections
       FROM review_feedback WHERE signature = ?`
    )
    .get(signature);
  const approvals = row?.approvals || 0;
  const rejections = row?.rejections || 0;
  return approvals >= threshold && approvals > rejections * 2;
}
