# CrewSouk — Swap Chains (two bilateral swaps)

> Focused reference for the **Chains** feature. For the full system, see
> `docs/ARCHITECTURE.md`.
>
> - Live workspaces: the React app's **Chains tab** is visible to all signed-in
>   crew (search, glass plan cards, double-rope, route map, copy, ask, progress),
>   and the classic workspace remains at `/app/#chains`.
> - Chains is a membership feature like Market; the API returns
>   `subscription_required` (402) when billing access is locked, and the React
>   tab explains that instead of failing silently.
> - Product contract: CrewSouk finds a route to a target duty through **two
>   separate bilateral swaps** on the company platform.
> - CrewSouk can show interest, assess known constraints, and track
>   pilot-reported progress.
> - CrewSouk **cannot** approve either swap, reserve the target, guarantee that
>   an acquired duty can be swapped again, or undo swap 1 if swap 2 fails.

## 1. The model: two ownership transitions

Swaps are pairwise. A chain is therefore **two swaps with you (the signed-in
pilot) as the pivot**. Roles are never expressed as A/B/C in the UI or copy.

| State | You hold | P1 holds | P2 holds |
| --- | --- | --- | --- |
| Before either swap | Original A | Bridge M | Target T |
| After swap 1 (you ↔ P1) | M | A | T |
| After swap 2 (you ↔ P2) | T | A | M |

- **Swap 1** — you ↔ P1: you give A, you receive the **bridge** M.
- **Swap 2** — you ↔ P2: you give the bridge M, you receive the **target** T.
- The middle row is a real outcome. The most important sentence on the card is:
  **“If swap 2 fails, you keep M.”** M is called the **bridge**, never
  “temporary”.
- Internally the old cycle search is kept as a candidate generator: the
  historical `C` is the **bridge holder**, historical `B` is the **target
  holder**. Only the persistence layer still uses `B`/`C` keys.

## 2. Search

Entry point: anchor on one or more selected roster duties ("What I'll give")
and a goal ("What I want"). The duty picker mirrors the calendar's offered
flight duties: it refreshes when the tab is entered or focused, ignores
non-flight/incomplete/archived rows, and stays in sync with calendar edits.
Manual date edits and splits/merges mark dates as authoritative so stale OCR
lead-in dates cannot move a duty on the calendar, split parts inherit the
parent's offering state, and merged trips keep the combined dates and
offering state. Manual corrections clear the extraction-uncertain flag.

A parse that brings up `MEX`, `EWR`, `KTI`, or `CRK` alone is flagged for
review instead of being trusted as a solo destination: MEX is
`BCN–MEX–BCN–DXB`, EWR is `ATH–EWR–ATH–DXB`, KTI is `SIN–KTI–SIN–DXB`, and
CRK is `CEB–CRK–CEB–DXB`. The duty becomes uncertain with that full-route
reason and the parse warning is shown in the roster review card and the admin
review queue; complete multi-sector routes are not flagged.

On the Market page, admins see **View screenshot** and **Edit offer** on every
offer card and detail modal. View screenshot shows the source image with the
read-area highlight plus the extracted fields; Edit offer loads the admin offer
editor (dates, code, route, category, staff ID, times, wanted text, conditions)
and saves through the admin offer endpoint. Both controls are hidden from
non-admin users.

- **Duty instances, not routes** are identities. Two BOM duties on different
  dates are not interchangeable.
- Freeze forces the effective date mode to `same` on every uncompleted step.
- Presets: Europe, Freighter (DWC), United States (by IANA zone), East
  (Asia + Oceania; Middle East excluded). They are **mutually exclusive**: only
  one can be active at a time.
- Blank wanted dates add **no final-date restriction** beyond the two step
  policies. Explicit target dates and watch constraints still apply to T.
- The solver returns a candidate with two ordered swaps, all blockers, and a
  headline; it does not hide direct swaps from Market.
- Trip classification verifies the candidate flight/trip number against the
  route’s actual departure→arrival legs, not just the number. It handles 5/8
  augmenting/deadheading markers, including 5-digit trip numbers such as
  `59209` (verified against the route as flight `209`), and marks a number
  ambiguous when both the full and stripped candidates exist on the route.

### Date policy (per swap, not across the chain)

- `nearby`: the two duties of a single bilateral swap may differ by at most one
  roster-calendar day on start and on end.
- `same`: exact start and end per swap.
- Consequence: **10 / 11 / 12 Jan passes in nearby** (10↔11 and 11↔12), fails
  in same/freeze, and fails when an explicit final-date goal excludes the 12th.
