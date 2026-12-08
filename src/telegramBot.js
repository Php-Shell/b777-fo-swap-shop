import { getDb, nowIso } from "./db.js";
import { log } from "./logger.js";
import {
  answerTelegramCallback,
  downloadTelegramFile,
  editTelegramMessageText,
  getTelegramUpdates,
  isTelegramConfigured,
  sendTelegramMessageTo,
  telegramSettingsUrl,
  webAppUrl
} from "./telegram.js";
import {
  isAdminTelegramChat,
  linkChatToUser,
  unlinkTelegramChat,
  userForTelegramChat
} from "./telegramLinks.js";
import {
  getWhatsAppAdminState,
  runWhatsAppCommand,
  sweepMissedOffers
} from "./adapters/whatsapp/connector.js";
import { config } from "./config.js";
import {
  addDaysToDateKey,
  dubaiDateKey,
  isDutyVisible,
  minimumVisibleDutyDate
} from "./marketTime.js";
import { freezeStatus } from "./freeze.js";
import { validateAndStoreImage } from "./media.js";
import { createSource, registerPersonalRoster } from "./ingest.js";
import { postPersonalRosterToMarket } from "./telegramPosts.js";
import { listWatches, removeWatch, watchLabel } from "./watchlist.js";
import { evaluateOfferForUser } from "./pipeline/matching.js";
import {
  backKeyboard,
  rosterReminderConfirmationText,
  rosterReminderKeyboard,
  sendRosterReminderToAll
} from "./rosterReminders.js";

const OFFSET_KEY = "update_offset";
const lastCommandAt = new Map();
const sentReminderMessages = new Set();

function reply(chatId, text, options = {}) {
  return sendTelegramMessageTo(chatId, text, options);
}

function openWebButton() {
  return { text: "Open web app", url: webAppUrl("market") };
}

function settingsButton() {
  return { text: "Connect Telegram", url: telegramSettingsUrl() };
}

function telegramSettingsButton() {
  return { text: "Telegram settings", url: telegramSettingsUrl() };
}

export function mainMenuKeyboard(admin = false) {
  const rows = [
    [
      { text: "Preferences", callback_data: "prefs:show" },
      { text: "Alert mode", callback_data: "prefs:mode" },
      { text: "Quiet hours", callback_data: "prefs:quiet" }
    ],
    [
      { text: "My watches", callback_data: "watch:list" },
      { text: "Market recap", callback_data: "match:list" }
    ],
    [
      { text: "Help", callback_data: "help:show" },
      { text: "Commands", callback_data: "commands:show" }
    ],
    [openWebButton(), telegramSettingsButton()]
  ];
  if (admin) {
    rows.push([
      { text: "Status", callback_data: "admin:status" },
      { text: "Review", callback_data: "admin:review" },
      { text: "Stats", callback_data: "admin:stats" },
      { text: "QR", callback_data: "admin:qr" }
    ]);
    rows.push([
      { text: "Roster reminder", callback_data: "rosterreminder:confirm" },
      { text: "Sweep offers", callback_data: "admin:sweep" }
    ]);
  }
  return { inline_keyboard: rows };
}

function sweepResultText(result) {
  if (!result) {
    return "WhatsApp is not connected, the group is unavailable, or a sync is already running.";
  }
  const lines = [
    `Sweep complete. Checked ${result.checked} messages in the last ${result.lookbackHours}h.`,
    `Missing: ${result.missing}. Processed: ${result.inserted}. Media unavailable: ${result.mediaUnavailable}.`
  ];
  if (result.windowIncomplete) {
    lines.push("The fetch window did not reach the cutoff; raise WHATSAPP_SWEEP_LIMIT.");
  }
  if (result.missing) lines.push("", `Review: ${webAppUrl("review")}`);
  return lines.join("\n");
}

export function commandsText(admin = false) {
  const lines = [
    "CrewSouk commands",
    "",
    "/start <code> connect this chat to your account",
    "/stop disconnect this chat",
    "/preferences alert settings",
    "/mode instant, digest, or off",
    "/quiet HH:MM-HH:MM or off",
    "/mute pause alerts, /unmute resume",
    "/watches list and remove your watches",
    "/matches market recap: perfect and possible duties",
    "/commands show this list",
    "/help show help, /list same as help"
  ];
  if (admin) {
    lines.push(
      "",
      "Admin commands:",
      "/status /stats /review /qr",
      "/rosterreminder send a roster upload reminder to all users",
      "/sweep scan the last 72h for missed group offers"
    );
  }
  lines.push("", "You can do everything below with the buttons — no typing needed.");
  return lines.join("\n");
}

function watchesMenuText(db, userId) {
  const watches = listWatches(userId);
  if (!watches.length) {
    return [
      "You have no watches yet.",
      "",
      "Add a route, date range, safety pilot, or compensation watch from the Market filters, or open the web app."
    ].join("\n");
  }
  const lines = ["Your watches", ""];
  watches.forEach((watch, index) => lines.push(`${index + 1}. ${watchLabel(watch)}`));
  lines.push("", "Tap a watch below to remove it.");
  return lines.join("\n");
}

