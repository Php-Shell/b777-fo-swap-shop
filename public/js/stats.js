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
    ["Roster uploads", summary.rosterUploads],
    ["New in 7 days", summary.subscribedLast7Days],
    ["New in 30 days", summary.subscribedLast30Days],
    ["Logged in · 7 days", summary.usersLoggedInLast7Days],
    ["Logged in · 30 days", summary.usersLoggedInLast30Days],
    ["Never logged in", summary.usersNeverLoggedIn],
    ["Active sessions", summary.activeSessions],
    ["Telegram connected", summary.usersWithTelegram],
    ["Notifications active", summary.usersWithNotifications],
    ["Push subscriptions", summary.pushSubscriptionsTotal],
    ["Users with passkeys", summary.usersWithPasskeys],
    ["Passkeys saved", summary.passkeysTotal],
    ["Total notifications", summary.totalNotifications],
    ["Unread notifications", summary.unreadNotifications],
    ["Invitations sent", summary.totalInvites],
    ["Invites · 30 days", summary.invitesLast30Days],
    ["Invites opened", summary.invitesOpened],
    ["Invite opens", summary.inviteOpensTotal],
    ["Opened, not redeemed", summary.invitesOpenedNotRedeemed],
    ["Invite accounts created", summary.inviteAccountsCreated],
    ["Invite accounts logged in", summary.inviteAccountsLoggedIn],
    ["Joined via invite", summary.joinedViaInvite],
    ["Active invite codes", summary.activeInviteCodes],
    ["Revoked invite codes", summary.revokedInviteCodes],
    ["Expired invite codes", summary.expiredInviteCodes],
    ["Exhausted invite codes", summary.exhaustedInviteCodes],
    ["Active offers", summary.activeOffers],
    ["Pending offers", summary.pendingOffers],
    ["Needs review offers", summary.needsReviewOffers],
    ["Total offers", summary.totalOffers],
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

  const inviteStats = data.inviteStats || {};
  const inviteGrid = document.getElementById("inviteStatsSummary");
  clear(inviteGrid);
  const inviteCards = [
    ["Created", inviteStats.total],
    ["Opened", `${inviteStats.opened ?? 0} (${inviteStats.openRate ?? 0}%)`],
    ["Never opened", inviteStats.neverOpened],
    ["Total opens", inviteStats.opensTotal],
    ["Opened, not redeemed", inviteStats.openedNotRedeemed],
    ["Accounts created", inviteStats.accountsCreated],
    ["Accounts logged in", inviteStats.accountsLoggedIn],
    ["Created · 30 days", inviteStats.createdLast30Days],
    ["Redemption rate", `${inviteStats.redemptionRate ?? 0}%`],
    ["Login rate", `${inviteStats.loginRate ?? 0}%`]
  ];
  for (const [label, value] of inviteCards) {
    inviteGrid.appendChild(
      el("div", { class: "stat-card" }, el("strong", { text: String(value ?? 0) }), el("span", { text: label }))
    );
  }

  const inviteBody = document.getElementById("inviteStatsTable");
  clear(inviteBody);
  for (const invite of data.invites || []) {
    const creator = invite.createdBy || "Unknown";
    const creatorBits = [
      creator,
      invite.createdByUsername ? `@${invite.createdByUsername}` : null,
      invite.createdByStaffNumber ? invite.createdByStaffNumber : null
    ].filter(Boolean);
    const recipient = invite.invitedTo || invite.staffNumber || "Not specified";
    const redemptions = invite.redemptions || [];
    const createdCell = redemptions.length
      ? el(
          "td",
          { class: "wrap" },
          badge(`Created (${redemptions.length})`, "fit"),
          el(
            "div",
            { class: "fine-print" },
            redemptions
              .map((item) => `${item.displayName} (@${item.username})${item.createdAt ? ` · ${formatDateTime(item.createdAt)}` : ""}`)
              .join("; ")
          )
        )
      : el("td", {}, badge("No account yet", "neutral"));
    const loggedIn = redemptions.filter((item) => item.hasLoggedIn);
    const loginCell = loggedIn.length
      ? el(
          "td",
          { class: "wrap" },
          badge(`Logged in (${loggedIn.length})`, "fit"),
          el(
            "div",
            { class: "fine-print" },
            loggedIn
              .map((item) => `@${item.username} · ${formatDateTime(item.lastLoginAt)}`)
              .join("; ")
          )
        )
      : redemptions.length
        ? el("td", {}, badge("Account never logged in", "possible"))
        : el("td", { class: "muted" }, "—");
    inviteBody.appendChild(
      el(
        "tr",
        {},
        el(
          "td",
          { class: "wrap" },
          el("strong", { text: invite.label || "Untitled invitation" }),
          el("div", { class: "fine-print", text: `••••-${invite.codeHint}${invite.referralId ? ` · referral ${invite.referralId}` : ""}` })
        ),
        el("td", { class: "wrap" }, creatorBits.join(" · ")),
        el("td", { class: "wrap" }, recipient),
        el("td", {}, formatDateTime(invite.createdAt)),
        el(
          "td",
          { class: "wrap" },
          invite.opened ? badge(`Opened ${invite.openCount}×`, "fit") : badge("Not opened", "neutral"),
          invite.openedAt
            ? el("div", { class: "fine-print", text: `First ${formatDateTime(invite.openedAt)}${invite.lastOpenedAt && invite.lastOpenedAt !== invite.openedAt ? ` · last ${formatDateTime(invite.lastOpenedAt)}` : ""}` })
            : null
        ),
        createdCell,
        loginCell,
        el("td", {}, badge(invite.status, invite.status === "active" ? "fit" : "possible"))
      )
    );
  }
  if (!data.invites?.length) {
    inviteBody.appendChild(el("tr", {}, el("td", { colspan: "8", class: "muted", text: "No invitations created yet." })));
  }

  const inviterBody = document.getElementById("inviterStatsTable");
  clear(inviterBody);
  for (const creator of data.inviteByCreator || []) {
    const creatorLabel = `${creator.displayName || "Unknown"}${creator.username ? ` (@${creator.username})` : ""}${creator.staffNumber ? ` · ${creator.staffNumber}` : ""}`;
    inviterBody.appendChild(
      el(
        "tr",
        {},
        el("td", { class: "wrap" }, creatorLabel),
        el("td", {}, String(creator.created ?? 0)),
        el("td", {}, String(creator.opened ?? 0)),
        el("td", {}, String(creator.opens ?? 0)),
        el("td", {}, String(creator.redeemed ?? 0)),
        el("td", {}, String(creator.accountsCreated ?? 0)),
        el("td", {}, String(creator.accountsLoggedIn ?? 0))
      )
    );
  }
  if (!data.inviteByCreator?.length) {
    inviterBody.appendChild(el("tr", {}, el("td", { colspan: "7", class: "muted", text: "No invitation creators yet." })));
  }

  const activityList = document.getElementById("recentActivityList");
  clear(activityList);
  const events = data.recentActivity || [];
  if (!events.length) {
    activityList.appendChild(el("p", { class: "empty-state", text: "No recorded admin or account activity yet." }));
  } else {
    for (const event of events) {
      let detail = "";
      try {
        const meta = JSON.parse(event.meta_json || "{}");
        detail = Object.entries(meta || {})
          .filter(([, value]) => value !== null && value !== undefined && value !== "" && typeof value !== "object")
          .slice(0, 4)
          .map(([key, value]) => `${key}: ${value}`)
          .join(" · ");
      } catch {
        detail = "";
      }
      const actor = event.actor_name || event.actor_username
        ? `${event.actor_name || ""}${event.actor_username ? ` (@${event.actor_username})` : ""}`.trim()
        : "System";
      activityList.appendChild(
        el(
          "div",
          { class: "account-item" },
          el(
            "div",
            { class: "account-meta" },
            el("strong", { text: String(event.action || "event").replace(/_/g, " ") }),
            el("span", {
              text: `${actor} · ${event.entity_type || "system"}${event.entity_id != null ? ` #${event.entity_id}` : ""} · ${formatDateTime(event.created_at)}`
            }),
            detail ? el("span", { class: "fine-print", text: detail }) : null
          )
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
      el(
        "td",
        { class: "wrap" },
        user.notificationsActive
          ? badge(`Active (${user.pushSubscriptions || 1})`, "fit")
          : badge("Off", "neutral"),
        el("div", {
          class: "fine-print",
          text: user.notificationsActive
            ? `Push${user.pushSubscribedAt ? ` · since ${formatDateTime(user.pushSubscribedAt)}` : ""}${user.pushLastUsedAt ? ` · used ${formatDateTime(user.pushLastUsedAt)}` : ""}`
            : "No push subscription"
        })
      ),
      el(
        "td",
        { class: "wrap" },
        user.hasPasskeys
          ? badge(`Saved (${user.passkeyCount || 1})`, "fit")
          : badge("None", "neutral"),
        el("div", {
          class: "fine-print",
          text: user.hasPasskeys
            ? `${user.passkeyCount} passkey${user.passkeyCount === 1 ? "" : "s"}${user.passkeyCreatedAt ? ` · added ${formatDateTime(user.passkeyCreatedAt)}` : ""}${user.passkeyLastUsedAt ? ` · used ${formatDateTime(user.passkeyLastUsedAt)}` : ""}`
            : "No passkeys saved"
        })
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
    tbody.appendChild(el("tr", {}, el("td", { colspan: "14", class: "muted", text: "No crew accounts yet. Invited crew will appear here." })));
  }
}
