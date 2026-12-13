import { nowIso } from "./db.js";
import { buildChains, datesSwapOk } from "./chains.js";
import { freezeStatus } from "./freeze.js";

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

function planPayload(chain, { mode, goal, dutyIds }) {
  return {
    chainId: chain.chainId,
    fingerprint: chain.fingerprint,
    mode,
    goal: goal || {},
    dutyIds: Array.isArray(dutyIds) ? dutyIds : [],
    original: chain.original,
    bridge: chain.bridge,
    target: chain.target,
    netEffect: chain.netEffect || null,
    swaps: (chain.swaps || []).map((swap) => ({
      step: swap.step,
      kind: swap.kind,
      counterpart: swap.counterpart,
      youGive: swap.youGive,
      youReceive: swap.youReceive,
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
  const payload = planPayload(chain, { mode, goal, dutyIds });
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

const INTEREST_NEXT = {
  request: "requested",
  interested: "interested",
  decline: "declined"
};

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
  if (!nextPhase) return { error: "invalid_action", plan };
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
  db.prepare(
    `UPDATE chain_plans SET payload_json = ?, phase = ?, version = version + 1, updated_at = ?
     WHERE id = ?`
  ).run(JSON.stringify(payload), nextPhase, nowIso(), plan.id);
  pushHistory(db, plan, { action: `progress_${step}_${status}`, actor: userId, source: source || "pilot_reported" });
  return { plan: getPlanRow(db, plan.id, userId) };
}

function bindAcquiredDuty(db, userId, snapshot) {
  if (!snapshot?.startDate || !snapshot?.endDate) return { status: "missing" };
  const rows = db
    .prepare(
      `SELECT d.id, d.route, d.start_date, d.end_date, d.duty_code, d.times_json
       FROM duties d
       JOIN personal_rosters pr ON pr.source_id = d.source_id
       WHERE pr.user_id = ? AND d.kind = 'roster_duty' AND d.removed = 0
         AND d.start_date = ? AND d.end_date = ?`
    )
    .all(userId, snapshot.startDate, snapshot.endDate);
  const base = rows.filter(
    (row) =>
      String(snapshot.route || "") === String(row.route || "") &&
      String(snapshot.dutyCode || "") === String(row.duty_code || "")
  );
  if (!base.length) return { status: "missing" };
  const exact = base.filter((row) => rowMatchesSnapshot(snapshot, row));
  if (exact.length === 1) return { status: "bound", row: exact[0] };
  if (exact.length > 1) return { status: "ambiguous", rows: exact };
  // Row(s) with the same route and flight number but different timings/dates.
  return { status: "changed", rows: base };
}

/**
 * Phase-aware revalidation. Discovery/planning re-runs the search; after swap 1
 * is reported complete we stop requiring the original offers and instead bind
 * the acquired bridge to the roster and re-check the remaining swap.
 */
export function revalidatePlan(db, plan, user, { verified = false, now = new Date() } = {}) {
  const payload = plan.payload || {};
  const blockers = [];
  let status = "ok";

  if (plan.phase === "swap2_completed") {
    return { status: "complete", blockers, plan };
  }
  if (plan.phase === "blocked") {
    return { status: "blocked", blockers, plan };
  }

  if (plan.phase === "planning" || plan.phase === "swap1_submitted") {
    const result = buildChains(db, user, {
      dutyIds: payload.dutyIds || [],
      goalInput: payload.goal || {},
      mode: payload.mode,
      verified,
      now
    });
    const chain = [...(result.results || []), ...(result.pending || [])].find(
      (item) => item.chainId === payload.chainId && item.fingerprint === payload.fingerprint
    );
    if (!chain) {
      return {
        status: "changed",
        chain: null,
        blockers: [
          {
            type: "plan_stale",
            message: "The offers in this plan changed. Start a new search."
          }
        ],
        plan
      };
    }
    if (
      plan.phase === "planning" &&
      (!samePlannedDuty(payload.bridge, chain.bridge) ||
        !samePlannedDuty(payload.target, chain.target))
    ) {
      return {
        status: "changed",
        chain,
        blockers: [
          { type: "plan_stale", message: "A duty in this plan changed. Review the new version." }
        ],
        plan
      };
    }
    return { status: "ok", chain, blockers: chain.blockers || [], plan };
  }

  // swap1_completed: the acquired bridge is real; validate only the remainder.
  if (payload.interests?.swap2?.status === "declined") {
    return {
      status: "swap2_blocked",
      blockers: [
        { type: "declined", step: 2, message: "The target pilot declined swap 2." }
      ],
      plan
    };
  }
  const freeze = freezeStatus(db, now);
  const effectiveMode = freeze.active ? "same" : plan.mode;
  const targetOffer = payload.target?.offerId
    ? db
        .prepare(
          `SELECT o.status, d.id AS duty_id, d.route, d.start_date, d.end_date, d.duty_code, d.times_json
           FROM offers o JOIN duties d ON d.id = o.duty_id WHERE o.id = ?`
        )
        .get(payload.target.offerId)
    : null;
  if (!targetOffer || targetOffer.status !== "active") {
    return {
      status: "swap2_blocked",
      blockers: [
        { type: "target_gone", step: 2, message: "The target duty is no longer available." }
      ],
      plan
    };
  }
  if (!rowMatchesSnapshot(payload.target, targetOffer)) {
    return {
      status: "changed",
      blockers: [
        { type: "target_changed", step: 2, message: "The target duty changed; reassess swap 2." }
      ],
      plan
    };
  }
  const binding = bindAcquiredDuty(db, user.id, payload.bridge);
  if (binding.status === "ambiguous") {
    return {
      status: "changed",
      blockers: [
        {
          type: "bridge_ambiguous",
          step: 2,
          message: "Two roster rows could be the bridge. Identify which one you hold."
        }
      ],
      plan
    };
  }
  if (binding.status === "missing") {
    return {
      status: "changed",
      blockers: [
        {
          type: "bridge_unbound",
          step: 2,
          message: "Your acquired bridge is not on your uploaded roster yet."
        }
      ],
      plan
    };
  }
  if (binding.status === "changed") {
    return {
      status: "changed",
      blockers: [
        {
          type: "bridge_changed",
          step: 2,
          message: "The bridge changed on your roster; reassess swap 2."
        }
      ],
      plan
    };
  }
  if (binding.status === "bound" && !rowMatchesSnapshot(payload.bridge, binding.row)) {
    return {
      status: "changed",
      blockers: [
        { type: "bridge_changed", step: 2, message: "The bridge changed on your roster; reassess swap 2." }
      ],
      plan
    };
  }
  if (!datesSwapOk(payload.bridge, payload.target, effectiveMode)) {
    return {
      status: "swap2_blocked",
      blockers: [
        {
          type: "dates",
          step: 2,
          message: "Swap 2 no longer meets the date policy."
        }
      ],
      plan
    };
  }
  return { status: "ok", blockers, plan };
}

export function presentPlan(plan, { verified = false, revalidation = null } = {}) {
  if (!plan) return null;
  const payload = plan.payload || {};
  const mask = (snapshot) => {
    if (!snapshot) return null;
    if (!snapshot.staffKnown || snapshot.staffVisible || verified) return snapshot;
    return {
      ...snapshot,
      staffNumber: snapshot.staffNumber,
      label: snapshot.label
    };
  };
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
    original: mask(payload.original),
    bridge: mask(payload.bridge),
    target: mask(payload.target),
    swaps: (payload.swaps || []).map((swap) => ({
      ...swap,
      counterpart: swap.counterpart,
      youGive: mask(swap.youGive),
      youReceive: mask(swap.youReceive)
    })),
    interests: payload.interests || {},
    progress: payload.progress || {},
    netEffect: payload.netEffect || null,
    history: plan.history || [],
    blockers: revalidation?.blockers || [],
    revalidationStatus: revalidation?.status || "unknown",
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt
  };
}
