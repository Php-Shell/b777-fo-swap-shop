import { api } from "./api.js";
import { badge, clear, el, errorText, formatDateTime } from "./ui.js";

let initialized = false;
let loading = false;

function membershipBadge(state) {
  const map = {
    trialing: ["Trial active", "fit"],
    trialing_subscription: ["Member · trial", "fit"],
    active: ["Member", "fit"],
    comped: ["Complimentary", "fit"],
    admin: ["Admin", "neutral"],
    past_due: ["Payment issue", "possible"],
    expired: ["Trial ended", "possible"],
    disabled: ["Billing off", "neutral"]
  };
  const [label, tone] = map[state] || ["—", "neutral"];
  return badge(label, tone);
}

export function initStats() {
  if (initialized) return;
  initialized = true;
  refreshStats();
}

export async function refreshStats(silent = false) {
  if (loading) return;
  loading = true;
  try {
    const data = await api.get("/api/admin/stats");
    renderStats(data);
  } catch (error) {
    const node = document.getElementById("statsUpdated");
    if (node) node.textContent = errorText(error);
    if (!silent) {
      const summary = document.getElementById("statsSummary");
      if (summary && !summary.children.length) {
        clear(summary);
        summary.appendChild(el("div", { class: "empty-state", text: errorText(error) }));
      }
    }
  } finally {
    loading = false;
  }
}