function watchesKeyboard(userId) {
  const rows = listWatches(userId).map((watch) => [
    {
      text: `Remove: ${watchLabel(watch).slice(0, 48)}`,
      callback_data: `watch:remove:${watch.id}`
    }
  ]);
  rows.push([{ text: "Add watch in web app", url: webAppUrl("market") }]);
  rows.push([{ text: "Back to menu", callback_data: "menu:main" }]);
  return { inline_keyboard: rows };
}

function userMatches(db, userId, now = new Date()) {
  const offers = db
    .prepare(
      `SELECT o.id, d.duty_code, d.route, d.start_date, d.end_date
       FROM offers o JOIN duties d ON d.id = o.duty_id
       WHERE o.status = 'active' AND o.intent = 'offered' AND d.start_date IS NOT NULL`
    )
    .all()
    .filter((offer) => isDutyVisible(offer.start_date, now));
  const fits = [];
  const possible = [];
  for (const offer of offers) {
    let evaluation;
    try {
      evaluation = evaluateOfferForUser(db, offer.id, userId);
    } catch {
      continue;
    }
    if (evaluation?.verdict === "fit") fits.push({ offer, evaluation });
    else if (evaluation?.verdict === "possible") possible.push({ offer, evaluation });
  }
  return { fits: fits.slice(0, 5), possible: possible.slice(0, 8) };
}

function matchesMenuText(db, userId) {
  const { fits, possible } = userMatches(db, userId);
  if (!fits.length && !possible.length) {
    return [
      "No active duties match your selected roster right now.",
      "",
      "Upload or select your roster, then use Market recap again later."
    ].join("\n");
  }
  const lines = [];
  const append = (title, items) => {
    if (!items.length) return;
    if (lines.length) lines.push("");
    lines.push(title, "");
    for (const { offer } of items) {
      const route = offer.duty_code || offer.route || "Duty";
      const dates =
        offer.start_date === offer.end_date
          ? offer.start_date
          : `${offer.start_date} – ${offer.end_date}`;
      lines.push(`• Offer #${offer.id} · ${route} · ${dates}`);
    }
  };
  append("Perfect fits", fits);
  append("Possible — check dates, roster, or flight type", possible);
  lines.push("", "Open the Market to compare and act.");
  return lines.join("\n");
}

function matchesKeyboard() {
  return {
    inline_keyboard: [
      [{ text: "Open Market", url: webAppUrl("market") }],
      [{ text: "Back to menu", callback_data: "menu:main" }]
    ]
  };
}

export function modeKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: "Instant", callback_data: "mode:instant" },
        { text: "Daily digest", callback_data: "mode:digest" },
        { text: "Off", callback_data: "mode:off" }
      ],
      [{ text: "Back to menu", callback_data: "menu:main" }]
    ]
  };
}

export function quietKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: "22:00–07:00", callback_data: "quiet:2207" },
        { text: "23:00–08:00", callback_data: "quiet:2308" }
      ],
      [
        { text: "00:00–08:00", callback_data: "quiet:0008" },
        { text: "Turn off", callback_data: "quiet:off" }
      ],
      [{ text: "Back to menu", callback_data: "menu:main" }]
    ]
  };
}

export function helpText(admin = false) {
  const lines = [
    "CrewSouk bot",
    "",
    "I can send match alerts, take private roster uploads, and help you post a swap.",
    "",
    "/start <code> connect this Telegram chat to your crew account",
    "/stop disconnect this chat",
    "/preferences show your alert settings",
    "/mute pause alerts",
    "/unmute resume alerts",
    "/mode choose instant, digest, or off",
    "/quiet choose quiet hours",
    "/watches list and remove your watches",
    "/matches market recap: perfect and possible duties",
    "/commands show every command",
    "/list show this list and buttons",
    "/help show this message"
  ];
  if (admin) {
    lines.push(
      "",
      "Admin commands:",
      "/status market and connector status",
      "/stats daily activity",
      "/review open Review & connection",
      "/qr request a fresh WhatsApp QR",
      "/rosterreminder send a roster upload reminder to all users",
      "/sweep scan the last 72h for missed group offers"
    );
  }
  lines.push("", "Send one roster image to add it to your private roster. Only you can see it.");
  lines.push("", "Use the buttons below — every action is one tap, no typing needed.");
  lines.push("", `Connect Telegram: ${telegramSettingsUrl()}`);
  return lines.join("\n");
}

function queueCounts(db) {
  const cutoff = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
  const rows = db
    .prepare(
      "SELECT state, COUNT(*) AS n FROM queue_jobs WHERE updated_at >= ? GROUP BY state"
    )
    .all(cutoff);
  const counts = { pending: 0, running: 0, failed: 0 };
  for (const row of rows) {
    if (row.state === "pending") counts.pending = row.n;
    else if (row.state === "running") counts.running = row.n;
    else if (row.state === "failed" || row.state === "dead") counts.failed += row.n;
  }
  return counts;
}

