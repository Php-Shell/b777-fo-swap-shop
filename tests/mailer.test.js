import test from "node:test";
import assert from "node:assert/strict";
import { buildTrialEndedEmailHtml, buildTrialEndedEmailText } from "../src/mailer.js";

test("trial email uses AED only and highlights yearly with 4 months free", () => {
  const text = buildTrialEndedEmailText({ staffNumber: "123456", lockedCount: 3 });
  assert.ok(!/[€]|EUR/.test(text));
  assert.ok(text.indexOf("Yearly membership") < text.indexOf("Monthly membership"));
  assert.match(text, /4 months free/);
  assert.match(text, /AED [\d.]+ \/ year/);
  const html = buildTrialEndedEmailHtml({ staffNumber: "123456", lockedCount: 3 });
  assert.ok(!/[€]|EUR/.test(html));
  assert.ok(html.indexOf("4 months free") < html.indexOf("Prefer monthly"));
  assert.match(html, /AED [\d.]+.*\/ year/);
});