function renderStats(data) {
  const summary = data.summary || {};
  const grid = document.getElementById("statsSummary");
  clear(grid);
  const cards = [
    ["Total accounts", summary.totalUsers],
    ["Admins", summary.admins],
    ["Crew accounts", summary.crew],
    ["Active trials", summary.activeTrials],
    ["Expired trials", summary.expiredTrials],
    ["Active memberships", summary.activeMemberships],
    ["Active accounts", summary.activeUsers],
    ["Verified crew", summary.verifiedUsers],
    ["Rosters uploaded", `${summary.usersWithRoster} / ${summary.totalUsers}`],
    ["No roster yet", summary.usersWithoutRoster],
    ["New in 30 days", summary.subscribedLast30Days],
    ["Invitations sent", summary.totalInvites],
    ["Joined via invite", summary.joinedViaInvite],
    ["Active invite codes", summary.activeInviteCodes],
    ["Roster uploads", summary.rosterUploads],
    ["Active offers", summary.activeOffers],
    ["Awaiting review", summary.reviewOffers]
  ];
  for (const [label, value] of cards) {
    grid.appendChild(
      el("div", { class: "stat-card" }, el("strong", { text: String(value ?? 0) }), el("span", { text: label }))
    );
  }

  const traffic = data.traffic || {};
  const trafficMetrics = document.getElementById("trafficMetrics");
  clear(trafficMetrics);
  const trafficCards = [
    ["Visitors today", traffic.todayVisitors],
    ["Page views today", traffic.todayViews],
    ["Page views · 7 days", traffic.weekViews],
    ["Visitor days · 7 days", traffic.weekVisitors]
  ];
  for (const [label, value] of trafficCards) {
    trafficMetrics.appendChild(
      el(
        "div",
        { class: "traffic-metric" },
        el("strong", { text: String(value ?? 0) }),
        el("span", { text: label })
      )
    );
  }

  const chart = document.getElementById("trafficChart");
  clear(chart);
  const days = traffic.days || [];
  const maxViews = Math.max(1, ...days.map((day) => day.views || 0));
  for (const day of days) {
    const date = new Date(`${day.day}T00:00:00Z`);
    const label = new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      timeZone: "UTC"
    }).format(date);
    const shortLabel = new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      timeZone: "UTC"
    }).format(date);
    const views = day.views || 0;
    const visitors = day.visitors || 0;
    const viewsHeight = views ? Math.max(8, Math.round((views / maxViews) * 100)) : 2;
    const visitorsHeight = visitors ? Math.max(8, Math.round((visitors / maxViews) * 100)) : 2;
    chart.appendChild(
      el(
        "div",
        {
          class: "traffic-day",
          title: `${label}: ${views} page view${views === 1 ? "" : "s"}, ${visitors} visitor${visitors === 1 ? "" : "s"}`
        },
        el(
          "div",
          { class: "traffic-bars" },
          el("span", { class: "traffic-bar views", style: `height:${viewsHeight}%` }),
          el("span", { class: "traffic-bar visitors", style: `height:${visitorsHeight}%` })
        ),
        el("span", { class: "traffic-day-label", text: shortLabel })
      )
    );
  }
  chart.setAttribute(
    "aria-label",
    `Daily traffic for the last ${days.length} days. Today: ${traffic.todayVisitors ?? 0} visitors and ${traffic.todayViews ?? 0} page views.`
  );

  document.getElementById("statsUpdated").textContent = `Updated ${formatDateTime(data.generatedAt)}`;

  const signup = document.getElementById("signupBars");
  clear(signup);
  const rows = data.signupsByMonth || [];
  const max = Math.max(1, ...rows.map((row) => row.count));
  if (!rows.length) {
    signup.appendChild(el("p", { class: "fine-print", text: "No crew signups yet." }));
  } else {
    for (const row of rows) {
      const label = new Date(`${row.month}-01T00:00:00Z`);
      const monthLabel = new Intl.DateTimeFormat("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" }).format(label);
      signup.appendChild(
        el(
          "div",
          { class: "signup-bar-row" },
          el("span", { text: monthLabel }),
          el("div", { class: "signup-bar-track" }, el("div", { class: "signup-bar-fill", style: `width:${(row.count / max) * 100}%` })),
          el("strong", { text: String(row.count) })
        )
      );
    }
  }

  const tbody = document.getElementById("crewStatsTable");
  clear(tbody);
  for (const user of data.users || []) {
    const roster = user.hasRoster
      ? `${user.rosterCount} upload${user.rosterCount === 1 ? "" : "s"}${user.lastRosterAt ? ` · ${formatDateTime(user.lastRosterAt)}` : ""}`
      : "Not uploaded";
    const referrer = user.referrerName || user.referrerUsername
      ? `${user.referrerName || user.referrerUsername}${user.referrerStaffNumber ? ` · ${user.referrerStaffNumber}` : ""}`
      : "Admin/bootstrap";
    const tr = el(
      "tr",
      { class: user.role === "admin" ? "selected-user" : "" },
      el(
        "td",
        { class: "wrap" },
        el("strong", { text: user.displayName }),
        el("br"),
        el("span", { class: "fine-print", text: `@${user.username}` }),
        user.referralId ? el("div", { class: "fine-print", text: `Referral ${user.referralId}` }) : null
      ),
      el("td", {}, badge(user.role, user.role === "admin" ? "conflict" : "neutral")),
      el("td", {}, user.staffNumber ? el("code", { text: user.staffNumber }) : el("span", { class: "muted", text: "Not set" })),
      el("td", {}, formatDateTime(user.subscribedAt)),
      el("td", {}, user.lastLoginAt ? formatDateTime(user.lastLoginAt) : "Never"),
      el(
        "td",
        { class: "wrap" },
        roster === "Not uploaded" ? badge("Not uploaded", "possible") : badge("Uploaded", "fit"),
        el("div", { class: "fine-print", text: roster })
      ),
      el("td", { class: "wrap" }, referrer),
      el("td", {}, `${user.invitedSent || 0} sent · ${user.invitedJoined || 0} joined`),
      el("td", {}, user.verified ? badge("Verified", "fit") : badge("Not verified", "possible")),
      el(
        "td",
        {},
        user.telegramConnected
          ? badge("Connected", "telegram")
          : badge("Not connected", "neutral")
      ),
      el(
        "td",
        { class: "wrap" },
        user.telegramConnected
          ? user.telegramUsername
            ? el("span", { text: `@${user.telegramUsername}` })
            : el("span", { class: "muted", text: "Not shared" })
          : el("span", { class: "muted", text: "—" })
      ),
      el("td", {}, membershipBadge(user.billingState))
    );
    tbody.appendChild(tr);
  }
  if (!data.users?.length) {
    tbody.appendChild(el("tr", {}, el("td", { colspan: "12", class: "muted", text: "No crew accounts yet. Invited crew will appear here." })));
  }
}