- Net effect is shown (e.g. “Your final duty starts two days later”).

### Per-swap validation

For each swap:

- **Counterpart preference** — P1’s offer accepts A; P2’s offer accepts M
  (conditional on swap 1).
- **Your preference** — you are willing to keep M if necessary; T matches your
  goal/watch.
- **Roster** — remove A, assess M; then model the intermediate roster
  (A gone, M held), remove M, assess T. A known overlap with a retained duty is
  a rejection; missing coverage is unknown. “No visible clash” is not company
  clearance; off/rest/available is not legal availability.
- **Dates** — as above.
- **Counterpart roster** — only that pilot’s available evidence.

## 3. Independent facts: discovery, intent, progress

These are deliberately separate and never collapsed:

| Layer | Records | Does **not** mean |
| --- | --- | --- |
| Discovery evidence | preferences match; dates pass; roster clear/unknown/clash; participants identified | anyone agreed |
| Intent | you have seen the bridge risk (stated on the card); P1/P2 expressed interest in their exact swap | company approval, target reserved, ownership changed |
| Progress | pilot reports swap 1/2 submitted, completed, or unavailable | CrewSouk verified completion |

States used for grouping (blockers are authoritative):

- `contactable_lead` — both pilots interested, evidence clear.
- `needs_your_action` — one or both interest requests still need to be sent.
- `needs_pilot_confirmation` — waiting on a counterpart.
- `needs_data_correction` — owner/date/roster coverage unresolved.
- `not_actionable` — a participant declined or the plan is refused/closed.

Blockers are returned as a list, not one enum. Types include:
`data`, `interest`, `declined`, `bridge_withdrawn`,
`target_withdrawn`, `listing_closed`, `original_changed`, `target_changed`,
`bridge_reported`, `bridge_changed`, `bridge_ambiguous`, `roster_conflict`,
`roster_coverage_unknown`, `dates`, `plan_stale`.

## 4. Durable plans

A **plan** is created when the pilot requests interest or records progress.
Discovery stays read-only; there is no separate “save/accept bridge” step.

Table `chain_plans` (`src/migrations/054_chain_plans.sql`):

- pivot and counterpart identities;
- versioned snapshots of A, M, T and ordered step definitions;
- per-step counterpart interest (separate from progress);
- per-step reported progress;
- `phase`, `version`, `history_json`, `created_at`/`updated_at`.

Phases: `planning`, `swap1_submitted`, `swap1_completed`, `swap2_completed`,
`blocked`. A **swap 2 submission** is recorded in `payload.progress` while the
phase stays `swap1_completed`.

### Phase-aware revalidation

Saved plans are validated **directly from their exact saved duty/offer
instances**, never rediscovered through search/ranking/limits.

- **Planning / swap 1 submitted** — revalidate both offers, both proposed
  swaps, current freeze, access, and fingerprints. A closed listing after
  submission is `listing_closed` / outcome unknown, not success or failure.
- **Swap 1 completed** — stop requiring P1’s original offer or A. Bind the
  acquired bridge to the roster and revalidate the remaining swap:
  - target listing active; if closed after swap 2 submission →
    `listing_closed` / outcome unknown;
  - acquired bridge binding by route + dates + flight + times;
    **same flight number on another date cannot stand in**;
  - latest roster minus the acquired bridge is re-assessed for **target**
    conflicts/coverage (not just the bridge);
  - freeze and swap-2 declines.
- **Failed swap 2** — preserve swap 1: “You reported acquiring M. T is no
  longer available. No second swap has been completed.”
- **Swap 2 completed** — close; label pilot-reported unless independently
  verified.

Reported vs matched is explicit:

- “You reported receiving M. Your uploaded roster hasn’t shown it yet.”
- “M matched on your updated roster.”
- If a newer roster conflicts with the report, the pilot is asked to resolve it.

### Current staff visibility

Snapshots keep historical duty data, but raw staff numbers are stored
server-side and **masked at read time using the caller’s current verified
status** — plan details, copy text, and confirmation views. A visibility
decision at creation is not permanent authorization.

### Fingerprints and retries

- The chain fingerprint includes `semantics: "two-swap-v1"`, so confirmations
  obtained under the old three-way presentation do not become new conditional
  consent.
- Pair fingerprints include duty times and offer status; same IDs with changed
  timings expire the affected evidence.
- Plan writes are versioned and idempotent; stale versions are rejected.

## 5. Interest, confirmations and notifications

- “Ask P1/P2” sends: “Staff X is interested in your **BOM** duty for their
  **HKT** in exchange. Would you accept this swap?”