async function buildStatusText() {
  const db = getDb();
  const whatsapp = await getWhatsAppAdminState();
  const queue = queueCounts(db);
  const minDate = minimumVisibleDutyDate();
  const activeOffers = db
    .prepare(
      `SELECT COUNT(*) AS n FROM offers o
       JOIN sources s ON s.id = o.source_id
       LEFT JOIN duties d ON d.id = o.duty_id
       WHERE o.status = 'active' AND o.intent = 'offered' AND s.archived_at IS NULL
         AND d.start_date IS NOT NULL AND d.start_date >= ?`
    )
    .get(minDate).n;
  const reviewOffers = db
    .prepare(
      `SELECT COUNT(*) AS n FROM offers o JOIN sources s ON s.id = o.source_id
       WHERE o.status IN ('pending', 'needs_review') AND s.archived_at IS NULL
         AND (o.intent = 'offered' OR (o.intent = 'unclear' AND o.duty_id IS NOT NULL))`
    )
    .get().n;
  const reviewSources = db
    .prepare(
      `SELECT COUNT(*) AS n FROM sources s
       WHERE s.source_kind = 'market' AND s.archived_at IS NULL AND s.status IN ('needs_review', 'error')
         AND NOT EXISTS (
           SELECT 1 FROM offers o WHERE o.source_id = s.id AND o.status IN ('pending', 'needs_review')
         )`
    )
    .get().n;
  const freeze = freezeStatus(db);
  const freezeLabel = freeze.active
    ? "active until the roster publication"
    : freeze.publication
      ? "cleared by roster publication"
      : `not active (next ${new Date(freeze.nextStartAt).toLocaleDateString("en-GB", { timeZone: "Asia/Dubai" })})`;
  const lines = [
    "CrewSouk status",
    "",
    `WhatsApp: ${whatsapp.status}${whatsapp.possibleGap ? " (possible gap)" : ""}`,
    `Queue: ${queue.running} running, ${queue.pending} pending, ${queue.failed} failed`,
    `Active offers: ${activeOffers}`,
    `Awaiting review: ${reviewOffers + reviewSources}`,
    `Freeze: ${freezeLabel}`,
    "",
    `Open Review & connection: ${config.appPublicUrl}/#review`
  ];
  if (whatsapp.errorCode) lines.splice(3, 0, `Connector note: ${whatsapp.errorCode}`);
  return lines.join("\n");
}


export function statsKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: "Today", callback_data: "stats:today" },
        { text: "Yesterday", callback_data: "stats:yesterday" }
      ],
      [{ text: "Back to menu", callback_data: "menu:main" }]
    ]
  };
}

function dubaiDayBounds(day) {
  const start = new Date(`${day}T00:00:00+04:00`);
  const end = new Date(start.getTime() + 86_400_000);
  return { start: start.toISOString(), end: end.toISOString() };
}

function formatStatsDay(day, today) {
  const date = new Date(`${day}T12:00:00+04:00`);
  const weekday = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dubai",
    weekday: "long"
  }).format(date);
  const label = `${weekday}, ${day.split("-").reverse().join("/")}`;
  if (day === today) return `${label} (today)`;
  return `${label} (yesterday)`;
}

function buildStatsText(day) {
  const db = getDb();
  const today = dubaiDateKey();
  const { start, end } = dubaiDayBounds(day);
  const count = (sql, ...params) => db.prepare(sql).get(...params).n;
  const registrations = count(
    "SELECT COUNT(*) AS n FROM users WHERE created_at >= ? AND created_at < ?",
    start,
    end
  );
  const rosterUploads = count(
    "SELECT COUNT(*) AS n FROM personal_rosters WHERE created_at >= ? AND created_at < ?",
    start,
    end
  );
  const visitors = count(
    "SELECT COUNT(*) AS n FROM site_visitors WHERE day = ?",
    day
  );
  const pageViews = count(
    "SELECT COALESCE(SUM(count), 0) AS n FROM site_page_views WHERE day = ?",
    day
  );
  const duties = count(
    `SELECT COUNT(*) AS n FROM duties d JOIN sources s ON s.id = d.source_id
     WHERE s.adapter = 'whatsapp' AND d.created_at >= ? AND d.created_at < ?`,
    start,
    end
  );
  return [
    `CrewSouk stats — ${formatStatsDay(day, today)}`,
    "",
    `New registrations: ${registrations}`,
    `Private roster uploads: ${rosterUploads}`,
    `Visitors: ${visitors}`,
    `Page views: ${pageViews}`,
    `WhatsApp duties processed: ${duties}`
  ].join("\n");
}

async function sendStats(chatId, query = null, day = dubaiDateKey()) {
  const text = buildStatsText(day);
  if (query) await updateMenu(query, chatId, text, statsKeyboard());
  else await reply(chatId, text, { replyMarkup: statsKeyboard() });
}

function pickImageFile(message) {
  if (Array.isArray(message.photo) && message.photo.length) {
    const largest = message.photo[message.photo.length - 1];
    return { fileId: largest.file_id, fileSize: largest.file_size || null };
  }
  const doc = message.document;
  if (doc && typeof doc.mime_type === "string" && doc.mime_type.startsWith("image/")) {
    return { fileId: doc.file_id, fileSize: doc.file_size || null };
  }
  return null;
}

function isForwarded(message) {
  return Boolean(
    message.forward_origin ||
      message.forward_from ||
      message.forward_from_chat ||
      message.forward_date ||
      message.via_bot
  );
}

