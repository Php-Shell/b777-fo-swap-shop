# Telegram Bot Plan

## Status
- Phase 1 complete and live: bot foundation, account linking, `/start`, `/stop`, `/help`.
- Phase 2 complete: personal match alerts and 48-hour expiry alerts for linked users.
- Phase 3 complete: admin `/status`, `/review`, `/qr` with `isAdminTelegramChat` guards and tests.
- Phase 4 complete: private roster upload from Telegram with acknowledgment and completion notices.
- Phase 5 complete: captioned images stay private first, then a "Post to Market" button creates a market source under normal review rules.
- Phase 6 complete: instant alerts by default, 22:00–07:00 Dubai quiet hours, `/mute`, `/unmute`, `/mode`, `/quiet`, `/preferences`, an 08:00 Dubai digest, one-tap mode/quiet menus, an Open web app button, a Telegram-settings deep link, and admin buttons hidden from crew.

## Goal
Turn the existing Telegram bot from an admin-only outbound alert channel into an optional, linked, role-aware bot for admins and crew, without moving market data out of the app or weakening the privacy rules.

## Principles
- Opt-in only. A Telegram chat receives account alerts only after a one-time link code is redeemed from Settings.
- One Telegram chat links to one account. A user can move their link to a new chat, but one chat cannot follow two accounts.
- Private chats only for linking and account data. Group chats are rejected for account commands.
- Admin commands are limited to the configured admin chat or a linked admin account.
- No private roster images, full staff numbers for unverified viewers, or unmasked personal data in Telegram.
- The web app remains the source of truth and the place where review decisions are made.
- Every automated alert must be deduplicated and rate-limited.

## Current state
- Outbound Telegram alerts already send review-needed and WhatsApp connection-failure messages to the configured admin chat.
- Email alerts continue to `ALERT_EMAIL`.
- Browser notifications are local to an open app and are admin-only.
- The bot token and admin chat ID are stored in the VPS environment.

## Architecture
- `src/telegram.js`: Bot API transport, message builders, bot identity lookup.
- `src/telegramBot.js`: long-polling worker, command router, link and unlink commands.
- `src/telegramLinks.js`: link-code creation, status lookup, chat/user linking, revocation.
- `src/worker.js`: starts the Telegram polling loop beside the WhatsApp and OCR loops.
- `public/js/telegram.js`: Settings card, connect/disconnect flow, link-status polling.
- SQLite tables: `telegram_links`, `telegram_link_codes`, `telegram_bot_state`, and later `telegram_match_alerts`.

## Phases

### Phase 1: Bot foundation and account linking
Acceptance:
- Settings has a Telegram alerts card for every user.
- Connect Telegram creates a short-lived one-time code and opens `https://t.me/<bot>?start=<code>`.
- The bot accepts `/start <code>` only in a private chat, links the chat to the account, and replies with confirmation.
- `/stop` unlinks the chat. Settings shows connected username and a Disconnect action.
- `/help` lists the available commands.
- The bot polling offset survives worker restarts.
- Existing admin review and connection alerts still work.

### Phase 2: Personal match and expiry alerts
- Compute newly published offers against each linked user’s selected outgoing duty with the existing matcher.
- Send one Telegram message per user and offer when the verdict is a fit.
- Send an expiry warning when a matched offer is within 48 hours of its 24-hour cutoff.
- Deduplicate in `telegram_match_alerts`.
- Add per-user preferences: instant, daily digest, or off.

### Phase 3: Admin commands
- `/status`: WhatsApp state, queue depth, active offers, awaiting review, possible gaps.
- `/review`: link to Review & connection.
- `/qr`: request a fresh WhatsApp QR only in the private admin chat, with a short expiry and warning that the QR is a login credential.
- Optional `/catchup` and `/reprocess` with strict admin checks, clear confirmation text, and audit entries.

### Phase 4: Private roster upload from Telegram
- A linked user can send one roster image, optionally with a caption.
- The bot downloads the file through the Telegram API into the private source pipeline for that user only.
- The user gets an acknowledgment, then a completion message when OCR finishes.
- Files are deleted under the existing media retention policy.
- Group chats, forwarded bot messages, and non-image files are rejected.

### Phase 5: Post a swap from Telegram
- A linked user can send an image and caption to create a market source.
- The image is always stored as a private roster first; the completion message offers a "Post to Market" button only for a parsed, captioned image.
- The linked staff number is attached as a candidate, but normal OCR, uncertainty, review, and publish rules still apply.
- The bot replies with “received” and later with “published” or “needs review”.
- No automatic approval from Telegram.

### Phase 6: Digest and quiet hours
- Daily morning summary for users who choose digest mode.
- Quiet hours suppress instant match alerts and collect them into the next digest.
- `/mute`, `/unmute`, and `/preferences` commands.

## Security and privacy
- Link codes: 10-minute expiry, single use, hashed at rest, private chat only.
- Link table: one active chat per user and one user per chat.
- Admin chat allowlist from `TELEGRAM_CHAT_ID`; linked admins can also be recognised by role.
- Rate-limit commands per chat and per user.
- Never send unmasked staff numbers to unverified users.
- Never send roster images back through Telegram.
- `/stop` immediately revokes delivery; unlinking deletes the chat mapping.
- Log commands and link events without logging tokens or message bodies.

## Test checklist per phase
- Link with a valid code.
- Reject an expired code and a reused code.
- Reject linking a chat that is already tied to another account.
- Move a user from one chat to another.
- `/stop` stops delivery.
- Restart the worker and confirm the polling offset does not replay old commands.
- Confirm group chats are rejected.
- Confirm existing admin alerts still arrive.
- Confirm non-admin accounts cannot run admin commands.

## Open decisions
- Final bot username and public wording.
- Whether the same bot serves admins and crew or two separate bots.
- ~~Whether crew alerts are instant by default or digest by default.~~ Resolved: instant by default.
- ~~Whether `/qr` may send the QR image or should always link to the admin UI.~~ Resolved: `/qr` restarts the connector and links to the admin UI; the QR is never sent through Telegram.
- Quiet hours default resolved: 22:00–07:00 Dubai, user-changeable with `/quiet`.
- Digest time resolved: 08:00 Dubai.