- Ask button labels show the counterpart’s staff label (e.g. **Ask Staff
  123456**). If the counterpart offer has **no staff number**
  (`counterpart.staffKnown === false`), the button becomes **“Find staff number
  on the company app”** and is disabled/unusable; the pilot must look up the
  staff number before asking.
- If a request targets an offer whose pilot is not registered on CrewSouk
  (`pilot_not_registered`), the toast says **“This pilot isn't on the platform
  yet. Invite him?”**. Other failures get readable toasts (alerts unavailable,
  plan changed, already answered, not actionable).
- Swap 2 is explicitly **conditional**: “they don’t hold the bridge duty yet.”
- Delivered to web push, Telegram (mirrored), and the notification center.
- The notification center (React) and classic inbox render **Yes / No** inline.
  The answer writes the single confirmation record, so plan interest and every
  view agree. Telegram carries text + link; the link opens the same Yes/No
  confirmation.
- Recipients only; staff numbers respect current visibility.

## 6. API

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/chains` | search / candidate generation |
| POST | `/api/chains/copy` | revalidate and copy a search result |
| POST | `/api/chains/request-confirmation` | ask a counterpart (interest) |
| GET | `/api/chains/confirmations/:id` | recipient-only confirmation |
| POST | `/api/chains/confirmations/:id/confirm` \| `decline` | answer |
| POST | `/api/chains/plans` | create/refresh a durable plan |
| GET | `/api/chains/plans` | list the pilot’s plans |
| GET | `/api/chains/plans/:id` | load a plan with revalidation |
| POST | `/api/chains/plans/:id/copy` | current visibility-aware copy |
| POST | `/api/chains/plans/:id/bridge` | accept/refuse the bridge risk |
| POST | `/api/chains/plans/:id/interest` | record per-step interest |
| POST | `/api/chains/plans/:id/progress` | record submitted/completed/unavailable |

## 7. UI

- Primary visual: **double-rope** diagram. Gold rope = swap 1, teal rope =
  swap 2. Animated destination tokens show what you give (outgoing), the
  bridge handoff, and the target return. “YOU” sits in the middle and is the
  pivot.
- Two ordered swap cards beneath: “You give / You get” with route, dates,
  roster result and interest.
- Actions: **Ask Staff XXXXXX** for swap 1 and swap 2, then “Record swap 1/2
  as submitted”, “completed”, or “Mark swap 2 unavailable”. When the
  counterpart has no staff number, the ask button becomes a disabled **“Find
  staff number on the company app”** button. The bridge risk is always stated
  on the card; there is no separate acceptance button.
- After a search completes, the React tab **smooth-scrolls** to the first chain
  plan when results are found, or to the “No bridge plan found” card when no
  results exist. Background refreshes after asking or recording progress do not
  trigger the scroll.
- **Copy plan** produces a long, note-ready text: target/bridge/original duty
  with the **staff number for every trip** (yours, the bridge pilot and the
  target pilot), “Step 1 … give out your X in exchange for Staff …'s Y”, the
  roster result, interest status, the bridge-risk line, open items and the
  discovery disclaimer. It falls back to a textarea copy and to a client-built
  text if the server copy fails.
- Exit: once the bridge is bound, “Find another swap for my BOM duty” anchors a
  fresh search on that specific roster instance, prefills the original target
  goal, and keeps the old plan/history; no old P2 interest carries forward.
- **Every card** (including unsaved results) has a red round X on its
  top-right corner edge. It removes the card from the current result set; if
  the card had a saved plan, the plan is deleted server-side too.
- A new search **clears the Active plans section** so stale plan cards never
  sit next to fresh results; the animated empty card or the new results replace
  them.
- Leaving the Chains tab **resets the results and plans** (clean slate). The
  selected duty and criteria stay so you can search again immediately.
- Uploading a new roster also resets the Chains results and plans.
- Under the double-rope, an experimental **route map** draws each trip’s
  **complete itinerary** from its full route codes (all legs, not just
  Dubai→turnaround). It is a **fixed-height glass card** with a camera: short
  trips zoom to fit, while long trips hold a limited zoom and the view follows
  the chevron. The four trips are shown **one at a time, in the order they
  happen** (Swap 1 give → get, Swap 2 give → get) with a chevron pointing along
  the exchange: give trips fly Dubai → destination, get trips fly
  destination → Dubai. Swap 1 is gold, Swap 2 teal; the active destination dot
  and chevron follow the current swap (gold on step 2 while the bridge is
  received, then blue on step 3 when the bridge is given), and the target city
  gets smaller purple rings plus small ClickSpark-style line sparks. A small step bubble
  follows the chevron (“Step N: Give/Get CITY to/from Staff …”), every city dot
  carries a filled 3-letter code pill above the map markings, with the active
  leg highlighted and other destinations dimmed, and the active trip details
  sit in a fixed footer so they never cover the map. The map starts when it
  scrolls into view: a short floating-dots intro, then a fade into step 1;
  after step 4 a 4-second recap card summarises both swaps and the animation
  cycles. The map appears only when the airports have known coordinates
  (OpenFlights IATA dataset).
- The swap cards show the exchange as two duty panels with route tags, staff
  chips and an animated swap node.
- The initial and empty states use the legacy **floating-dots card** (“Your
  search” / “No bridge plan found” / “Anchor a chain on your duty”) with the
  same labels, text and pulse/float animations, styled as light/dark glass.
- The search form defaults **Open to anything** on for maximum results; typing a
  three-letter destination animates it off. During a freeze, Same exact dates is
  forced and a blue “Freeze active” pill explains it.
- Card containers use one neutral glass treatment; gold/teal are reserved for
  the double-rope and the step badges.
- Reduced motion disables the rope particles, step pulses and floating dots.
- **React Chains tab**: all signed-in crew see the Chains tab (no admin
  preview badge). The tab uses the project's glass components and light/dark
  styles; switching tabs unmounts it, so the search and results reset on every
  visit. Admin-only tabs remain Review and Airlabs.

## 8. Files

- `src/chains.js` — candidate generation, per-swap dates, roster assessor,
  snapshots, fingerprints, copy text.
- `src/chainPlans.js` — durable plans, transitions, direct phase-aware
  revalidation, current-visibility presentation, plan copy.
- `src/server.js` — chain and plan endpoints, confirmations, notifications.
- `src/notifications.js` — notifications with action metadata.
- `src/migrations/052_chain_confirmations.sql`,
  `053_chain_confirmation_params.sql`, `054_chain_plans.sql`,
  `055_notification_action.sql`.
- `public/classic.html`, `public/js/chains.js`, `public/styles.css` — classic
  chains UI (same ask-button staff-number handling and toast copy).
- `public/js/inbox.js` — classic notification center inline Yes/No.
- `public/js/app.js`, `public/js/roster.js` — reset-on-leave and
  reset-on-roster-upload.
- `web/src/main.tsx` — React notification center inline Yes/No, install banner,
  and the all-crew React Chains tab (search, glass cards, double-rope, route
  map, copy, ask, progress, smooth scroll to results).
- `web/src/chains-map.tsx` — the zoomed, animated route map (dotted-map +
  framer-motion) used under the double-rope.
- `web/src/airportCoords.ts` — the full OpenFlights IATA→coordinate dataset (6,000+ airports) for the map preview.
- `src/pipeline/routes.js` — `fullRouteCodes` restores a trip’s complete route
  from the roster tripGroup evidence when the offer’s stored codes were a leg.
- `tests/chains.test.js` — the chain/plan regression suite.

## 9. Tests (19 chain tests)

Covered:

- per-swap date policy; canonical two bilateral swaps;
- 10/11/12 nearby vs same/freeze/explicit target date;
- month-boundary coverage; bridge vs target roster clashes; unknown coverage;
- no bridge-acceptance gate (plans go straight to asking); no premature
  ownership; idempotent transitions;
- swap 1 survives offer loss and binds the acquired bridge;
- failed swap 2 keeps swap 1; freeze after swap 1; stale identity (same flight
  other date, changed timings);
- after swap 1, a new sim conflicting with the target blocks swap 2;
- after swap 1, missing target coverage is unknown;
- listing closed after swap 1 / swap 2 submission is outcome-unknown and
  progress can still be recorded;
- saved-plan validation independent of the search result set;
- current staff-visibility masking in plan details and copy.

## 10. Deliberate limits

- Progress is **pilot-reported**; CrewSouk does not independently verify
  completion.
- A direct A↔T swap stays in Market; the chain is an alternative, not a
  replacement.
- Telegram interest messages carry a link, not inline buttons.
- Plan-list revalidation is direct; discovery still runs a candidate search.
- Chains shares Market's membership gating; locked accounts get a membership
  message rather than search results.
- A counterpart with no staff number cannot be asked from Chains until the
  staff number is found in the company app; an unregistered pilot is invited
  instead.
- No execution order or company-approval guarantee is implied anywhere.