const IMAGE_ERROR_MESSAGES = {
  file_too_large: "That image is too large. Send a smaller screenshot.",
  invalid_file_signature: "That file is not a supported image.",
  unsupported_image_format: "Send a JPEG, PNG, or WebP image.",
  invalid_image: "That image could not be read. Try a clearer screenshot.",
  invalid_image_dimensions: "That image could not be read. Try a clearer screenshot.",
  image_pixel_limit: "That image has too many pixels. Send a smaller screenshot.",
  empty_file: "That image was empty. Please try again."
};

async function handleRosterUpload(message, chatId, isPrivate) {
  if (!isPrivate) {
    await reply(chatId, "Roster uploads are only accepted in a private chat.");
    return;
  }
  const user = userForTelegramChat(chatId);
  if (!user) {
    await reply(
      chatId,
      `Connect this chat to your account first. Open Settings → Telegram alerts in the web app, press Connect Telegram, then send /start <code>.\n${telegramSettingsUrl()}`
    );
    return;
  }
  if (isForwarded(message)) {
    await reply(chatId, "Please send the roster image directly from your gallery. Forwarded messages are not accepted.");
    return;
  }
  const media = pickImageFile(message);
  if (!media) {
    await reply(chatId, "Send one roster image as a photo or image file. Other file types are not accepted.");
    return;
  }
  if (media.fileSize && media.fileSize > config.maxUploadBytes) {
    await reply(chatId, "That image is too large. Send a smaller screenshot.");
    return;
  }
  const download = await downloadTelegramFile(media.fileId);
  if (!download.ok) {
    await reply(
      chatId,
      download.reason === "file_too_large"
        ? "That image is too large. Send a smaller screenshot."
        : "I could not download that image. Please try again."
    );
    return;
  }
  let stored;
  try {
    stored = await validateAndStoreImage(download.buffer);
  } catch (error) {
    await reply(chatId, IMAGE_ERROR_MESSAGES[error.code] || "That image could not be read. Try a clearer screenshot.");
    return;
  }
  const caption = String(message.caption || "").slice(0, 1200);
  const occurredAt = message.date ? new Date(message.date * 1000).toISOString() : nowIso();
  const created = createSource({
    adapter: "manual",
    groupKey: `personal:${user.id}`,
    groupName: "Private roster upload",
    externalMessageId: `telegram:${chatId}:${message.message_id}`,
    senderKey: `personal:${user.id}`,
    senderLabel: "Private roster",
    occurredAt,
    caption,
    media: stored,
    sourceKind: "personal",
    ownerUserId: user.id
  });
  if (created.inserted) {
    registerPersonalRoster(created.sourceId, user.id);
    await reply(
      chatId,
      "Roster received. I am reading it now and will reply when it is ready. Only you can see this roster."
    );
    log.info("telegram_roster_queued", { userId: user.id, sourceId: created.sourceId });
  } else {
    await reply(chatId, "I already have that roster image. No need to send it again.");
  }
}

async function updateMenu(query, chatId, text, replyMarkup) {
  if (query?.message?.message_id) {
    const edited = await editTelegramMessageText(
      chatId,
      query.message.message_id,
      text,
      { replyMarkup }
    );
    if (edited.ok) return;
  }
  await reply(chatId, text, { replyMarkup });
}

async function sendStatus(chatId, query = null) {
  const text = await buildStatusText();
  if (query) await updateMenu(query, chatId, text, mainMenuKeyboard(true));
  else await reply(chatId, text, { replyMarkup: mainMenuKeyboard(true) });
}

async function sendReview(chatId, query = null) {
  const text = `Review & connection: ${webAppUrl("review")}`;
  if (query) await updateMenu(query, chatId, text, mainMenuKeyboard(true));
  else await reply(chatId, text, { replyMarkup: mainMenuKeyboard(true) });
}

async function sendQr(chatId, query = null) {
  try {
    await runWhatsAppCommand("restart");
    const text = `WhatsApp connector restart requested. If the saved session cannot reconnect, a fresh QR will appear in Review & connection for 60 seconds:\n${webAppUrl("review")}\n\nThe QR is a login credential. Do not share it.`;
    if (query) await updateMenu(query, chatId, text, mainMenuKeyboard(true));
    else await reply(chatId, text, { replyMarkup: mainMenuKeyboard(true) });
  } catch (error) {
    await reply(chatId, `Could not restart the WhatsApp connector: ${error.code || "error"}.`);
  }
}

