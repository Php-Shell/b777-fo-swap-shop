import { nowIso } from "./db.js";
import { assessIncomingAgainstRoster, datesSwapOk } from "./chains.js";
import { freezeStatus } from "./freeze.js";
import { maskStaffId } from "./pipeline/staffIds.js";

function parseJson(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function snapshotKey(snapshot) {
  if (!snapshot) return null;
  return JSON.stringify({
    dutyId: snapshot.dutyId ?? null,
    offerId: snapshot.offerId ?? null,
    route: snapshot.route || null,
    startDate: snapshot.startDate || null,
    endDate: snapshot.endDate || null,
    dutyCode: snapshot.dutyCode || null,
    times: snapshot.times || []
  });
}

export function samePlannedDuty(a, b) {
  return snapshotKey(a) === snapshotKey(b);
}

function rowMatchesSnapshot(snapshot, row) {
  if (!snapshot || !row) return false;
  return (
    String(snapshot.route || "") === String(row.route || "") &&
    String(snapshot.startDate || "") === String(row.start_date || row.startDate || "") &&
    String(snapshot.endDate || "") === String(row.end_date || row.endDate || "") &&
    String(snapshot.dutyCode || "") === String(row.duty_code || row.dutyCode || "") &&
    JSON.stringify(snapshot.times || []) ===
      JSON.stringify(parseJson(row.times_json, row.times || []))
  );
}

// Store raw staff server-side and decide visibility at read time. A snapshot's
// staff-visibility at creation is historical, not permanent authorization.
function rawStaffFor(db, snapshot) {
  if (!snapshot) return null;
  if (snapshot.ownerId) {
    const user = db.prepare("SELECT staff_number FROM users WHERE id = ?").get(snapshot.ownerId);
    if (user?.staff_number) return String(user.staff_number);
  }
  if (snapshot.offerId) {
    const row = db
      .prepare(
        `SELECT si.normalized_value AS staff FROM offers o
         LEFT JOIN staff_ids si ON si.id = o.staff_id_id WHERE o.id = ?`
      )
      .get(snapshot.offerId);
    if (row?.staff) return String(row.staff);
  }
  return snapshot.staffNumberRaw || snapshot.staffNumber || null;
}

function withRawStaff(db, snapshot) {
  if (!snapshot) return null;
  return { ...snapshot, staffNumberRaw: rawStaffFor(db, snapshot) };
}

function presentSnapshot(snapshot, verified, { self = false } = {}) {
  if (!snapshot) return null;
  const raw = snapshot.staffNumberRaw || null;
  const known = Boolean(raw) || Boolean(snapshot.staffKnown);
  const visible = Boolean(verified);
  const staff = known && raw ? (visible ? raw : maskStaffId(raw)) : null;
  const { staffNumberRaw, ...rest } = snapshot;
  return {
    ...rest,
    staffKnown: known,
    staffVisible: Boolean(known && visible),
    staffNumber: staff,
    label: self || snapshot.role === "original" ? "You" : known ? `Staff ${staff}` : "Another pilot"
  };
}

function presentCounterpart(counterpart, verified) {
  if (!counterpart) return null;
  const raw = counterpart.staffNumberRaw || null;
  const known = Boolean(raw) || Boolean(counterpart.staffKnown);
  const visible = Boolean(verified);
  const staff = known && raw ? (visible ? raw : maskStaffId(raw)) : null;
  const { staffNumberRaw, ...rest } = counterpart;
  return {
    ...rest,
    staffKnown: known,
    staffVisible: Boolean(known && visible),
    staffNumber: staff,
    label: known ? `Staff ${staff}` : "Another pilot"
  };
}

function formatRange(start, end) {
  if (!start) return "date TBC";
  if (!end || end === start) return start;
  return `${start} → ${end}`;
}

function planPayload(db, chain, { mode, goal, dutyIds }) {
  return {
    chainId: chain.chainId,
    fingerprint: chain.fingerprint,
    mode,
    goal: goal || {},
    dutyIds: Array.isArray(dutyIds) ? dutyIds : [],
    original: withRawStaff(db, chain.original),
    bridge: withRawStaff(db, chain.bridge),
    target: withRawStaff(db, chain.target),
    netEffect: chain.netEffect || null,
    swaps: (chain.swaps || []).map((swap) => ({
      step: swap.step,
      kind: swap.kind,
      counterpart: swap.counterpart
        ? {
            ...swap.counterpart,
            staffNumberRaw: rawStaffFor(db, {
              ownerId: swap.counterpart.userId,
              offerId: swap.counterpart.offerId,
              staffNumber: swap.counterpart.staffNumber
            })
          }
        : null,
      youGive: withRawStaff(db, swap.youGive),
      youReceive: withRawStaff(db, swap.youReceive),
      preference: swap.preference,
      dates: swap.dates,
      roster: swap.roster
    }))
  };
}

function hydrate(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    chainId: row.chain_id,
    fingerprint: row.fingerprint,
    mode: row.mode,
    phase: row.phase,
    version: row.version,
    bridgeAcceptance: row.bridge_acceptance,
    bridgeAcceptedAt: row.bridge_accepted_at || null,
    bridgeAcceptedBy: row.bridge_accepted_by || null,
    payload: parseJson(row.payload_json, {}),
    history: parseJson(row.history_json, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function getPlanRow(db, id, userId) {
  return hydrate(
    db.prepare("SELECT * FROM chain_plans WHERE id = ? AND user_id = ?").get(Number(id), userId)
  );
}

export function findPlan(db, userId, chainId, fingerprint) {
  return hydrate(
    db
      .prepare(
        "SELECT * FROM chain_plans WHERE user_id = ? AND chain_id = ? AND fingerprint = ?"
      )
      .get(userId, chainId, fingerprint)
  );
}

export function upsertPlanFromChain(db, userId, chain, { mode, goal, dutyIds }) {
  const timestamp = nowIso();
  const payload = planPayload(db, chain, { mode, goal, dutyIds });
  const existing = findPlan(db, userId, chain.chainId, chain.fingerprint);
  if (existing) {
    db.prepare(
      "UPDATE chain_plans SET payload_json = ?, mode = ?, version = version + 1, updated_at = ? WHERE id = ?"
    ).run(JSON.stringify(payload), mode, timestamp, existing.id);
    return getPlanRow(db, existing.id, userId);
  }
  const info = db
    .prepare(
      `INSERT INTO chain_plans
        (user_id, chain_id, fingerprint, mode, phase, version, bridge_acceptance,
         payload_json, history_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'planning', 1, 'unknown', ?, '[]', ?, ?)`
    )
    .run(userId, chain.chainId, chain.fingerprint, mode, JSON.stringify(payload), timestamp, timestamp);
  return getPlanRow(db, Number(info.lastInsertRowid), userId);
}

function pushHistory(db, plan, entry) {
  const history = [...(plan.history || []), { at: nowIso(), ...entry }].slice(-100);
  db.prepare("UPDATE chain_plans SET history_json = ? WHERE id = ?").run(
    JSON.stringify(history),
    plan.id
  );
}

export function setBridgeAcceptance(db, id, userId, decision, expectedVersion) {
  const plan = getPlanRow(db, id, userId);
  if (!plan) return { error: "plan_not_found" };
  if (expectedVersion != null && Number(expectedVersion) !== plan.version) {
    return { error: "stale_version", plan };
  }
  const next = decision === "accept" ? "accepted" : decision === "refuse" ? "refused" : null;
  if (!next) return { error: "invalid_decision", plan };
  if (plan.bridgeAcceptance === next) return { plan };
  const timestamp = nowIso();
  db.prepare(
    `UPDATE chain_plans
     SET bridge_acceptance = ?, bridge_accepted_at = ?, bridge_accepted_by = ?,
         version = version + 1, updated_at = ?
     WHERE id = ?`
  ).run(next, timestamp, userId, timestamp, plan.id);
  pushHistory(db, plan, { action: `bridge_${next}`, actor: userId });
  return { plan: getPlanRow(db, plan.id, userId) };
}

const INTEREST_NEXT = { request: "requested", interested: "interested", decline: "declined" };

export function setInterest(db, id, userId, step, action, expectedVersion) {
  const plan = getPlanRow(db, id, userId);
  if (!plan) return { error: "plan_not_found" };
  if (expectedVersion != null && Number(expectedVersion) !== plan.version) {
    return { error: "stale_version", plan };
  }
  const next = INTEREST_NEXT[action];
  if (!next || ![1, 2].includes(Number(step))) return { error: "invalid_action", plan };
  const interests = plan.payload.interests || {};
  const current = interests[`swap${step}`]?.status || "none";
  if (current === next) return { plan };
  const payload = {
    ...plan.payload,
    interests: {
      ...interests,
      [`swap${step}`]: { status: next, conditional: Number(step) === 2, at: nowIso() }
    }
  };
  db.prepare(
    "UPDATE chain_plans SET payload_json = ?, version = version + 1, updated_at = ? WHERE id = ?"
  ).run(JSON.stringify(payload), nowIso(), plan.id);
  pushHistory(db, plan, { action: `interest_${step}_${next}`, actor: userId });
  return { plan: getPlanRow(db, plan.id, userId) };
}

const PROGRESS_PHASES = {
  1: { submitted: "swap1_submitted", completed: "swap1_completed" },
  2: { completed: "swap2_completed", unavailable: "blocked" }
};

export function recordProgress(db, id, userId, step, status, source, expectedVersion) {
  const plan = getPlanRow(db, id, userId);
  if (!plan) return { error: "plan_not_found" };
  if (expectedVersion != null && Number(expectedVersion) !== plan.version) {
    return { error: "stale_version", plan };
  }
  const map = PROGRESS_PHASES[Number(step)];
  const nextPhase = map?.[status];
  if (!nextPhase && status !== "submitted") return { error: "invalid_action", plan };
  const progress = plan.payload.progress || {};
  const key = `swap${step}`;
  if (progress[key]?.status === status) return { plan };
  const payload = {
    ...plan.payload,
    progress: {
      ...progress,
      [key]: { status, source: source || "pilot_reported", at: nowIso() }
    }
  };
  // A submitted swap 2 keeps the phase at swap1_completed but records the
  // submission, so a later listing close is reported as outcome-unknown.
  const phase = nextPhase || plan.phase;
  db.prepare(
    "UPDATE chain_plans SET payload_json = ?, phase = ?, version = version + 1, updated_at = ? WHERE id = ?"
  ).run(JSON.stringify(payload), phase, nowIso(), plan.id);
  pushHistory(db, plan, {
    action: `progress_${step}_${status}`,
    actor: userId,
    source: source || "pilot_reported"
  });
  return { plan: getPlanRow(db, plan.id, userId) };
}

function latestRoster(db, userId) {
  const roster = db
    .prepare(
      `SELECT * FROM personal_rosters
       WHERE user_id = ? AND status <> 'deleted'
       ORDER BY created_at DESC, id DESC LIMIT 1`
    )
    .get(userId);
  if (!roster) return { roster: null, duties: [] };
  const duties = db
    .prepare(
      `SELECT id, category, route, duty_code, start_date, end_date, date_precision,
              uncertain, times_json
       FROM duties WHERE source_id = ? AND kind = 'roster_duty' AND removed = 0`
    )
    .all(roster.source_id);
  return { roster, duties };
}

function assessRoster(db, userId, { removeDutyId, incoming }) {
  const { roster, duties } = latestRoster(db, userId);
  if (!roster) {
    return { status: "unknown", reasons: ["No uploaded roster is available."] };
  }
  return assessIncomingAgainstRoster({
    remaining: duties,
    removeId: removeDutyId,
    incoming: { startDate: incoming.startDate, endDate: incoming.endDate },
    coverage: {
      rosterMonth: roster.roster_month,
      coverageStart: roster.coverage_start,
      coverageEnd: roster.coverage_end
    },
    selectedUncertain: false,
    selectedPrecision: null
  });
}

function loadOfferDuty(db, snapshot) {
  const offer = snapshot?.offerId
    ? db
        .prepare("SELECT id, status, updated_at FROM offers WHERE id = ?")
        .get(snapshot.offerId)
    : null;
  const duty = snapshot?.dutyId
    ? db
        .prepare(
          `SELECT id, route, start_date, end_date, duty_code, times_json, date_precision,
                  removed, owner_user_id
           FROM duties WHERE id = ?`
        )
        .get(snapshot.dutyId)
    : null;
  return { offer, duty };
}

function bindAcquiredDuty(db, userId, snapshot) {
  if (!snapshot?.startDate || !snapshot?.endDate) return { status: "missing" };
  const { duties } = latestRoster(db, userId);
  const rows = duties.filter(
    (row) =>
      String(row.start_date || "") === String(snapshot.startDate) &&
      String(row.end_date || "") === String(snapshot.endDate)
  );
  const base = rows.filter(
    (row) =>
      String(snapshot.route || "") === String(row.route || "") &&
      String(snapshot.dutyCode || "") === String(row.duty_code || "")
  );
  if (!base.length) return { status: "missing" };
  const exact = base.filter((row) => rowMatchesSnapshot(snapshot, row));
  if (exact.length === 1) return { status: "bound", row: exact[0] };
  if (exact.length > 1) return { status: "ambiguous", rows: exact };
  return { status: "changed", rows: base };
}

function rosterBlockerMessage(result, step) {
  const reason = result.reasons?.[0] || "";
  if (result.status === "conflict") {
    return `Your latest roster shows a conflict on swap ${step}${reason ? `: ${reason}` : "."}`;
  }
  return `Target-date coverage is unclear on swap ${step}${reason ? `: ${reason}` : "."}`;
}

/**
 * Validate the exact saved two swaps directly. This never rediscoveries the
 * chain through search/ranking; it loads the saved duty/offer instances.
 */
export function revalidatePlan(db, plan, user, { verified = false, now = new Date() } = {}) {
  const payload = plan.payload || {};
  const interests = payload.interests || {};
  const progress = payload.progress || {};
  const blockers = [];
  const states = { swap1: "ok", swap2: "ok", bridgeHold: "unknown" };

  if (plan.phase === "swap2_completed") {
    return { status: "complete", blockers, states, plan };
  }
  if (plan.phase === "blocked") {
    return { status: "blocked", blockers, states, plan };
  }

  const freeze = freezeStatus(db, now);
  const effectiveMode = freeze.active ? "same" : plan.mode;
  const swap1Submitted = plan.phase === "swap1_submitted" || progress.swap1?.status === "submitted";
  const swap2Submitted = progress.swap2?.status === "submitted";

  const originalLive = loadOfferDuty(db, payload.original);
  const bridgeLive = loadOfferDuty(db, payload.bridge);
  const targetLive = loadOfferDuty(db, payload.target);

  if (plan.phase === "planning" || plan.phase === "swap1_submitted") {
    if (!bridgeLive.offer || bridgeLive.offer.status !== "active") {
      states.swap1 = "closed";
      blockers.push(
        swap1Submitted
          ? {
              type: "listing_closed",
              step: 1,
              message: "Bridge listing closed; swap 1 outcome unknown. Record what actually happened."
            }
          : {
              type: "bridge_withdrawn",
              step: 1,
              message: "The bridge listing is no longer available."
            }
      );
    }
    if (!swap1Submitted && (!originalLive.duty || originalLive.duty.removed)) {
      states.swap1 = "closed";
      blockers.push({
        type: "original_changed",
        step: 1,
        message: "Your original duty changed or was removed; start a new search."
      });
    }
    if (!datesSwapOk(payload.original, payload.bridge, effectiveMode)) {
      blockers.push({
        type: "dates",
        step: 1,
        message: "Swap 1 no longer meets the date policy."
      });
    }
    const roster1 = assessRoster(db, user.id, {
      removeDutyId: payload.original.dutyId,
      incoming: payload.bridge
    });
    if (roster1.status !== "no_visible_clash") {
      blockers.push({
        type: roster1.status === "conflict" ? "roster_conflict" : "roster_coverage_unknown",
        step: 1,
        message: rosterBlockerMessage(roster1, 1)
      });
    }
    const roster2 = assessRoster(db, user.id, {
      removeDutyId: payload.original.dutyId,
      incoming: payload.target
    });
    if (roster2.status !== "no_visible_clash") {
      blockers.push({
        type: roster2.status === "conflict" ? "roster_conflict" : "roster_coverage_unknown",
        step: 2,
        message: rosterBlockerMessage(roster2, 2)
      });
    }
    if (!datesSwapOk(payload.bridge, payload.target, effectiveMode)) {
      blockers.push({
        type: "dates",
        step: 2,
        message: "Swap 2 no longer meets the date policy."
      });
    }
  }

  if (plan.phase === "swap1_completed") {
    if (!targetLive.offer || targetLive.offer.status !== "active") {
      states.swap2 = "closed";
      blockers.push(
        swap2Submitted
          ? {
              type: "listing_closed",
              step: 2,
              message: "Target listing closed; swap 2 outcome unknown. Record what actually happened."
            }
          : {
              type: "target_withdrawn",
              step: 2,
              message: "The target listing is no longer available."
            }
      );
    } else if (targetLive.duty && !rowMatchesSnapshot(payload.target, targetLive.duty)) {
      states.swap2 = "changed";
      blockers.push({
        type: "target_changed",
        step: 2,
        message: "The target duty changed; reassess swap 2."
      });
    }

    const binding = bindAcquiredDuty(db, user.id, payload.bridge);
    if (binding.status === "bound") {
      states.bridgeHold = "matched";
      states.bridgeRosterDutyId = binding.row.id;
      const rosterForTarget = assessRoster(db, user.id, {
        removeDutyId: binding.row.id,
        incoming: payload.target
      });
      if (rosterForTarget.status !== "no_visible_clash") {
        blockers.push({
          type:
            rosterForTarget.status === "conflict" ? "roster_conflict" : "roster_coverage_unknown",
          step: 2,
          message: rosterBlockerMessage(rosterForTarget, 2)
        });
      }
    } else if (binding.status === "missing") {
      states.bridgeHold = "reported_only";
      blockers.push({
        type: "bridge_reported",
        step: 2,
        message: `You reported receiving ${payload.bridge.route}. Your uploaded roster hasn't shown it yet.`
      });
    } else if (binding.status === "ambiguous") {
      states.bridgeHold = "ambiguous";
      blockers.push({
        type: "bridge_ambiguous",
        step: 2,
        message: `Two roster rows could be ${payload.bridge.route}. Identify which one you hold.`
      });
    } else {
      states.bridgeHold = "conflict";
      blockers.push({
        type: "bridge_changed",
        step: 2,
        message: `Your report says you hold ${payload.bridge.route}, but the roster row changed. Resolve which is right.`
      });
    }

    if (!datesSwapOk(payload.bridge, payload.target, effectiveMode)) {
      blockers.push({
        type: "dates",
        step: 2,
        message: "Swap 2 no longer meets the date policy."
      });
    }
  }

  if (interests.swap1?.status === "declined") {
    blockers.push({ type: "declined", step: 1, message: "The bridge pilot declined swap 1." });
    states.swap1 = "declined";
  }
  if (interests.swap2?.status === "declined") {
    blockers.push({ type: "declined", step: 2, message: "The target pilot declined swap 2." });
    states.swap2 = "declined";
  }

  const hard = blockers.some((blocker) =>
    ["declined", "target_withdrawn", "bridge_withdrawn", "original_changed"].includes(blocker.type)
  );
  const listing = blockers.some((blocker) => blocker.type === "listing_closed");
  const changed = blockers.some((blocker) =>
    [
      "roster_conflict",
      "roster_coverage_unknown",
      "target_changed",
      "bridge_changed",
      "bridge_ambiguous",
      "dates"
    ].includes(blocker.type)
  );
  const status = listing ? "outcome_unknown" : hard ? "blocked" : changed ? "changed" : "ok";
  return { status, blockers, states, plan };
}

export function presentPlan(plan, { verified = false, revalidation = null } = {}) {
  if (!plan) return null;
  const payload = plan.payload || {};
  const states = revalidation?.states || {};
  return {
    id: plan.id,
    chainId: plan.chainId,
    fingerprint: plan.fingerprint,
    mode: plan.mode,
    dutyIds: payload.dutyIds || [],
    goal: payload.goal || {},
    phase: plan.phase,
    version: plan.version,
    bridgeAcceptance: plan.bridgeAcceptance,
    bridgeAcceptedAt: plan.bridgeAcceptedAt,
    original: presentSnapshot(payload.original, verified, { self: true }),
    bridge: presentSnapshot(payload.bridge, verified),
    target: presentSnapshot(payload.target, verified),
    swaps: (payload.swaps || []).map((swap) => ({
      ...swap,
      counterpart: presentCounterpart(swap.counterpart, verified),
      youGive: presentSnapshot(swap.youGive, verified, { self: swap.youGive?.role === "original" }),
      youReceive: presentSnapshot(swap.youReceive, verified)
    })),
    interests: payload.interests || {},
    progress: payload.progress || {},
    netEffect: payload.netEffect || null,
    history: plan.history || [],
    blockers: revalidation?.blockers || [],
    bridgeHoldState: states.bridgeHold || "unknown",
    bridgeRosterDutyId: states.bridgeRosterDutyId || null,
    revalidationStatus: revalidation?.status || "unknown",
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt
  };
}

export function planCopyText(plan) {
  const original = plan.original || {};
  const bridge = plan.bridge || {};
  const target = plan.target || {};
  const range = (duty) => formatRange(duty?.startDate, duty?.endDate);
  const step = (swap) => {
    if (!swap) return "";
    const cp = swap.counterpart || {};
    const give = swap.youGive || {};
    const get = swap.youReceive || {};
    const heading =
      swap.step === 1
        ? "Step 1 (swap 1 — bridge)"
        : "Step 2 (swap 2 — target, after swap 1 succeeds)";
    const interest = swap.interest?.status || "not asked";
    const conditional = swap.interest?.conditional ? " (conditional)" : "";
    const staff = (duty) => duty?.staffNumber || "unknown";
    return [
      heading,
      `  You (staff ${staff(give)}) give out your ${give.route || "duty"} (${range(give)}${give.dutyCode ? `, duty ${give.dutyCode}` : ""}) in exchange for ${cp.label || "the other pilot"} (staff ${staff(get)})'s ${get.route || "duty"} (${range(get)}${get.dutyCode ? `, duty ${get.dutyCode}` : ""}).`,
      `  Roster: ${swap.roster?.label || "not checked"}`,
      `  Interest: ${interest}${conditional}`
    ].join("\n");
  };
  const staff = (duty) => duty?.staffNumber || "unknown";
  return [
    "CrewSouk — two-swap plan",
    `Your target: ${target.route || "target"} (${range(target)}, staff ${staff(target)}).`,
    `Your bridge: ${bridge.route || "bridge"} (${range(bridge)}, staff ${staff(bridge)}).`,
    `Your original duty: ${original.route || "your duty"} (${range(original)}, staff ${staff(original)}).`,
    "",
    step(plan.swaps?.[0]),
    "",
    step(plan.swaps?.[1]),
    "",
    `If swap 2 fails, you keep ${bridge.route || "the bridge"}. ${plan.netEffect || ""}`.trim(),
    ...(plan.blockers?.length
      ? ["", "Open items:", ...plan.blockers.map((blocker) => `- ${blocker.message}`)]
      : []),
    "",
    "Discovery only. Each swap is a separate bilateral exchange on the company platform. CrewSouk does not approve either swap, reserve the target, or guarantee the second swap."
  ].join("\n");
}
