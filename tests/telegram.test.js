import test from "node:test";
import assert from "node:assert/strict";
import { buildExpiryTelegramText, buildMatchTelegramText } from "../src/matchAlerts.js";

const offer = {
  route: "BCN",
  duty_code: "045",
  start_date: "2027-01-12",
  end_date: "2027-01-14"
};

test("match Telegram messages include the route, dates and Market link", () => {
  const text = buildMatchTelegramText(offer);
  assert.match(text, /Route: BCN/);
  assert.match(text, /12 Jan 2027 – 14 Jan 2027/);
  assert.match(text, /#market/);
  assert.equal(text.includes("123456"), false);
});

test("expiry Telegram messages explain the 24-hour Market cutoff", () => {
  const text = buildExpiryTelegramText(offer);
  assert.match(text, /expires soon/i);
  assert.match(text, /24 hours before the duty/);
  assert.match(text, /#market/);
});