async function handleCallback(query) {
  const callbackId = query?.id;
  const message = query?.message;
  const chatId = String(message?.chat?.id || query?.from?.id || "");
  const isPrivate = message ? message.chat.type === "private" : true;
  const parts = String(query?.data || "").split(":");
  const [action, value] = parts;

  if (action === "stats") {
    if (!isPrivate) {
      await answerTelegramCallback(callbackId, "This action is only available in a private chat.");
      return;
    }
    if (!isAdminTelegramChat(chatId)) {
      await answerTelegramCallback(callbackId, "Admin only.");
      return;
    }
    const day = value === "yesterday" ? addDaysToDateKey(dubaiDateKey(), -1) : dubaiDateKey();
    await answerTelegramCallback(callbackId, value === "yesterday" ? "Yesterday" : "Today");
    await sendStats(chatId, query, day);
    return;
  }

  if (action === "post_market") {
    if (!isPrivate) {
      await answerTelegramCallback(callbackId, "This action is only available in a private chat.");
      return;
    }
    const user = userForTelegramChat(chatId);
    if (!user) {
      await answerTelegramCallback(callbackId, "Connect this chat to your account first.");
      return;
    }
    const result = postPersonalRosterToMarket({ userId: user.id, sourceId: value });
    if (!result.ok) {
      const messages = {
        source_not_found: "That roster could not be found.",
        not_owner: "That roster is not yours to post.",
        not_personal: "Only a private roster can be posted.",
        media_unavailable: "That image is no longer available. Send it again.",
        caption_required: "Add a caption describing the swap before posting.",
        no_duties: "No duties were found in that roster, so there is nothing to post.",
        already_posted: "Already posted to Market."
      };
      await answerTelegramCallback(callbackId, messages[result.error] || "Could not post that swap.");
      return;
    }
    await answerTelegramCallback(callbackId, "Posted to Market. Checking it now.");
    await reply(
      chatId,
      "Swap post queued. Normal OCR, review, and publish rules apply. I will reply when it is live or needs review."
    );
    log.info("telegram_market_post_queued", { userId: user.id, sourceId: result.marketSourceId });
    return;
  }

  if (!isPrivate) {
    await answerTelegramCallback(callbackId, "This action is only available in a private chat.");
    return;
  }

  if (action === "rosterreminder") {
    if (!isAdminTelegramChat(chatId)) {
      await answerTelegramCallback(callbackId, "Admin only.");
      return;
    }
    if (value === "confirm") {
      await answerTelegramCallback(callbackId, "Roster reminder");
      await updateMenu(
        query,
        chatId,
        rosterReminderConfirmationText(getDb()),
        rosterReminderKeyboard()
      );
      return;
    }
    if (value === "cancel") {
      await answerTelegramCallback(callbackId, "Cancelled");
      await updateMenu(
        query,
        chatId,
        "Roster reminder cancelled. No message was sent.",
        backKeyboard()
      );
      return;
    }
    if (value === "send") {
      const messageId = query?.message?.message_id || "";
      const key = `${chatId}:${messageId}`;
      if (sentReminderMessages.has(key)) {
        await answerTelegramCallback(callbackId, "Already sent.");
        return;
      }
      sentReminderMessages.add(key);
      await answerTelegramCallback(callbackId, "Sending…");
      const result = await sendRosterReminderToAll({
        actorUserId: userForTelegramChat(chatId)?.id || null
      });
      await updateMenu(
        query,
        chatId,
        [
          "Roster reminder sent.",
          "",
          `In-app notifications + push: ${result.appCount} of ${result.totalUsers}`,
          `Telegram messages: ${result.telegramCount}`
        ].join("\n"),
        backKeyboard()
      );
      return;
    }
    await answerTelegramCallback(callbackId, "Unknown roster reminder action.");
    return;
  }

  if (action === "menu" && value === "main") {
    const admin = isAdminTelegramChat(chatId);
    await answerTelegramCallback(callbackId, "Menu");
    await updateMenu(query, chatId, helpText(admin), mainMenuKeyboard(admin));
    return;
  }

  if (action === "help" || action === "commands") {
    const admin = isAdminTelegramChat(chatId);
    await answerTelegramCallback(callbackId, action === "help" ? "Help" : "Commands");
    const text = action === "help" ? helpText(admin) : commandsText(admin);
    await updateMenu(query, chatId, text, mainMenuKeyboard(admin));
    return;
  }

  if (action === "admin") {
    if (!isAdminTelegramChat(chatId)) {
      await answerTelegramCallback(callbackId, "Admin only.");
      return;
    }
    if (value === "status") {
      await answerTelegramCallback(callbackId, "Status");
      await sendStatus(chatId, query);
      return;
    }
    if (value === "review") {
      await answerTelegramCallback(callbackId, "Review");
      await sendReview(chatId, query);
      return;
    }
    if (value === "stats") {
      await answerTelegramCallback(callbackId, "Stats");
      await sendStats(chatId, query);
      return;
    }
    if (value === "qr") {
      await answerTelegramCallback(callbackId, "Restarting connector");
      await sendQr(chatId, query);
      return;
    }
    if (value === "sweep") {
      await answerTelegramCallback(callbackId, "Sweeping…");
      await reply(
        chatId,
        `Scanning the last ${config.whatsappSweepLookbackHours} hours of group messages…`
      );
      const result = await sweepMissedOffers({ notify: false, reason: "telegram" });
      await reply(chatId, sweepResultText(result), { replyMarkup: mainMenuKeyboard(true) });
      return;
    }
    await answerTelegramCallback(callbackId, "Unknown admin action.");
    return;
  }

  const user = userForTelegramChat(chatId);
  if (!user) {
    await answerTelegramCallback(callbackId, "Connect this chat first.");
    await updateMenu(
      query,
      chatId,
      `Connect this chat to your account first: ${telegramSettingsUrl()}`,
      { inline_keyboard: [[settingsButton()], [openWebButton()]] }
    );
    return;
  }
  const db = getDb();
  const link = db.prepare("SELECT * FROM telegram_links WHERE chat_id = ?").get(chatId);
  const admin = isAdminTelegramChat(chatId);

  if (action === "watch") {
    if (value === "remove") {
      const removed = removeWatch(user.id, Number(parts[2]));
      await answerTelegramCallback(callbackId, removed ? "Watch removed" : "Watch not found");
    } else {
      await answerTelegramCallback(callbackId, "Watches");
    }
    await updateMenu(query, chatId, watchesMenuText(db, user.id), watchesKeyboard(user.id));
    return;
  }

  if (action === "match") {
    await answerTelegramCallback(callbackId, "Matches");
    await updateMenu(query, chatId, matchesMenuText(db, user.id), matchesKeyboard());
    return;
  }

  if (action === "prefs") {
    if (value === "mode") {
      await answerTelegramCallback(callbackId, "Alert mode");
      await updateMenu(query, chatId, modeMenuText(link), modeKeyboard());
      return;
    }
    if (value === "quiet") {
      await answerTelegramCallback(callbackId, "Quiet hours");
      await updateMenu(query, chatId, quietMenuText(link), quietKeyboard());
      return;
    }
    await answerTelegramCallback(callbackId, "Preferences");
    await updateMenu(query, chatId, preferencesText(link), mainMenuKeyboard(admin));
    return;
  }

  if (action === "mode" && ["instant", "digest", "off"].includes(value)) {
    db.prepare("UPDATE telegram_links SET alerts_mode = ? WHERE chat_id = ?").run(value, chatId);
    const updated = db.prepare("SELECT * FROM telegram_links WHERE chat_id = ?").get(chatId);
    await answerTelegramCallback(callbackId, `Alerts: ${value}`);
    await updateMenu(query, chatId, preferencesText(updated), mainMenuKeyboard(admin));
    return;
  }

  if (action === "quiet") {
    const presets = {
      "2207": ["22:00", "07:00"],
      "2308": ["23:00", "08:00"],
      "0008": ["00:00", "08:00"]
    };
    if (value === "off") {
      db.prepare("UPDATE telegram_links SET quiet_start = NULL, quiet_end = NULL WHERE chat_id = ?").run(
        chatId
      );
      await answerTelegramCallback(callbackId, "Quiet hours off");
    } else if (presets[value]) {
      const [quietStart, quietEnd] = presets[value];
      db.prepare(
        "UPDATE telegram_links SET quiet_start = ?, quiet_end = ? WHERE chat_id = ?"
      ).run(quietStart, quietEnd, chatId);
      await answerTelegramCallback(callbackId, `Quiet: ${quietStart}–${quietEnd}`);
    } else {
      await answerTelegramCallback(callbackId, "Unknown quiet option.");
      return;
    }
    const updated = db.prepare("SELECT * FROM telegram_links WHERE chat_id = ?").get(chatId);
    await updateMenu(query, chatId, preferencesText(updated), mainMenuKeyboard(admin));
    return;
  }

  await answerTelegramCallback(callbackId, "Unknown action.");
}

