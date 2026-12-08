import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "b777-telegram-menus-"));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "telegram-menus-secret";
process.env.TELEGRAM_BOT_TOKEN = "test-token";
process.env.TELEGRAM_CHAT_ID = "2010594025";

const {
  commandsText,
  helpText,
  mainMenuKeyboard,
  modeKeyboard,
  modeMenuText,
  quietKeyboard,
  quietMenuText,
  statsKeyboard
} = await import("../src/telegramBot.js");

after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

function callbacks(keyboard) {
  return (keyboard.inline_keyboard || []).flat().map((button) => button.callback_data).filter(Boolean);
}

test("normal users never see admin commands in the bot list", () => {
  const crew = helpText(false);
  assert.equal(crew.includes("Admin commands"), false);
  assert.equal(crew.includes("/status"), false);
  assert.equal(crew.includes("/stats"), false);
  assert.equal(crew.includes("/review"), false);
  assert.equal(crew.includes("/qr"), false);
  assert.match(crew, /\/preferences/);
  assert.equal(crew.includes("/sweep"), false);
  assert.match(crew, /focus=telegram/);
});

test("admins see admin commands and buttons", () => {
  const admin = helpText(true);
  assert.match(admin, /Admin commands/);
  assert.match(admin, /\/status/);
  assert.match(admin, /\/stats/);
  assert.match(admin, /\/sweep/);
  assert.match(commandsText(true), /\/sweep/);
  const callbacksList = callbacks(mainMenuKeyboard(true));
  assert.ok(callbacksList.includes("admin:status"));
  assert.ok(callbacksList.includes("admin:review"));
  assert.ok(callbacksList.includes("admin:stats"));
  assert.ok(callbacksList.includes("admin:qr"));
  assert.ok(callbacksList.includes("admin:sweep"));
});

test("normal menu has preferences and web app but no admin buttons", () => {
  const crewKeyboard = mainMenuKeyboard(false);
  const callbackList = callbacks(crewKeyboard);
  assert.equal(callbackList.some((data) => data.startsWith("admin:")), false);
  assert.ok(callbackList.includes("prefs:mode"));
  assert.ok(callbackList.includes("prefs:quiet"));
  const urls = (crewKeyboard.inline_keyboard || []).flat().map((button) => button.url).filter(Boolean);
  assert.ok(urls.some((url) => url.includes("#market")));
});

test("main menu exposes button-only flows for watches, matches, help, and commands", () => {
  const callbackList = callbacks(mainMenuKeyboard(false));
  for (const value of ["watch:list", "match:list", "help:show", "commands:show"]) {
    assert.ok(callbackList.includes(value), value);
  }
  const commands = commandsText(false);
  assert.match(commands, /\/commands/);
  assert.match(commands, /\/watches/);
  assert.match(commands, /\/matches/);
  assert.equal(commands.includes("/stats"), false);
  assert.match(commandsText(true), /\/stats/);
});

test("every submenu includes a way back to the main menu", () => {
  for (const keyboard of [modeKeyboard(), quietKeyboard(), statsKeyboard()]) {
    assert.ok(callbacks(keyboard).includes("menu:main"));
  }
});

test("stats menu exposes today, yesterday, and back", () => {
  assert.deepEqual(callbacks(statsKeyboard()).sort(), [
    "menu:main",
    "stats:today",
    "stats:yesterday"
  ]);
});

test("mode and quiet menus expose one-tap choices", () => {
  assert.deepEqual(callbacks(modeKeyboard()).sort(), [
    "menu:main",
    "mode:digest",
    "mode:instant",
    "mode:off"
  ]);
  const quietCallbacks = callbacks(quietKeyboard());
  for (const value of ["quiet:2207", "quiet:2308", "quiet:0008", "quiet:off"]) {
    assert.ok(quietCallbacks.includes(value));
  }
  assert.match(modeMenuText({ alerts_mode: "digest" }), /Daily digest/);
  assert.match(quietMenuText({ quiet_start: "22:00", quiet_end: "07:00" }), /22:00–07:00/);
});
