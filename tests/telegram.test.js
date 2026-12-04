import test from "node:test";
import assert from "node:assert/strict";
import { buildExpiryTelegramText, buildMatchTelegramText, buildDigestTelegramText, deliveryMode } from "../src/matchAlerts.js";
import {
  buildMarketPostResultTelegramText,
  buildPersonalRosterCompleteTelegramText
} from "../src/telegram.js";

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

test("roster completion messages report duty count and never claim free days", () => {
  const text = buildPersonalRosterCompleteTelegramText({ duties: 3, needsReview: false });
  assert.match(text, /Found 3 duties/);
  assert.match(text, /#roster/);
  assert.match(text, /not treated as free days/);
});

test("unreadable roster messages direct the user to fix it in the app", () => {
  const text = buildPersonalRosterCompleteTelegramText({ duties: 0, needsReview: true });
  assert.match(text, /could not read the roster/i);
  assert.match(text, /#roster/);
});

test("published market post messages point to Market and never promise approval", () => {
  const text = buildMarketPostResultTelegramText({ published: true, activeOffers: 1, sourceId: 7 });
  assert.match(text, /live in Market/);
  assert.match(text, /Source: #7/);
  assert.match(text, /#market/);
});

test("review market post messages explain the admin check", () => {
  const text = buildMarketPostResultTelegramText({ published: false, activeOffers: 0, sourceId: 8 });
  assert.match(text, /needs review/);
  assert.match(text, /admin will check/);
});

test("digest lists matches with routes, dates, and a Market link", () => {
  const text = buildDigestTelegramText([
    { route: "BCN", start_date: "2027-01-12", end_date: "2027-01-14", kind: "new" },
    { route: "045", start_date: "2027-01-20", end_date: "2027-01-20", kind: "expiry" }
  ]);
  assert.match(text, /Your swap matches/);
  assert.match(text, /BCN · 12 Jan 2027 – 14 Jan 2027/);
  assert.match(text, /Expiring · 045/);
  assert.match(text, /#market/);
  assert.equal(text.includes("123456"), false);
});

test("delivery mode honours off, digest, and quiet hours", () => {
  const midday = new Date("2026-12-04T08:00:00.000Z"); // 12:00 Dubai
  const night = new Date("2026-12-04T19:00:00.000Z"); // 23:00 Dubai
  assert.equal(deliveryMode({ alerts_mode: "off" }, midday), "off");
  assert.equal(deliveryMode({ alerts_mode: "digest" }, midday), "digest");
  assert.equal(
    deliveryMode({ alerts_mode: "instant", quiet_start: "22:00", quiet_end: "07:00" }, midday),
    "instant"
  );
  assert.equal(
    deliveryMode({ alerts_mode: "instant", quiet_start: "22:00", quiet_end: "07:00" }, night),
    "digest"
  );
});
