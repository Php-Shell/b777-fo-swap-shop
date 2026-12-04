# B777 FO Swap Market — Feature Ideas

Private, invitation-only duty-swap market for a B777 first-officer crew group.
Keep every idea inside the product rules: privacy first, no CDN, no third-party
analytics, local OCR, reversible actions, no confirmation dialogs.

## Top picks

1. **Web Push notifications (PWA)** — Medium
   Matches, expiries, review outcomes, and swap status without the app open.
   VAPID keys on the VPS, a push handler in the existing service worker, per-type
   preferences. No CDN and no third-party analytics.

2. **“Best matches for me” + saved filters** — Small
   A Market tab ranked by the existing matcher, remembered continent/date/sort
   filters, and a “new since last visit” marker.

3. **Swap request tracker** — Large
   From an offer: Interested → Agreed → Roster updated → Swapped. Masked
   handshake only, mutual confirmation, full audit, reversible via
   “Revert last action”.

## Roster intelligence

- **Month calendar view** with offerability flags and conflict detection (S)
- **What-if simulator**: hide a duty temporarily and see which offers become fits (M)
- **Roster diff since last upload** + coverage tracker (“covers Dec–Feb”) (M)
- **Paste/import a text roster** alongside images (M)

## Market UX

- Deadline countdown + “expires in Xh” on cards (S) — Done
- Offer detail page with duty, wanted, compensation, conditions (S) — Done
- **Privacy-safe share card** (masked text/image) for sharing outside the app (M) — Done
- Watchlist for routes/dates, with alerts routed into the existing
  Telegram/digest system (M) — Done

## PWA / platform

- App icon badge for pending actions + home-screen shortcuts
  (Market, Roster, Post) (S)
- Offline read-only Market and background-sync roster uploads (M)
- Timezone-aware duty times and a “local base” display toggle (S)
- **Light/dark theme toggle** with system default and persisted choice (S) — Done

## Trust & admin

- Verified crew badge on offers (no staff number exposed) (S)
- Admin audit-log viewer with one-tap revert (M)
- Bulk review actions and keyboard shortcuts (M)
- Data export: duties/offers as JSON + ICS calendar; full account delete (M)
- **Offer owners can edit and delete their own Market posts** with server-enforced ownership (M) — Done
- **Visitors + page views counter on admin stats** (S) — Done
  First-party, aggregate-only. Hash IP + user agent with a daily rotating salt;
  store no raw IP and no cross-day identity.

## Accessibility polish

- Keyboard nav + visible focus across calendar/cards (S)
- Screen-reader labels for coloured duty dots and chips (S)
- High-contrast and reduced-motion modes (S) — Done

## Notes

- Effort: S = small, M = medium, L = large.
- Market UX batch complete: countdown, detail modal, share card, watchlist alerts.