function digestClock() {
  return `${String(config.telegramDigestHour).padStart(2, "0")}:00`;
}

function modeText(mode) {
  if (mode === "digest") {
    return `Alerts: daily digest. Matches are collected and sent at ${digestClock()} Dubai time.`;
  }
  if (mode === "off") {
    return "Alerts: off. Use /unmute to turn them back on.";
  }
  return "Alerts: instant. Matches arrive as they are published, except during quiet hours.";
}

function quietText(link) {
  if (!link.quiet_start || !link.quiet_end) {
    return "Quiet hours: off. Set your own with /quiet 22:00-07:00.";
  }
  return `Quiet hours: ${link.quiet_start}–${link.quiet_end} Dubai time. Change them with /quiet 22:00-07:00 or turn off with /quiet off.`;
}

export function modeMenuText(link) {
  return [
    "Choose how match alerts arrive",
    "",
    "Instant — as soon as a fit is published, except during quiet hours.",
    `Daily digest — one summary at ${digestClock()} Dubai time.`,
    "Off — pause all match alerts.",
    "",
    `Current: ${modeText(link.alerts_mode || "instant")}`
  ].join("\n");
}

export function quietMenuText(link) {
  return [
    "Quiet hours",
    "",
    "During quiet hours, instant alerts are collected and sent in the next digest.",
    "",
    quietText(link),
    "",
    "Choose a window below, or send /quiet 22:00-07:00 for a custom window."
  ].join("\n");
}

function preferencesText(link) {
  return [
    "Your alert settings",
    "",
    modeText(link.alerts_mode || "instant"),
    quietText(link),
    "",
    `Digest time: ${digestClock()} Dubai time.`,
    "",
    "Use the buttons below to change them."
  ].join("\n");
}

function readOffset() {
  const row = getDb()
    .prepare("SELECT value FROM telegram_bot_state WHERE key = ?")
    .get(OFFSET_KEY);
  return Number(row?.value || 0);
}

