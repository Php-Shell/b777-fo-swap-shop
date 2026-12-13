import { api, setCsrfToken } from "./api.js";
import { el, formatDate, formatDateRange, toast } from "./ui.js";

let billing = null;
let user = null;
let previewMode = false;
let lockedPayload = null;
let lastOffers = [];
let initialized = false;
let checkoutPending = false;
let heroPreview = false;

function byId(id) {
  return document.getElementById(id);
}

function isAdmin() {
  return user?.role === "admin";
}

function canPreview() {
  return isAdmin() || billing?.state === "comped";
}

export function initBilling(session) {
  user = session?.user || null;
  billing = session?.billing || null;
  previewMode =
    canPreview() && new URLSearchParams(location.search).get("billing_preview") === "1";
  bindOnce();
  bindSettingsActions();
  renderSettingsCard();
  consumeCheckoutReturn();
  maybeOpenFromHash();
}

function consumeCheckoutReturn() {
  const params = new URLSearchParams(location.search);
  if (params.get("checkout") !== "success") return;
  params.delete("checkout");
  const query = params.toString();
  history.replaceState(
    null,
    "",
    `${location.pathname}${query ? `?${query}` : ""}${location.hash}`
  );
  if (user) void refreshAccess(true);
}

function bindOnce() {
  if (initialized) return;
  initialized = true;
  byId("marketPaywallActivate")?.addEventListener("click", () => openMembershipModal());
  byId("marketPaywallLearn")?.addEventListener("click", () => openMembershipModal());
  byId("marketMembershipActivate")?.addEventListener("click", () => openMembershipModal());
  byId("billingClose")?.addEventListener("click", closeMembershipModal);
  byId("billingModal")?.addEventListener("click", (event) => {
    if (event.target === byId("billingModal")) closeMembershipModal();
  });
  byId("billingActivate")?.addEventListener("click", startCheckout);
  byId("billingManage")?.addEventListener("click", openPortal);
  byId("billingRefresh")?.addEventListener("click", () => refreshAccess(true));
  byId("membershipPreviewToggle")?.addEventListener("click", () => {
    heroPreview = !heroPreview;
    renderSettingsCard();
  });
  byId("billingSuccessClose")?.addEventListener("click", () => {
    closeMembershipModal();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  document.addEventListener("keydown", (event) => {
    const modal = byId("billingModal");
    if (!modal || modal.hidden) return;
    if (event.key === "Escape") {
      closeMembershipModal();
      return;
    }
    if (event.key !== "Tab") return;
    const focusables = [
      ...modal.querySelectorAll(
        'a[href], button:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'
      )
    ].filter((node) => node.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
  window.addEventListener("crewsouk:open-billing", () => openMembershipModal());
  window.addEventListener("hashchange", maybeOpenFromHash);
}

function bindSettingsActions() {
  const card = byId("membershipCard");
  if (!card || card.dataset.billingBound) return;
  card.dataset.billingBound = "1";
  card.addEventListener("click", (event) => {
    const action = event.target.closest("[data-billing-action]")?.dataset.billingAction;
    if (action === "activate") openMembershipModal();
    if (action === "manage") openPortal();
    if (action === "refresh") refreshAccess(true);
  });
}

function maybeOpenFromHash() {
  if (location.hash !== "#membership" || !user) return;
  history.replaceState(
    null,
    "",
    `${location.pathname}${location.search}${location.hash === "#membership" ? "" : location.hash}`
  );
  openMembershipModal();
}

export function isMarketLocked() {
  return previewMode || Boolean(billing?.marketLocked);
}

export function applyBillingState(next) {
  if (next) billing = next;
  renderSettingsCard();
}

export function setMarketBillingState(data) {
  if (data?.billing) billing = data.billing;
  lastOffers = data?.offers || [];
  if (data?.locked) {
    lockedPayload = {
      lockedCount: Number(data.lockedCount || 0),
      teaser: Array.isArray(data.teaser) ? data.teaser : []
    };
  } else if (!previewMode) {
    lockedPayload = null;
  }
  if (!isMarketLocked()) clearLockedMarket();
  renderSettingsCard();
}

export function clearLockedMarket() {
  const wrapper = byId("marketResults");
  const paywall = byId("marketPaywall");
  const view = byId("view-market");
  const banner = byId("marketMembershipBanner");
  if (wrapper) wrapper.classList.remove("is-locked");
  if (paywall) {
    if (wrapper && paywall.parentElement !== wrapper) wrapper.appendChild(paywall);
    paywall.classList.remove("is-in-flow");
    paywall.hidden = true;
  }
  if (view) view.classList.remove("is-billing-locked");
  if (banner) banner.hidden = true;
}

function teaserSource() {
  if (lockedPayload?.teaser?.length) return lockedPayload.teaser;
  if (previewMode && lastOffers.length) {
    return lastOffers.slice(0, 3).map((offer) => ({
      dutyCode: offer.dutyCode,
      route: offer.route,
      category: offer.category,
      startDate: offer.startDate,
      endDate: offer.endDate
    }));
  }
  return [
    { dutyCode: "045", route: "FRA", startDate: null, endDate: null },
    { dutyCode: "333", route: "MNL", startDate: null, endDate: null },
    { dutyCode: "112", route: "GIG–EZE", startDate: null, endDate: null }
  ];
}

export function renderLockedMarket() {
  const wrapper = byId("marketResults");
  const list = byId("marketList");
  const paywall = byId("marketPaywall");
  const summary = byId("marketSummary");
  if (!wrapper || !list || !paywall) return;
  wrapper.classList.add("is-locked");
  list.replaceChildren();
  const teaser = teaserSource().slice(0, 3);
  const teaserCards = [];
  for (const item of teaser) {
    const card = el("article", { class: "offer-card is-teaser", attrs: { "aria-hidden": "true" } });
    card.appendChild(
      el(
        "div",
        { class: "offer-topline" },
        el(
          "div",
          { class: "offer-duty" },
          el("span", { class: "duty-code", text: item.dutyCode || "•••" }),
          item.route ? el("span", { class: "route", text: item.route }) : null
        )
      )
    );
    card.appendChild(
      el(
        "div",
        { class: "offer-status-row" },
        el(
          "div",
          { class: "offer-date" },
          el("span", {
            text:
              item.startDate && item.endDate
                ? formatDateRange(item.startDate, item.endDate)
                : "Dates waiting"
          })
        )
      )
    );
    card.appendChild(
      el(
        "div",
        { class: "offer-meta" },
        el("div", {}, el("strong", { text: "Duty: " }), el("span", { text: item.dutyCode || "•••" })),
        el("div", {}, el("strong", { text: "Route: " }), el("span", { text: item.route || "•••" }))
      )
    );
    teaserCards.push(card);
  }
  if (teaserCards.length) list.appendChild(teaserCards[0]);
  paywall.classList.add("is-in-flow");
  paywall.hidden = false;
  list.appendChild(paywall);
  for (let index = 1; index < teaserCards.length; index += 1) {
    list.appendChild(teaserCards[index]);
  }
  const count = previewMode
    ? lastOffers.length
    : lockedPayload?.lockedCount || 0;
  const title = byId("marketPaywallTitle");
  const countNode = byId("marketPaywallCount");
  const state = billing?.state;
  if (title) {
    title.textContent =
      state === "past_due"
        ? "Your payment needs attention."
        : previewMode
          ? "Your trial ended. The market is still moving."
          : "Your trial ended. The market is still moving.";
  }
  if (countNode) {
    countNode.textContent =
      count > 0
        ? `${count} open swap${count === 1 ? "" : "s"} are waiting behind the glass.`
        : "The market is still moving.";
  }
  if (summary) {
    summary.textContent = previewMode ? "Paywall preview." : "Membership required.";
  }
  const view = byId("view-market");
  if (view) view.classList.add("is-billing-locked");
  const banner = byId("marketMembershipBanner");
  const bannerText = byId("marketMembershipText");
  if (banner) banner.hidden = false;
  if (bannerText) {
    bannerText.textContent =
      count > 0
        ? `${count} open swap${count === 1 ? "" : "s"} are waiting. Keep your seat for ${localPriceText()}/month or ${yearlyPriceText()}/year.`
        : `Keep your seat for ${localPriceText()}/month or ${yearlyPriceText()}/year. The market is still moving.`;
  }
  const progress = byId("marketProgress");
  if (progress) progress.hidden = true;
  const filterBar = byId("marketFilterBar");
  if (filterBar) filterBar.hidden = true;
  const invite = byId("rosterInvite");
  if (invite) invite.hidden = true;
  const compare = byId("marketCompareNote");
  if (compare) compare.hidden = true;
}

function priceNodes() {
  return {
    price: byId("billingPrice"),
    alt: byId("billingAlt"),
    settingsPrice: byId("membershipPrice"),
    settingsAlt: byId("membershipAlt"),
    paywallPrice: byId("marketPaywallPrice"),
    paywallAlt: byId("marketPaywallAlt")
  };
}

function priceText(pricing, fallback) {
  const currency = pricing?.currency;
  const amount = Number(pricing?.amount);
  if (currency && Number.isFinite(amount)) {
    try {
      return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
    } catch {
      // fall through
    }
  }
  return fallback;
}

function localPriceText() {
  return priceText(
    billing?.pricingByInterval?.month || billing?.pricing,
    `AED ${Number(billing?.prices?.monthlyAed || 9.99).toFixed(2)}`
  );
}

function yearlyPriceText() {
  return priceText(
    billing?.pricingByInterval?.year,
    `AED ${Number(billing?.prices?.yearlyAed || 79.99).toFixed(2)}`
  );
}

function setPrices() {
  const priceText = localPriceText();
  const { price, alt, settingsPrice, settingsAlt, paywallPrice, paywallAlt } = priceNodes();
  for (const node of [price, settingsPrice]) {
    if (!node) continue;
    node.replaceChildren(
      document.createTextNode(priceText),
      el("span", { text: "/ month" })
    );
  }
  if (paywallPrice) {
    paywallPrice.replaceChildren(
      el("strong", { text: priceText }),
      el("span", { text: "/ month" })
    );
  }
  for (const node of [alt, settingsAlt, paywallAlt]) {
    if (node) node.textContent = `or ${yearlyPriceText()}/year · 4 months free`;
  }
}

function stateLabel() {
  switch (billing?.state) {
    case "trialing":
      return "Trial active";
    case "active":
    case "trialing_subscription":
      return "Active";
    case "comped":
      return "Complimentary";
    case "admin":
      return "Admin";
    case "past_due":
      return "Payment due";
    case "disabled":
      return "Membership off";
    case "expired":
    default:
      return "Trial ended";
  }
}

function daysLeftText() {
  if (billing?.state !== "trialing") return "";
  const days = Number(billing.trialDaysLeft || 0);
  if (days <= 0) {
    const hours = Number(billing.trialHoursLeft || 0);
    return hours > 0 ? `Trial ends in ${hours} hour${hours === 1 ? "" : "s"}.` : "Trial ends today.";
  }
  return `Trial ends in ${days} day${days === 1 ? "" : "s"}.`;
}

function nextPaymentText() {
  const end = billing?.subscription?.currentPeriodEnd;
  if (!end) return "Membership active.";
  const date = new Date(end);
  if (!Number.isFinite(date.getTime())) return "Membership active.";
  const dateKey = String(end).slice(0, 10);
  return billing?.subscription?.cancelAtPeriodEnd
    ? `Access ends ${formatDate(dateKey)}.`
    : `Next payment ${formatDate(dateKey)}.`;
}

function membershipDate(value) {
  if (!value) return "Ongoing";
  const iso = String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "Ongoing";
  if (iso.startsWith("9999")) return "Ongoing";
  return formatDate(iso);
}

function renderMembershipHero(
  hero,
  {
    preview = false,
    variant = "active",
    memberSince = null,
    activeUntil = null,
    trialEndsAt = null,
    trialDaysLeft = null,
    price = null,
    action = null
  } = {}
) {
  if (!hero) return;
  hero.hidden = false;
  hero.replaceChildren();
  hero.className = `membership-hero${variant === "trial" ? " membership-hero--trial" : ""}`;
  const isAdmin = variant === "admin";
  const isComped = variant === "comped";
  const isTrial = variant === "trial";
  const now = Date.now();
  const since = preview ? new Date(now - 95 * 86_400_000).toISOString() : memberSince;
  const until = preview ? new Date(now + 32 * 86_400_000).toISOString() : activeUntil;
  const title = preview
    ? "Membership active"
    : isTrial
      ? "Your trial is active"
      : isAdmin
        ? "Admin access"
        : isComped
          ? "Complimentary membership"
          : "You’re a member";
  const kicker = preview
    ? "Preview"
    : isTrial
      ? "Trial"
      : isAdmin
        ? "Admin"
        : isComped
          ? "Complimentary"
          : "Member";
  const status = isTrial
    ? trialDaysLeft != null
      ? `${trialDaysLeft} day${trialDaysLeft === 1 ? "" : "s"} left`
      : "Active"
    : "Active";
  const dateA = isTrial
    ? { label: "Trial ends", value: membershipDate(trialEndsAt) }
    : { label: "Member since", value: membershipDate(since) };
  const dateB = isTrial
    ? { label: "Then", value: price ? `${price.local} / month · ${yearlyPriceText()} / year` : "—" }
    : { label: "Active until", value: isAdmin ? "No expiry" : membershipDate(until) };
  const actions =
    action === "manage"
      ? el(
          "div",
          { class: "membership-hero-actions" },
          el(
            "button",
            { class: "button secondary small", type: "button", dataset: { billingAction: "manage" } },
            "Manage billing"
          )
        )
      : action === "activate"
        ? el(
            "div",
            { class: "membership-hero-actions" },
            el(
              "button",
              { class: "button primary small", type: "button", dataset: { billingAction: "activate" } },
              "Activate membership"
            )
          )
        : null;
  hero.appendChild(
    el(
      "div",
      { class: "membership-hero-inner" },
      el(
        "div",
        { class: "membership-hero-kicker" },
        el("span", { class: "membership-hero-badge", text: kicker }),
        el("span", { class: "membership-hero-status", text: status })
      ),
      el("h4", { class: "membership-hero-title", text: title }),
      el(
        "div",
        { class: "membership-hero-dates" },
        el(
          "div",
          { class: "membership-hero-date" },
          el("span", { text: dateA.label }),
          el("strong", { text: dateA.value })
        ),
        el(
          "div",
          { class: "membership-hero-date" },
          el("span", { text: dateB.label }),
          el("strong", { text: dateB.value })
        )
      ),
      isTrial && price
        ? el("p", {
            class: "membership-hero-price",
            text: `${price.local} / month · ${yearlyPriceText()} / year`
          })
        : null,
      actions
    )
  );
}

export function renderSettingsCard() {
  const status = byId("membershipStatus");
  const badge = byId("membershipBadge");
  const actions = byId("membershipActions");
  const foot = byId("membershipFoot");
  const preview = byId("membershipPreviewLink");
  const hero = byId("membershipHero");
  const card = byId("membershipCard");
  const priceRow = byId("membershipPrice")?.closest(".membership-price-row");
  const previewToggle = byId("membershipPreviewToggle");
  if (!status || !badge || !actions) return;
  setPrices();
  if (preview) preview.hidden = !canPreview();
  if (hero) {
    hero.hidden = true;
    hero.replaceChildren();
  }
  if (priceRow) priceRow.hidden = false;
  if (card) card.classList.remove("is-premium");
  if (previewToggle) {
    previewToggle.hidden = !canPreview();
    previewToggle.textContent = heroPreview ? "Hide active preview" : "Preview active membership";
  }
  actions.replaceChildren();
  if (!billing) {
    status.textContent = "Checking your access…";
    badge.textContent = "…";
    return;
  }
  badge.textContent = stateLabel();
  if (billing.state === "disabled") {
    status.textContent = "Membership billing is not enabled on this build.";
    foot.textContent = "The Market stays open for everyone.";
    return;
  }
  if (billing.state === "admin" || billing.state === "comped" || heroPreview) {
    status.textContent =
      billing.state === "admin"
        ? "Admin account. Full access, no payment required."
        : billing.state === "comped"
          ? "Complimentary access. No payment required."
          : "";
    foot.textContent = "Your account keeps full access.";
    if (priceRow) priceRow.hidden = true;
    if (card) card.classList.add("is-premium");
    renderMembershipHero(hero, {
      preview: heroPreview,
      variant: heroPreview ? "active" : billing.state,
      memberSince: billing.memberSince,
      activeUntil: billing.activeUntil
    });
    return;
  }
  if (billing.state === "active" || billing.state === "trialing_subscription") {
    status.textContent = nextPaymentText();
    foot.textContent = "Manage your card, invoices, and cancellation in the Polar portal.";
    if (priceRow) priceRow.hidden = true;
    if (card) card.classList.add("is-premium");
    renderMembershipHero(hero, {
      preview: false,
      variant: "active",
      memberSince: billing.memberSince,
      activeUntil: billing.activeUntil,
      action: "manage"
    });
    return;
  }
  if (billing.state === "trialing") {
    status.textContent = daysLeftText();
    foot.textContent = "Activate now to keep your seat after the trial.";
    if (priceRow) priceRow.hidden = true;
    if (card) card.classList.add("is-premium");
    const prices = { local: localPriceText() };
    renderMembershipHero(hero, {
      variant: "trial",
      trialEndsAt: billing.trialEndsAt,
      trialDaysLeft: billing.trialDaysLeft,
      price: prices,
      action: "activate"
    });
    return;
  }
  if (billing.state === "past_due") {
    status.textContent = billing.graceUntil
      ? `Payment failed. Access is open until ${formatDate(String(billing.graceUntil).slice(0, 10))}.`
      : "Payment failed. Update your card to keep access.";
    foot.textContent = "Polar retries failed payments automatically.";
    actions.appendChild(
      el(
        "button",
        { class: "button secondary small", type: "button", dataset: { billingAction: "manage" } },
        "Update payment"
      )
    );
    actions.appendChild(
      el(
        "button",
        { class: "button ghost small", type: "button", dataset: { billingAction: "activate" } },
        "Try checkout"
      )
    );
    return;
  }
  status.textContent = "Your trial ended. Activate to reopen the Market.";
  foot.textContent = "Cancel anytime. Secure checkout by Polar.";
  actions.appendChild(
    el(
      "button",
      { class: "button primary small", type: "button", dataset: { billingAction: "activate" } },
      "Activate membership"
    )
  );
  actions.appendChild(
    el(
      "button",
      { class: "button ghost small", type: "button", dataset: { billingAction: "refresh" } },
      "Refresh access"
    )
  );
}

export function openMembershipModal() {
  const modal = byId("billingModal");
  if (!modal) return;
  document.body.classList.add("modal-open");
  modal.hidden = false;
  renderModalState();
  const card = modal.querySelector(".billing-card");
  if (card) card.scrollTop = 0;
  requestAnimationFrame(() => byId("billingClose")?.focus());
}

export function closeMembershipModal() {
  const modal = byId("billingModal");
  if (!modal) return;
  modal.hidden = true;
  document.body.classList.remove("modal-open");
  const error = byId("billingError");
  if (error) error.textContent = "";
}

function renderModalState() {
  const success = byId("billingSuccess");
  const activate = byId("billingActivate");
  const manage = byId("billingManage");
  const refresh = byId("billingRefresh");
  const pill = byId("billingStatePill");
  const eyebrow = byId("billingEyebrow");
  const title = byId("billingTitle");
  const lede = byId("billingLede");
  if (!pill || !activate || !manage || !refresh) return;
  if (success) success.hidden = true;
  setPrices();
  if (previewMode) {
    pill.textContent = "Trial ended";
    eyebrow.textContent = "Preview mode";
    title.textContent = "A week in.\nThe market is yours.";
    lede.textContent =
      "Your trial has ended. Keep the private swap market, roster matching, and alerts that move your career forward.";
    activate.hidden = false;
    activate.disabled = false;
    activate.textContent = "Activate membership";
    manage.hidden = true;
    refresh.hidden = true;
    return;
  }
  pill.textContent = stateLabel();
  eyebrow.textContent = "CrewSouk Membership";
  activate.hidden = false;
  activate.disabled = false;
  manage.hidden = true;
  refresh.hidden = true;
  if (billing?.state === "trialing") {
    title.textContent = "Your seat is still warm.";
    lede.textContent = `${daysLeftText()} Keep the market, roster matching, and alerts for ${localPriceText()}/month or ${yearlyPriceText()}/year (4 months free).`;
    activate.textContent = "Activate membership";
    refresh.hidden = false;
  } else if (billing?.state === "active" || billing?.state === "trialing_subscription") {
    title.textContent = "You're already inside.";
    lede.textContent = nextPaymentText();
    activate.hidden = true;
    manage.hidden = false;
    refresh.hidden = false;
  } else if (billing?.state === "comped" || billing?.state === "admin") {
    title.textContent = "Complimentary access.";
    lede.textContent =
      billing.state === "admin"
        ? "Your admin account never needs a membership."
        : "Your account keeps complimentary access to the full market.";
    activate.hidden = true;
    refresh.hidden = true;
  } else if (billing?.state === "past_due") {
    title.textContent = "A payment needs attention.";
    lede.textContent = "Update your card in the Polar portal to keep your market access.";
    activate.textContent = "Try checkout";
    manage.hidden = false;
    refresh.hidden = false;
  } else {
    title.textContent = "A week in.\nThe market is yours.";
    lede.textContent =
      "Your trial has ended. Keep the private swap market, roster matching, and alerts that move your career forward.";
    activate.textContent = previewMode ? "Preview only" : "Activate membership";
    refresh.hidden = false;
  }
  if (previewMode) {
    activate.textContent = "Activate membership";
  }
}

async function startCheckout() {
  if (previewMode) {
    toast("Preview mode: checkout is disabled. Open the live app to pay.");
    return;
  }
  if (checkoutPending) return;
  if (billing?.state === "comped" || billing?.state === "admin") {
    closeMembershipModal();
    return;
  }
  const button = byId("billingActivate");
  const error = byId("billingError");
  checkoutPending = true;
  if (button) {
    button.disabled = true;
    button.dataset.label = button.textContent;
    button.textContent = "Opening secure checkout…";
  }
  if (error) error.textContent = "";
  try {
    const result = await requestCheckout();
    if (result?.mock) {
      const data = await api.post("/api/billing/mock-activate", {});
      billing = data.billing;
      await finishCheckout();
      return;
    }
    if (!result?.url) {
      throw Object.assign(new Error("checkout_creation_failed"), {
        code: "checkout_creation_failed"
      });
    }
    // Hosted checkout in the same tab: reliable in every browser and on every
    // host (Polar's embed is blocked outside crewsouk.app and by popups).
    // Polar redirects back to /?checkout=success#membership after payment.
    window.location.assign(result.url);
  } catch (err) {
    showCheckoutError(err);
  } finally {
    checkoutPending = false;
    if (button) {
      button.disabled = false;
      button.textContent = button.dataset.label || "Activate membership";
    }
  }
}

async function requestCheckout() {
  try {
    return await api.post("/api/billing/checkout", { interval: billing?.intervals?.year?.configured === false ? "month" : "year" });
  } catch (error) {
    // A stale CSRF token is recoverable: refresh it from the session and retry
    // once instead of failing the whole checkout.
    if (error?.code === "invalid_csrf_token") {
      const session = await api.get("/api/session").catch(() => null);
      if (session?.csrfToken) {
        setCsrfToken(session.csrfToken);
        return await api.post("/api/billing/checkout", { interval: billing?.intervals?.year?.configured === false ? "month" : "year" });
      }
    }
    throw error;
  }
}

function showCheckoutError(error) {
  const node = byId("billingError");
  if (!node) return;
  const code = error?.code || "";
  if (code === "billing_not_configured") {
    node.textContent = "Checkout is not configured yet. Please try again shortly.";
  } else if (code === "billing_disabled") {
    node.textContent = "Membership checkout is not enabled yet.";
  } else if (code === "network_error") {
    node.textContent = "Network unavailable. Check your connection and try again.";
  } else if (code === "unauthorized" || code === "invalid_csrf_token") {
    node.textContent = "Your session expired. Please sign in again, then retry.";
  } else if (code === "rate_limited" || code === "too_many_requests") {
    node.textContent = "Too many attempts. Please wait a moment and try again.";
  } else if (code === "checkout_creation_failed") {
    node.textContent = "Checkout could not be created. Please try again in a moment.";
  } else if (code === "server_error" || /^http_5\d\d$/.test(code)) {
    node.textContent = "Checkout is temporarily unavailable. Please try again in a moment.";
  } else {
    node.textContent = "Could not open checkout. Please try again.";
  }
}

async function finishCheckout() {
  try {
    if (billing?.configured) {
      const data = await api.post("/api/billing/refresh", {});
      billing = data.billing;
    } else {
      const data = await api.get("/api/billing");
      billing = data.billing;
    }
  } catch {
    try {
      const data = await api.get("/api/billing");
      billing = data.billing;
    } catch {
      // keep the last known state
    }
  }
  renderSettingsCard();
  if (billing?.marketLocked) {
    const error = byId("billingError");
    if (error) {
      error.textContent =
        "Payment received. Access may take a few seconds. Tap Refresh access.";
    }
    const refresh = byId("billingRefresh");
    if (refresh) refresh.hidden = false;
    return;
  }
  const success = byId("billingSuccess");
  if (success) {
    const card = success.closest(".billing-card");
    if (card) card.scrollTop = 0;
    success.hidden = false;
  }
  window.dispatchEvent(new CustomEvent("crewsouk:billing-updated"));
  toast("Membership active. Welcome back inside.");
}

async function refreshAccess(showToast = false) {
  const button = byId("billingRefresh");
  const error = byId("billingError");
  if (button) button.disabled = true;
  if (error) error.textContent = "";
  try {
    let data;
    if (billing?.configured) {
      try {
        data = await api.post("/api/billing/refresh", {});
      } catch {
        data = await api.get("/api/billing");
      }
    } else {
      data = await api.get("/api/billing");
    }
    billing = data.billing;
    renderSettingsCard();
    if (!billing?.marketLocked) {
      await finishCheckout();
      return;
    }
    if (error) error.textContent = "No active membership found yet. If you just paid, wait a few seconds and try again.";
    if (showToast) toast("No active membership found yet.", "error");
  } catch (err) {
    if (error) error.textContent = "Could not refresh access. Try again.";
    if (showToast) toast("Could not refresh access.", "error");
  } finally {
    if (button) button.disabled = false;
  }
}

async function openPortal() {
  const error = byId("billingError");
  if (error) error.textContent = "";
  const tab = window.open("about:blank", "_blank");
  try {
    const result = await api.post("/api/billing/portal", {});
    if (result?.url && tab) tab.location.href = result.url;
    else if (result?.url) window.open(result.url, "_blank", "noopener");
    else tab?.close();
  } catch (err) {
    tab?.close();
    if (error) {
      error.textContent =
        err?.code === "billing_not_configured"
          ? "Billing portal is not configured yet."
          : "Could not open the billing portal. Try again.";
    }
  }
}

export function billingAccess() {
  return billing;
}
