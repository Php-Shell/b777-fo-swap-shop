import test from "node:test";
import assert from "node:assert/strict";
import { isPublicEvent } from "../src/sse.js";

test("crew event stream sees market events but not review or admin events", () => {
  assert.equal(isPublicEvent({ type: "offer_approved" }), true);
  assert.equal(isPublicEvent({ type: "offer_created", payload: { status: "active" } }), true);
  assert.equal(isPublicEvent({ type: "offer_created", payload: { status: "needs_review" } }), false);
  assert.equal(isPublicEvent({ type: "source_needs_review" }), false);
  assert.equal(isPublicEvent({ type: "job_dead" }), false);
  assert.equal(isPublicEvent({ type: "settings_updated" }), false);
  assert.equal(isPublicEvent({ type: "whatsapp_state_changed" }), false);
  assert.equal(isPublicEvent({ type: "late_staff_id_attached" }), true);
  assert.equal(isPublicEvent({ type: "outdated_offers_expired" }), true);
});