function saveOffset(offset) {
  getDb()
    .prepare(
      `INSERT INTO telegram_bot_state (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    )
    .run(OFFSET_KEY, String(offset));
}

async function handleUpdate(update) {
  if (update?.callback_query) {
    await handleCallback(update.callback_query);
    return;
  }
  const message = update?.message;
  if (!message?.chat) return;
  const chatId = String(message.chat.id);
  const isPrivate = message.chat.type === "private";
  const text = String(message.text || "").trim();
  const [rawCommand, ...args] = text ? text.split(/\s+/) : [""];
  const command = String(rawCommand || "").split("@")[0].toLowerCase();
  const username = message.from?.username || "";

  const hasImage = Array.isArray(message.photo) || message.document;
  if (!command.startsWith("/") && (hasImage || isForwarded(message))) {
    await handleRosterUpload(message, chatId, isPrivate);
    return;
  }

  if (command === "/stop") {
    if (!isPrivate) {
      await reply(chatId, "Telegram linking is private. Open a private chat with me.");
      return;
    }
    const removed = unlinkTelegramChat(chatId);
    await reply(
      chatId,
      removed ? "This chat is disconnected. You will no longer receive account alerts." : "This chat was not connected."
    );
    return;
  }

  if (["/help", "/list", "/commands", "/start"].includes(command)) {
    if (!isPrivate) {
      await reply(chatId, "Telegram linking is private. Open a private chat with me.");
      return;
    }
    if (command === "/help" || command === "/list" || command === "/commands") {
      const admin = isAdminTelegramChat(chatId);
      const text = command === "/commands" ? commandsText(admin) : helpText(admin);
      await reply(chatId, text, { replyMarkup: mainMenuKeyboard(admin) });
      return;
    }
    const code = args[0];
    const admin = isAdminTelegramChat(chatId);
    if (!code) {
      const linked = getDb()
        .prepare("SELECT telegram_username FROM telegram_links WHERE chat_id = ?")
        .get(chatId);
      if (linked) {
        await reply(
          chatId,
          `This chat is already connected${linked.telegram_username ? ` as @${linked.telegram_username}` : ""}. Use /stop to disconnect.`,
          { replyMarkup: mainMenuKeyboard(admin) }
        );
      } else {
        await reply(
          chatId,
          `Connect this chat to your account: open the web app, press Connect Telegram, then open the link here.\n${telegramSettingsUrl()}`,
          { replyMarkup: { inline_keyboard: [[settingsButton()], [openWebButton()]] } }
        );
      }
      return;
    }
    const result = linkChatToUser(chatId, code, username);
    if (result.ok) {
      await reply(
        chatId,
        "Connected to CrewSouk. This chat will receive the alerts enabled for your account. Use /stop to disconnect.",
        { replyMarkup: mainMenuKeyboard(isAdminTelegramChat(chatId)) }
      );
      log.info("telegram_chat_linked", { userId: result.userId });
      return;
    }
    const messages = {
      invalid_code: "That link code is invalid.",
      code_used: "That link code was already used.",
      code_expired: "That link code expired.",
      chat_already_linked: "This Telegram chat is already linked to another account.",
      admin_chat_mismatch: "Admin account links can only be completed in the configured admin chat.",
      admin_chat_reserved: "This chat is reserved for the admin account."
    };
    await reply(
      chatId,
      `${messages[result.error] || "Could not connect this chat."} Create a new link code in the web app:\n${telegramSettingsUrl()}`,
      { replyMarkup: { inline_keyboard: [[settingsButton()], [openWebButton()]] } }
    );
    return;
  }

  if (["/preferences", "/mute", "/unmute", "/mode", "/quiet"].includes(command)) {
    if (!isPrivate) {
      await reply(chatId, "Alert settings are only available in a private chat.");
      return;
    }
    const db = getDb();
    const link = db.prepare("SELECT * FROM telegram_links WHERE chat_id = ?").get(chatId);
    if (!link) {
      await reply(
        chatId,
        `Connect this chat to your account first: open the web app, press Connect Telegram, then open the link here.\n${telegramSettingsUrl()}`,
        { replyMarkup: { inline_keyboard: [[settingsButton()], [openWebButton()]] } }
      );
      return;
    }
    const admin = isAdminTelegramChat(chatId);
    if (command === "/mute") {
      db.prepare("UPDATE telegram_links SET alerts_mode = 'off' WHERE chat_id = ?").run(chatId);
      const updated = db.prepare("SELECT * FROM telegram_links WHERE chat_id = ?").get(chatId);
      await reply(chatId, preferencesText(updated), { replyMarkup: mainMenuKeyboard(admin) });
      return;
    }
    if (command === "/unmute") {
      db.prepare("UPDATE telegram_links SET alerts_mode = 'instant' WHERE chat_id = ?").run(chatId);
      const updated = db.prepare("SELECT * FROM telegram_links WHERE chat_id = ?").get(chatId);
      await reply(chatId, preferencesText(updated), { replyMarkup: mainMenuKeyboard(admin) });
      return;
    }
    if (command === "/mode") {
      const mode = String(args[0] || "").toLowerCase();
      if (!mode || !["instant", "digest", "off"].includes(mode)) {
        await reply(chatId, modeMenuText(link), { replyMarkup: modeKeyboard() });
        return;
      }
      db.prepare("UPDATE telegram_links SET alerts_mode = ? WHERE chat_id = ?").run(mode, chatId);
      const updated = db.prepare("SELECT * FROM telegram_links WHERE chat_id = ?").get(chatId);
      await reply(chatId, preferencesText(updated), { replyMarkup: mainMenuKeyboard(admin) });
      return;
    }
    if (command === "/quiet") {
      const value = String(args[0] || "").toLowerCase();
      if (!value) {
        await reply(chatId, quietMenuText(link), { replyMarkup: quietKeyboard() });
        return;
      }
      if (value === "off") {
        db.prepare(
          "UPDATE telegram_links SET quiet_start = NULL, quiet_end = NULL WHERE chat_id = ?"
        ).run(chatId);
        const updated = db.prepare("SELECT * FROM telegram_links WHERE chat_id = ?").get(chatId);
        await reply(chatId, preferencesText(updated), { replyMarkup: mainMenuKeyboard(admin) });
        return;
      }
      const match = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
      if (!match) {
        await reply(chatId, quietMenuText(link), { replyMarkup: quietKeyboard() });
        return;
      }
      const quietStart = `${match[1]}:${match[2]}`;
      const quietEnd = `${match[3]}:${match[4]}`;
      if (quietStart === quietEnd) {
        await reply(chatId, quietMenuText(link), { replyMarkup: quietKeyboard() });
        return;
      }
      db.prepare(
        "UPDATE telegram_links SET quiet_start = ?, quiet_end = ? WHERE chat_id = ?"
      ).run(quietStart, quietEnd, chatId);
      const updated = db.prepare("SELECT * FROM telegram_links WHERE chat_id = ?").get(chatId);
      await reply(chatId, preferencesText(updated), { replyMarkup: mainMenuKeyboard(admin) });
      return;
    }
    await reply(chatId, preferencesText(link), { replyMarkup: mainMenuKeyboard(admin) });
    return;
  }

  if (["/watches", "/matches"].includes(command)) {
    if (!isPrivate) {
      await reply(chatId, "Watches and matches are only available in a private chat.");
      return;
    }
    const user = userForTelegramChat(chatId);
    if (!user) {
      await reply(
        chatId,
        `Connect this chat to your account first: open the web app, press Connect Telegram, then open the link here.\n${telegramSettingsUrl()}`,
        { replyMarkup: { inline_keyboard: [[settingsButton()], [openWebButton()]] } }
      );
      return;
    }
    const db = getDb();
    if (command === "/watches") {
      await reply(chatId, watchesMenuText(db, user.id), { replyMarkup: watchesKeyboard(user.id) });
    } else {
      await reply(chatId, matchesMenuText(db, user.id), { replyMarkup: matchesKeyboard() });
    }
    return;
  }

  if (command === "/sweep") {
    if (!isPrivate) {
      await reply(chatId, "Admin commands are only available in a private admin chat.");
      return;
    }
    if (!isAdminTelegramChat(chatId)) {
      await reply(chatId, "That command is only available in the admin chat.");
      return;
    }
    await reply(
      chatId,
      `Scanning the last ${config.whatsappSweepLookbackHours} hours of group messages…`
    );
    const result = await sweepMissedOffers({ notify: false, reason: "telegram" });
    await reply(chatId, sweepResultText(result));
    return;
  }

  if (command === "/rosterreminder") {
    if (!isPrivate) {
      await reply(chatId, "Admin commands are only available in a private admin chat.");
      return;
    }
    if (!isAdminTelegramChat(chatId)) {
      await reply(chatId, "That command is only available in the admin chat.");
      return;
    }
    await reply(chatId, rosterReminderConfirmationText(getDb()), {
      replyMarkup: rosterReminderKeyboard()
    });
    return;
  }

  if (["/status", "/stats", "/review", "/qr"].includes(command)) {
    if (!isPrivate) {
      await reply(chatId, "Admin commands are only available in a private admin chat.");
      return;
    }
    if (!isAdminTelegramChat(chatId)) {
      await reply(chatId, "That command is only available in the admin chat.");
      return;
    }
    if (command === "/status") {
      await sendStatus(chatId);
      return;
    }
    if (command === "/stats") {
      await sendStats(chatId);
      return;
    }
    if (command === "/review") {
      await sendReview(chatId);
      return;
    }
    await sendQr(chatId);
    return;
  }

  if (isPrivate) {
    await reply(chatId, "Unknown command. Use /help.");
  }
}

export async function startTelegramBot() {
  if (!isTelegramConfigured()) return;
  let offset = readOffset();
  log.info("telegram_bot_started", { offset });
  while (true) {
    try {
      const data = await getTelegramUpdates(offset);
      if (!data?.ok) {
        await new Promise((resolve) => setTimeout(resolve, 10_000));
        continue;
      }
      for (const update of data.result || []) {
        offset = Math.max(offset, Number(update.update_id) + 1);
        saveOffset(offset);
        const now = Date.now();
        const chatId = String(
          update?.message?.chat?.id ||
            update?.callback_query?.message?.chat?.id ||
            update?.callback_query?.from?.id ||
            ""
        );
        if (chatId) {
          const previous = lastCommandAt.get(chatId) || 0;
          if (now - previous < 500) continue;
          lastCommandAt.set(chatId, now);
        }
        await handleUpdate(update);
      }
    } catch (error) {
      log.warn("telegram_bot_poll_failed", { code: error.code || error.name });
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
  }
}
