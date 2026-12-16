import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";

import { GlassButton } from "../../glass/liquid-glass/glass-button";
import { GlassCard } from "../../glass/liquid-glass/glass-card";
import { GlassTabs, type GlassTabOption } from "../../glass/liquid-glass/glass-tabs";
import { GlassDropdownMenu, GlassDropdownMenuTrigger, GlassDropdownMenuContent, GlassDropdownMenuItem } from "../../glass/liquid-glass/glass-dropdown-menu";
import { GlassActionButton } from "../../glass/liquid-glass/glass-action-button";
import GlassDateReel from "../../glass/liquid-glass/glass-date-reel";
import { GlassSlideToConfirm } from "../../glass/liquid-glass/glass-slide-to-confirm";
import { Checkbox } from "../../glass/liquid-glass/controls/Checkbox";
import { Switch } from "../../glass/liquid-glass/controls/Switch";
import { browserSupportsWebAuthn, platformAuthenticatorIsAvailable, startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { PolarEmbedCheckout } from "@polar-sh/checkout/embed";
import { sweepPage, sweepFrom } from "../../glass/liquid-glass/glass-sweep";
import { ChainsWorldMap } from "./chains-map";
import { CenterMorphModal, CenterMorphModalContent } from "./components/ui/center-morph-modal";
import { SlidingNumber } from "./components/ui/sliding-number";


const SWEEP_GREEN = ["#009646", "#35ba00", "#8ceb5a", "#c4ff78"];

/** Play the liquid-glass sweep out of `host`; `during` lands behind the band. */
function playSuccessSweep(host: Element | null, during?: () => void, after?: () => void) {
  const change = () => {
    flushSync(() => {
      during?.();
    });
  };
  if (!host) {
    change();
    if (after) window.setTimeout(after, 400);
    return;
  }
  const from = sweepFrom(host, "center");
  const played = sweepPage({ ...from, colors: SWEEP_GREEN, work: Promise.resolve(), change });
  if (!played) change();
  if (after) window.setTimeout(after, played ? 3100 : 400);
}

/* ------------------------------------------------------------------ types */

type User = { id?: number; displayName?: string | null; username?: string | null; role?: string | null; pushPromptPending?: boolean } | null;
type Billing = { marketLocked?: boolean; [key: string]: unknown } | null;
type Session = { user: User; account?: SettingsAccount | null; csrfToken?: string | null; billing?: BillingInfo | null; freeze?: { active?: boolean; startAt?: string } | null };

type CalendarDay = {
  date: string;
  incoming?: boolean;
  incomingCodes?: string[];
  roster?: { category?: string; label?: string; codes?: string[] };
};
type CalendarPreview = {
  days?: CalendarDay[];
  startDate?: string;
  endDate?: string;
  incomingShape?: string;
  outgoingShape?: string;
  incomingShapeLabel?: string;
  outgoingShapeLabel?: string;
} | null;
type Match = {
  dateFit?: boolean;
  dateFitStatus?: string;
  reciprocalFit?: boolean;
  reciprocalFitStatus?: string;
  verdict?: string;
  hasRoster?: boolean;
  reason?: string;
  factors?: { status?: string; label: string; detail?: string }[];
  calendarPreview?: CalendarPreview;
} | null;

type Offer = {
  offerId: number;
  dutyCode?: string | null;
  route?: string | null;
  routeCodes?: string[];
  freighter?: boolean;
  startDate?: string | null;
  endDate?: string | null;
  flightStartDate?: string | null;
  flightEndDate?: string | null;
  leadIn?: string | null;
  leadOut?: string | null;
  tripShape?: string | null;
  tripShapeLabel?: string | null;
  continent?: string | null;
  continents?: string[];
  category?: string | null;
  tripKind?: string | null;
  compensation?: boolean;
  safetyPilot?: boolean;
  departure?: { time: string; confidence: string } | null;
  times?: string[];
  wantedText?: string | null;
  wantedRoutes?: string[];
  wantedTypes?: string[];
  wantedDates?: unknown[];
  conditionsText?: string | null;
  posterNote?: string | null;
  staffIdMasked?: string | null;
  staffIdVisible?: boolean;
  staffIdKnown?: boolean;
  flightInferred?: boolean;
  flightNote?: string | null;
  flightCandidates?: {
    flightNumber?: string | number;
    depTime?: string;
    arrTime?: string;
    depTimeUtc?: string;
    arrTimeUtc?: string;
    depIata?: string;
    arrIata?: string;
    days?: string[];
    durationMinutes?: number;
  }[];
  postedAt?: string | null;
  addedAt?: string | null;
  freshness?: string | null;
  expiresAt?: string | null;
  attributionStatus?: string | null;
  canEdit?: boolean;
  mutualMatches?: { offerId: number; label?: string; route?: string; dutyCode?: string }[];
  layoverCities?: { name?: string; url?: string }[];
  layoverDownloadUrl?: string | null;
  isYours?: boolean;
  match?: Match;
};
type Freeze = { active?: boolean; inWindow?: boolean; month?: string; startAt?: string; endAt?: string; rule?: string } | null;
type Market = { offers?: Offer[]; total?: number; locked?: boolean; lockedCount?: number; teaser?: Offer[]; billing?: Billing; freeze?: Freeze };
type RosterDuty = {
  id: number;
  category?: string;
  dutyCode?: string | null;
  flightNumber?: string | null;
  route?: string | null;
  routeCodes?: string[];
  startDate?: string | null;
  endDate?: string | null;
  times?: string[];
  selected?: boolean;
  archived?: boolean;
  dismissed?: boolean;
  uncertain?: boolean;
  flightDate?: string | null;
  evidence?: { manualSplit?: boolean; splitDate?: string; splitFrom?: string; uncertainReasons?: string[] } | null;
  inferredFlights?: { flightNumber?: string; depTime?: string; arrTime?: string; days?: string[] }[];
};
type Roster = {
  id: number;
  sourceId: string;
  status: string;
  rosterMonth?: string | null;
  requestedMonth?: string | null;
  archived?: boolean;
  uploadedAt?: string;
  imageUrl?: string | null;
  calendarRejected?: boolean;
  warnings?: string[];
  duties?: RosterDuty[];
  queueState?: string | null;
  sourceStatus?: string;
};
type RosterShareSettings = { contacts?: { email: string; role: string }[]; gender?: string | null } | null;

type Watch = {
  id: string;
  route?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  safetyPilot?: boolean;
  compensation?: boolean;
  augmenting?: boolean;
  deadheading?: boolean;
  freighter?: boolean;
  createdAt?: string;
};

type Filters = {
  dateFrom: string;
  dateTo: string;
  destination: string;
  status: string;
  match: string;
  compensation: boolean;
  safetyPilot: boolean;
  continent: string;
  tripType: string;
  sort: string;
};

const DEFAULT_FILTERS: Filters = {
  dateFrom: "",
  dateTo: "",
  destination: "",
  status: "active",
  match: "",
  compensation: false,
  safetyPilot: false,
  continent: "",
  tripType: "",
  sort: "fresh"
};

const TAB_SVG_PROPS = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true
};

const TABS: GlassTabOption<string>[] = [
  {
    value: "market",
    label: "Market",
    icon: (
      <svg {...TAB_SVG_PROPS}>
        <path d="M8 3 4 7l4 4" /><path d="M4 7h16" /><path d="m16 21 4-4-4-4" /><path d="M20 17H4" />
      </svg>
    )
  },
  {
    value: "roster",
    label: (
      <>
        <span className="hidden sm:inline">My roster</span>
        <span className="sm:hidden">Roster</span>
      </>
    ),
    icon: (
      <svg {...TAB_SVG_PROPS}>
        <rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" />
      </svg>
    )
  },
  {
    value: "chains",
    label: "Chains",
    icon: (
      <svg {...TAB_SVG_PROPS}>
        <circle cx="6" cy="6" r="2.1" /><circle cx="18" cy="6" r="2.1" /><circle cx="12" cy="18" r="2.1" /><path d="M7.5 7.7 10.7 16M16.5 7.7 13.3 16M8.2 6h7.6" />
      </svg>
    )
  },
  {
    value: "settings",
    label: "Settings",
    icon: (
      <svg {...TAB_SVG_PROPS}>
        <circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9c.14.34.4.64.74.84.34.2.72.3 1.1.3H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
      </svg>
    )
  }
];

const CONTINENTS = ["Middle East", "Asia", "Europe", "Africa", "Americas", "Oceania"];
const SAVED_SEARCH_KEY = "crewsouk_market_search_v2";
type SavedSearch = { filters: Filters; seen: number[] };

const DEMO_OFFERS: Offer[] = [
  {
    offerId: 1,
    dutyCode: "772",
    route: "DXB–CPT",
    routeCodes: ["DXB", "CPT"],
    startDate: "2026-12-15",
    endDate: "2026-12-18",
    continent: "Africa",
    continents: ["Africa"],
    departure: { time: "09:10", confidence: "exact" },
    compensation: true,
    isYours: true,
    staffIdMasked: "435309",
    staffIdKnown: true,
    wantedText: "Looking for a Europe turnaround.",
    conditionsText: "Same fleet preferred.",
    times: ["09:10", "16:45"],
    flightCandidates: [{ flightNumber: "772", depTime: "09:10", arrTime: "16:45", depIata: "DXB", arrIata: "CPT", days: ["Mon", "Wed", "Fri"] }],
    postedAt: "2026-12-10T08:00:00.000Z",
    freshness: "2026-12-10T08:00:00.000Z"
  },
  {
    offerId: 2,
    dutyCode: "516",
    route: "DXB–DEL",
    routeCodes: ["DXB", "DEL"],
    startDate: "2026-12-20",
    endDate: "2026-12-21",
    continent: "Asia",
    continents: ["Asia"],
    departure: { time: "02:40", confidence: "exact" },
    staffIdMasked: "••••••",
    staffIdKnown: true,
    postedAt: "2026-12-09T08:00:00.000Z",
    freshness: "2026-12-09T08:00:00.000Z"
  },
  {
    offerId: 3,
    dutyCode: "204",
    route: "BCN–MEX–BCN",
    routeCodes: ["BCN", "MEX", "BCN"],
    startDate: "2026-12-24",
    endDate: "2026-12-27",
    continent: "Europe",
    continents: ["Europe", "Americas"],
    compensation: true,
    staffIdMasked: "••••••",
    staffIdKnown: true,
    wantedText: "Anything to South America in January.",
    postedAt: "2026-12-08T08:00:00.000Z",
    freshness: "2026-12-08T08:00:00.000Z"
  }
];

/* -------------------------------------------------------------------- api */

let csrfToken: string | null = null;

async function api<T>(path: string, options: { method?: string; body?: unknown; cache?: RequestCache } = {}, retried = false): Promise<T> {
  const method = options.method || "GET";
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET" && csrfToken) headers["X-CSRF-Token"] = csrfToken;
  const response = await fetch(path, {
    method,
    credentials: "same-origin",
    headers,
    cache: options.cache,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });
  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!response.ok) {
    const code = (payload as { error?: string } | null)?.error || `http_${response.status}`;
    if (code === "invalid_csrf_token" && method !== "GET" && !retried) {
      const session = await fetch("/api/session", { credentials: "same-origin" })
        .then((result) => (result.ok ? result.json() : null))
        .catch(() => null);
      if (session?.csrfToken) {
        csrfToken = session.csrfToken;
        return api<T>(path, options, true);
      }
      if (session && !session.user) window.dispatchEvent(new Event("session-expired"));
    }
    const error = new Error(code) as Error & { status?: number; payload?: unknown };
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload as T;
}

/* ------------------------------------------------------------- auth shared */

const CLIENT_DEVICE_KEY = "swap_device_id";

function clientMetadata() {
  const nav = window.navigator;
  let deviceId = "";
  try {
    deviceId = localStorage.getItem(CLIENT_DEVICE_KEY) || "";
    if (!deviceId) {
      deviceId = typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
      localStorage.setItem(CLIENT_DEVICE_KEY, deviceId);
    }
  } catch {
    deviceId = "";
  }
  return {
    deviceId,
    screen: `${window.screen.width}x${window.screen.height}`,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "",
    language: nav.language || "",
    platform: (nav as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || nav.platform || "",
    touch: nav.maxTouchPoints > 0
  };
}

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  too_many_attempts: "Too many attempts. Wait a minute and try again.",
  too_many_login_attempts: "Too many attempts. Wait a minute and try again.",
  http_502: "The server is restarting. Please retry in a moment.",
  http_503: "The server is temporarily unavailable. Please retry in a moment.",
  http_504: "The server took too long to respond. Please retry.",
  missing_credentials: "Enter your username and password.",
  invalid_invite_code: "That invitation code is not valid.",
  invite_expired: "That invitation code has expired.",
  invite_exhausted: "That invitation code has already been used up.",
  invite_revoked: "That invitation code was revoked.",
  username_taken: "That username is already taken.",
  invalid_username: "Usernames must be exactly six digits (your staff number).",
  staff_number_taken: "That staff number is already linked to another account.",
  staff_number_required: "Add a six-digit staff number to continue.",
  invalid_staff_number: "Staff numbers must be exactly six digits.",
  invite_staff_number_mismatch: "This invitation is for a different staff number.",
  staff_number_or_email_required: "Enter a six-digit staff number or a valid email address.",
  duplicate_account_detected: "An account already exists for this device or network. Contact an admin if this is a mistake.",
  terms_required: "Please accept the Terms of Use and Privacy Policy to continue.",
  password_too_short: "Use a password with at least 8 characters.",
  password_needs_letter_and_number: "Use at least one letter and one number in your password.",
  password_too_long: "That password is too long.",
  invalid_current_password: "Your current password is incorrect.",
  invalid_reset_code: "That reset code is invalid or expired.",
  reset_email_unavailable: "This account has no six-digit staff number for an Emirates email.",
  reset_email_failed: "The reset email could not be sent. Try again or share the code privately.",
  invalid_credentials: "Incorrect username or password.",
  invalid_csrf_token: "Your session was refreshed. Please try again.",
  user_not_found: "Account not found.",
  user_inactive: "That account is inactive.",
  network_error: "Couldn’t reach the server. Check your connection and try again.",
  network_timeout: "The server took too long to respond. Please retry.",
  biometric_not_registered: "No biometric sign-in is saved for this staff number on this device. Sign in with your password, then add biometrics in Settings on this device.",
  biometric_wrong_origin: "Your biometric was saved for a different site address. Sign in with your password, remove it, and add it again on this address.",
  biometric_no_passkey: "No passkey was offered for this device. Enter your staff number and try again, or sign in with your password.",
  biometric_cancelled: "Biometric sign-in was cancelled. Try again or use your password.",
  biometric_failed: "Biometric sign-in failed. Try again or use your password.",
  biometric_no_user_verification: "Set up a screen lock, fingerprint, or face unlock on this device before using biometric sign-in.",
  webauthn_not_supported: "This browser does not support biometric sign-in. Use your password.",
  webauthn_challenge_expired: "The sign-in request expired. Try again.",
  webauthn_verification_failed: "Biometric verification failed. Try again or use your password.",
  webauthn_credential_exists: "This device is already registered for biometric sign-in.",
  webauthn_origin_not_allowed: "Biometric sign-in is saved for a different site address. Open https://crewsouk.app and try again.",
  credential_not_found: "That biometric credential no longer exists. Refresh and try again."
};

function authErrorText(error: unknown) {
  const code = (error as { message?: string })?.message || "network_error";
  return AUTH_ERROR_MESSAGES[code] || (error as Error)?.message || "Something went wrong.";
}

function biometricsSupported() {
  return typeof window !== "undefined" && browserSupportsWebAuthn();
}

function biometricLabel() {
  const ua = String(navigator.userAgent || "");
  if (/iPhone|iPad|iPod/i.test(ua)) return "Face ID / Touch ID";
  if (/Android/i.test(ua)) return "fingerprint / face unlock";
  return "passkey";
}

function passwordProblem(value: string) {
  if (!value || value.length < 8) return "Use a password with at least 8 characters.";
  if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) return "Use at least one letter and one number in your password.";
  if (value.length > 200) return "That password is too long.";
  return "";
}

function readInviteLink() {
  const url = new URL(location.href);
  const pathMatch = url.pathname.match(/\/invite\/([^/]+)\/?$/i);
  let rawCode = pathMatch ? pathMatch[1] : url.searchParams.get("invite") || "";
  try {
    rawCode = decodeURIComponent(rawCode);
  } catch {
    return null;
  }
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{3,63}$/.test(code)) return null;
  const staff = (url.searchParams.get("staff") || "").trim();
  return { code, staff: /^\d{6}$/.test(staff) ? staff : "" };
}

function readResetLink() {
  const url = new URL(location.href);
  const pathMatch = url.pathname.match(/\/reset\/([^/]+)\/?$/i);
  let rawCode = pathMatch ? pathMatch[1] : url.searchParams.get("reset") || "";
  try {
    rawCode = decodeURIComponent(rawCode);
  } catch {
    return null;
  }
  const code = rawCode.trim().toUpperCase();
  if (!/^RST-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) return null;
  const username = (url.searchParams.get("u") || url.searchParams.get("username") || "").trim().slice(0, 64);
  return { code, username };
}

function cleanAuthUrl(prefix: string, params: string[]) {
  const current = new URL(location.href);
  const clean = new URL(location.href);
  if (clean.pathname.startsWith(prefix)) clean.pathname = "/";
  params.forEach((param) => clean.searchParams.delete(param));
  clean.hash = "";
  const next = `${clean.pathname}${clean.search}${clean.hash}`;
  if (next !== `${current.pathname}${current.search}${current.hash}`) history.replaceState(null, "", next);
}

/* ------------------------------------------------------------------ dates */

const pad = (value: number) => String(value).padStart(2, "0");

function shortDate(iso?: string | null) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || "";
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    timeZone: "UTC"
  });
}

function formatRange(start?: string | null, end?: string | null) {
  const a = shortDate(start);
  const b = shortDate(end);
  if (!a) return "";
  if (!b || b === a) return a;
  return `${a} – ${b}`;
}

function tripShapeText(shape?: string | null) {
  const value = String(shape || "flight");
  return value
    .split("+")
    .map((part) => {
      if (part === "sby") return "SBY";
      if (part === "rest") return "Rest";
      if (part === "flight") return "flight";
      return part;
    })
    .join(" + ")
    .replace(/^./, (character) => character.toUpperCase());
}

function parseDmy(value: string): { iso: string | null; error: string | null } {
  const trimmed = String(value || "").trim();
  if (!trimmed) return { iso: null, error: null };
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (!match) return { iso: null, error: "Use DD/MM/YYYY for the dates." };
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return { iso: null, error: "Use a valid DD/MM/YYYY date." };
  }
  return { iso: `${year}-${pad(month)}-${pad(day)}`, error: null };
}

function dateRange(filters: Filters) {
  const from = parseDmy(filters.dateFrom);
  const to = parseDmy(filters.dateTo);
  let error = from.error || to.error || null;
  if (!error && from.iso && to.iso && from.iso > to.iso) error = "The start date is after the end date.";
  if (error) return { from: null as string | null, to: null as string | null, error };
  return { from: from.iso, to: to.iso, error: null as string | null };
}

function startsWithin72Hours(offer: Offer) {
  if (!offer.startDate) return false;
  const start = Date.parse(`${offer.startDate}T00:00:00+04:00`);
  if (!Number.isFinite(start)) return false;
  const delta = start - Date.now();
  return delta >= 0 && delta <= 72 * 60 * 60 * 1000;
}

function relativeTime(iso?: string | null) {
  if (!iso) return "";
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";
  const seconds = Math.max(1, Math.round((Date.now() - then) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function formatDateTime(iso?: string | null) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Dubai"
  });
}

function expiryCountdown(iso?: string | null) {
  if (!iso) return "";
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  const delta = at - Date.now();
  if (delta <= 0) return "Expires now";
  const hours = delta / 3_600_000;
  if (hours < 1) return "Expires in <1h";
  if (hours < 24) return `Expires in ${Math.ceil(hours)}h`;
  return `Expires in ${Math.ceil(hours / 24)}d`;
}

function formatPostedAt(iso?: string | null) {
  if (!iso) return "Not stated";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Not stated";
  return date.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

function formatWantedDates(list: unknown[]) {
  if (!Array.isArray(list)) return "";
  return list
    .map((item) => {
      if (typeof item === "string") return shortDate(item);
      if (item && typeof item === "object") {
        const value = item as { startDate?: string; endDate?: string };
        if (value.startDate) return formatRange(value.startDate, value.endDate || value.startDate);
      }
      return "";
    })
    .filter(Boolean)
    .join(" or ");
}

function wantedDisplayText(offer: Offer) {
  const toText = (value: unknown) => {
    if (typeof value === "string") return value;
    if (value && typeof value === "object") {
      const obj = value as { route?: string; code?: string; name?: string; type?: string };
      return obj.route || obj.code || obj.name || obj.type || "";
    }
    return "";
  };
  const routes = Array.isArray(offer.wantedRoutes)
    ? offer.wantedRoutes.map((route) => toText(route).trim()).filter(Boolean)
    : [];
  const types = Array.isArray(offer.wantedTypes)
    ? [...new Set(offer.wantedTypes.map((type) => toText(type).toUpperCase()).filter(Boolean))]
    : [];
  const text = String(offer.wantedText || "")
    .replace(/\b\d{6}\b/g, " ")
    .replace(/[•*]{6}/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
  const routeLabel = routes.join(" or ");
  const typeLabel = types.join("/");
  const codes = new Set<string>();
  for (const route of routes) {
    for (const code of route.toUpperCase().split(/[^A-Z]+/)) {
      if (code.length === 3) codes.add(code);
    }
  }
  let leftover = text
    .replace(/\b(?:looking|for|want|wanted|need|needed|prefer|iso|in|search|of|seeking|any|anyone|anybody|have|has|got|anything|to|get|or|and)\b/gi, " ")
    .replace(/\b\d{6}\b/g, " ")
    .replace(/\b[A-Z]{3}\b/gi, (code) => (codes.has(code.toUpperCase()) ? " " : code));
  for (const type of types) leftover = leftover.replace(new RegExp(`\\b${type}\\b`, "gi"), " ");
  leftover = leftover.replace(/[^A-Za-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  const structured = [routeLabel, typeLabel].filter(Boolean);
  const onlyStructured = structured.length > 0 && !leftover;
  const bits: string[] = [];
  if (onlyStructured) bits.push(structured.join(" · "));
  else if (text) bits.push(text);
  const wantedDates = formatWantedDates(offer.wantedDates || []);
  if (wantedDates) bits.push(wantedDates);
  if (!onlyStructured && text) {
    const upper = text.toUpperCase();
    if (routeLabel && !upper.includes(routeLabel.toUpperCase())) bits.push(routeLabel);
    if (typeLabel && !upper.includes(typeLabel.toUpperCase())) bits.push(typeLabel);
  }
  return bits
    .filter(Boolean)
    .map((bit) => String(bit).replace(/\[object Object\]/gi, "").replace(/\s{2,}/g, " ").trim())
    .filter(Boolean)
    .join(" · ");
}

/* -------------------------------------------------------------- filtering */

function matchesCriteria(offer: Offer, criteria: Filters, range: { from: string | null; to: string | null; error: string | null }) {
  if (range.error) return false;
  if (range.from && range.to) {
    if (!offer.startDate || !offer.endDate) return false;
    if (offer.startDate < range.from || offer.endDate > range.to) return false;
  } else if (range.from) {
    if (offer.startDate !== range.from) return false;
  } else if (range.to) {
    if (offer.endDate !== range.to) return false;
  }
  const destination = criteria.destination.trim().toUpperCase();
  if (destination && !offer.routeCodes?.includes(destination) && !offer.route?.includes(destination)) return false;
  if (
    criteria.continent &&
    !(offer.continents || []).includes(criteria.continent) &&
    (offer.continent || "Unknown") !== criteria.continent
  ) {
    return false;
  }
  if (criteria.tripType === "freighter") {
    if (!offer.freighter) return false;
  } else if (criteria.tripType && (offer.tripKind || "unknown") !== criteria.tripType) return false;
  if (criteria.status === "expiring" && !startsWithin72Hours(offer)) return false;
  if (criteria.match && offer.match?.verdict !== criteria.match) return false;
  if (criteria.compensation && !offer.compensation) return false;
  if (criteria.safetyPilot && !offer.safetyPilot) return false;
  return true;
}

function mergeOfferSnapshot(previous: Offer[], next: Offer[]): Offer[] {
  const previousById = new Map(previous.map((offer) => [Number(offer.offerId), offer]));
  const nextIds = new Set(next.map((offer) => Number(offer.offerId)));
  let changed = previous.length !== next.length;
  const merged = next.map((offer) => {
    const old = previousById.get(Number(offer.offerId));
    if (!old) {
      changed = true;
      return offer;
    }
    if (JSON.stringify(old) === JSON.stringify(offer)) return old;
    changed = true;
    return offer;
  });
  if (!changed) {
    for (const offer of previous) {
      if (!nextIds.has(Number(offer.offerId))) {
        changed = true;
        break;
      }
    }
  }
  return changed ? merged : previous;
}

function sortOffers(list: Offer[], sort: string) {
  const ordered = [...list];
  if (sort === "added") {
    ordered.sort((a, b) => String(b.addedAt || b.freshness || "").localeCompare(String(a.addedAt || a.freshness || "")) || b.offerId - a.offerId);
  } else if (sort === "fresh") {
    ordered.sort((a, b) => String(b.postedAt || "").localeCompare(String(a.postedAt || "")) || b.offerId - a.offerId);
  } else if (sort === "date-asc") {
    ordered.sort(
      (a, b) =>
        String(a.startDate || "9999-12-31").localeCompare(String(b.startDate || "9999-12-31")) ||
        a.offerId - b.offerId
    );
  } else if (sort === "date-desc") {
    ordered.sort(
      (a, b) =>
        String(b.startDate || "0000-01-01").localeCompare(String(a.startDate || "0000-01-01")) ||
        a.offerId - b.offerId
    );
  }
  return ordered;
}

/* ------------------------------------------------------------------- ui */

const ToastContext = createContext<(message: string) => void>(() => {});

function Badge({ kind = "neutral", children }: { kind?: string; children: ReactNode }) {
  const tone =
    kind === "fit"
      ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
      : kind === "conflict"
        ? "bg-red-500/15 text-red-800 dark:text-red-200"
        : kind === "possible" || kind === "expiring"
          ? "bg-amber-400/20 text-amber-900 dark:text-amber-100"
          : kind === "compensation"
            ? "bg-amber-400/25 text-amber-900 dark:text-amber-100"
            : "bg-black/[0.06] text-neutral-800 dark:bg-white/10 dark:text-neutral-100";
  const dot = ["fit", "possible", "conflict", "expiring"].includes(kind);
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${tone}`}>
      {dot && <span className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

function matchBadge(match?: Match) {
  if (!match) return null;
  if (match.verdict === "fit") return <Badge kind="fit">Perfect day-for-day match</Badge>;
  if (match.verdict === "conflict") return <Badge kind="conflict">Conflict</Badge>;
  if (match.hasRoster) return null;
  return <Badge kind="possible">Possible — upload or check your roster</Badge>;
}

function expiryPill(offer: Offer) {
  if (!offer.expiresAt) return null;
  const at = Date.parse(offer.expiresAt);
  if (!Number.isFinite(at)) return null;
  const delta = at - Date.now();
  if (delta <= 0 || delta > 72 * 3600 * 1000) return null;
  return (
    <span title={`This offer leaves the Market at ${formatDateTime(offer.expiresAt)} (24 hours before the duty, Dubai time).`}>
      <Badge kind="expiring">{expiryCountdown(offer.expiresAt)}</Badge>
    </span>
  );
}

function fitChip(label: string, fit?: boolean, status?: string) {
  if (fit) return <Badge kind="fit">{label}: fit</Badge>;
  if (status === "conflict") return <Badge kind="conflict">{label}: conflict</Badge>;
  if (label === "Date fit") {
    return <Badge kind="possible">{status === "possible" ? "Date fit: possible" : "Date fit: check roster"}</Badge>;
  }
  return <Badge kind="possible">Requested duty: check details</Badge>;
}

function MatchFactors({ factors }: { factors: NonNullable<Match>["factors"] }) {
  if (!factors?.length) return null;
  return (
    <ul className="flex flex-col gap-1 text-xs">
      {factors.map((factor, index) => (
        <li key={index} className="flex items-start gap-2">
          <span
            className={`mt-1 size-1.5 shrink-0 rounded-full ${
              factor.status === "fit" ? "bg-emerald-500" : factor.status === "conflict" ? "bg-red-500" : "bg-amber-500"
            }`}
          />
          <span>
            <span className="font-semibold">{factor.label}: </span>
            <span>{factor.detail || ""}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function ComparePreview({ preview, compact = false }: { preview: CalendarPreview; compact?: boolean }) {
  if (!preview?.days?.length) return null;
  const incomingLabel = preview.incomingShapeLabel || tripShapeText(preview.incomingShape || "flight");
  const outgoingLabel = preview.outgoingShapeLabel || tripShapeText(preview.outgoingShape || "flight");
  const restTone = "border-[#6b5b95]/50 bg-[#6b5b95]/20 text-[#3b2f60] dark:border-[#b9a7e6]/40 dark:bg-[#6b5b95]/30 dark:text-[#ece5ff]";
  const sbyTone = "border-cyan-500/45 bg-cyan-400/20 text-cyan-900 dark:border-cyan-300/40 dark:bg-cyan-400/15 dark:text-cyan-100";
  const headerTone = (kind?: string | null, incoming?: boolean) =>
    kind === "rest"
      ? "bg-[#6b5b95]/20 text-[#3b2f60] dark:bg-[#6b5b95]/30 dark:text-[#ece5ff]"
      : kind === "sby"
        ? "bg-cyan-400/20 text-cyan-900 dark:bg-cyan-400/15 dark:text-cyan-100"
        : incoming
          ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
          : "bg-black/[0.04] text-neutral-600 dark:bg-white/5 dark:text-neutral-300";
  return (
    <div className={`overflow-hidden rounded-xl border border-white/40 bg-white/20 dark:border-white/10 dark:bg-white/[0.04] ${compact ? "p-2" : "p-3"}`}>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <strong className="text-xs font-bold text-neutral-800 dark:text-neutral-100">Compare</strong>
        {!compact && <span className="text-[10px] text-neutral-500 dark:text-neutral-400">One day either side</span>}
      </div>
      <div className="grid gap-1" style={{ gridTemplateColumns: `minmax(4.1rem,auto) repeat(${preview.days.length}, minmax(0,1fr))` }}>
        <div />
        {preview.days.map((day) => (
          <div
            key={`head-${day.date}`}
            className={`flex flex-col items-center rounded-md px-1 py-1 text-[10px] ${headerTone(day.incomingKind, day.incoming)}`}
          >
            <span className="font-bold uppercase">{new Date(`${day.date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" })}</span>
            <strong className="tabular-nums">{day.date.slice(8, 10)}</strong>
            <span>{day.date.slice(5, 7)}</span>
          </div>
        ))}
        <div className="flex flex-col justify-center pr-1 text-[9px] font-bold uppercase leading-tight tracking-wide text-neutral-500 dark:text-neutral-400">
          <span>Other</span>
          <span className="text-[8px] font-semibold normal-case tracking-normal opacity-80">{incomingLabel}</span>
        </div>
        {preview.days.map((day) => (
          <div
            key={`offer-${day.date}`}
            className={`flex min-h-8 items-center justify-center rounded-md border px-1 text-[10px] font-bold ${
              day.incomingKind === "rest"
                ? restTone
                : day.incomingKind === "sby"
                  ? sbyTone
                  : day.incoming
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                    : "border-dashed border-black/10 text-transparent dark:border-white/10"
            }`}
          >
            {(day.incomingCodes || []).join(" ") || (day.incoming ? "Duty" : "")}
          </div>
        ))}
        <div className="flex flex-col justify-center pr-1 text-[9px] font-bold uppercase leading-tight tracking-wide text-neutral-500 dark:text-neutral-400">
          <span>Yours</span>
          <span className="text-[8px] font-semibold normal-case tracking-normal opacity-80">{outgoingLabel}</span>
        </div>
        {preview.days.map((day) => {
          const category = day.roster?.category || "free";
          const leadKind = day.roster?.leadKind;
          const tone =
            leadKind === "rest"
              ? restTone
              : leadKind === "sby"
                ? sbyTone
                : category === "outgoing"
                  ? "border-amber-500/50 bg-amber-300/45 text-amber-950 shadow-[inset_0_0_0_1px_rgba(245,183,60,0.25)] dark:border-amber-300/40 dark:bg-amber-400/20 dark:text-amber-100"
                  : category === "flight"
                    ? "bg-cyan-500/15 text-cyan-900 dark:text-cyan-100"
                    : category === "off"
                      ? "bg-neutral-500/10 text-neutral-700 dark:text-neutral-300"
                      : category === "sim"
                        ? "bg-amber-400/20 text-amber-900 dark:text-amber-100"
                        : "border-dashed border-black/10 bg-black/[0.02] text-neutral-500 dark:border-white/10 dark:bg-white/[0.02] dark:text-neutral-400";
          return (
            <div key={`roster-${day.date}`} className={`flex min-h-8 items-center justify-center rounded-md border border-transparent px-1 text-[10px] font-semibold ${tone}`}>
              {((day.roster?.codes || []).join(" ") || day.roster?.label || "Free").slice(0, 10)}
            </div>
          );
        })}
      </div>
      {!compact && <p className="mt-2 text-[10px] text-neutral-500 dark:text-neutral-400">This is how we read your roster. Days we can't read are never treated as free.</p>}
    </div>
  );
}

function MutualMatches({ offer, onOpen }: { offer: Offer; onOpen: (id: number) => void }) {
  const matches = Array.isArray(offer.mutualMatches) ? offer.mutualMatches : [];
  if (!matches.length) return null;
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-white/40 bg-white/20 p-3 text-sm dark:border-white/10 dark:bg-white/[0.04]">
      <strong>Possible mutual swap</strong>
      <span className="text-xs text-neutral-500 dark:text-neutral-400">Both offers match what the other is asking for. Open the other offer to compare.</span>
      <div className="flex flex-wrap gap-2">
        {matches.map((match) => (
          <button
            key={match.offerId}
            type="button"
            className="rounded-full bg-white/50 px-3 py-1 text-xs font-semibold hover:bg-white/70 dark:bg-white/10 dark:hover:bg-white/15"
            onClick={() => onOpen(match.offerId)}
          >
            Offer #{match.offerId} · {match.label || match.route || match.dutyCode || "duty"}
          </button>
        ))}
      </div>
    </div>
  );
}

function LayoverPromo() {
  const key = "crewsouk_layover_promo_dismissed_until";
  const [dismissed, setDismissed] = useState(() => {
    try {
      return Number(localStorage.getItem(key) || 0) > Date.now();
    } catch {
      return false;
    }
  });
  if (dismissed) return null;
  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(key, String(Date.now() + 7 * 24 * 3600 * 1000));
    } catch {
      // ignore
    }
  };
  return (
    <div className="relative">
      <div className="relative overflow-hidden rounded-2xl border border-[#e5d197] border-l-4 border-l-[#b8960c] bg-[linear-gradient(135deg,#fffdf7,#fbf0cf)] px-4 py-3 text-neutral-900 shadow-[0_14px_30px_-24px_rgba(138,105,0,0.55)] dark:border-white/10 dark:border-l-amber-500/70 dark:bg-[linear-gradient(135deg,#241f14,#1a1812)] dark:text-neutral-100">
        <span aria-hidden className="pointer-events-none absolute -right-8 -bottom-16 size-44 rounded-full border border-dashed border-[#b8960c]/30" />
        <div className="relative min-w-0 pr-28">
          <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#8a6900] dark:text-amber-200/80">From the crew behind this market</div>
          <div className="mt-0.5 font-serif text-2xl font-semibold tracking-tight text-neutral-900 dark:text-white">
            Layover<span className="text-[#b8960c] dark:text-amber-400">Loop</span>
          </div>
          <div className="mt-1 text-sm font-bold text-neutral-800 dark:text-neutral-200">Your next favorite layover app.</div>
        </div>
        <div className="absolute bottom-2.5 right-2.5 z-10">
          <GlassActionButton
            type="button"
            material="clear"
            size="sm"
            className="text-[#8a6900]! focus-visible:ring-0! focus-visible:ring-offset-0!"
            pendingLabel="Opening"
            successLabel="Done"
            onAction={async () => {
              await new Promise((resolve) => setTimeout(resolve, 1400));
              window.open("https://layoverloop.app/download", "_blank", "noopener,noreferrer");
              await new Promise((resolve) => setTimeout(resolve, 400));
            }}
          >
            Get it
          </GlassActionButton>
        </div>
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss LayoverLoop promotion"
        className="absolute -right-2 -top-2 z-20 grid size-8 place-items-center rounded-full border border-[#b8960c]/40 bg-white text-base font-bold text-[#6b4f00] shadow-md dark:bg-neutral-900 dark:text-amber-200"
      >
        ×
      </button>
    </div>
  );
}

function FreezeBanner({ freeze }: { freeze: NonNullable<Freeze> }) {
  const flakes = [
    { left: "8%", size: 14, duration: 9, delay: 0 },
    { left: "22%", size: 10, duration: 11, delay: 1.5 },
    { left: "38%", size: 18, duration: 8, delay: 0.8 },
    { left: "54%", size: 12, duration: 12, delay: 2.2 },
    { left: "70%", size: 16, duration: 10, delay: 0.4 },
    { left: "86%", size: 11, duration: 13, delay: 1.2 }
  ];
  return (
    <div className="freeze-pro p-5">
      <span aria-hidden className="freeze-sheen" />
      <div className="freeze-snow" aria-hidden="true">
        {flakes.map((flake, index) => (
          <span
            key={index}
            className="freeze-flake"
            style={{ left: flake.left, fontSize: `${flake.size}px`, animationDuration: `${flake.duration}s`, animationDelay: `${flake.delay}s` }}
          >
            ❄
          </span>
        ))}
      </div>
      <div className="relative z-20 flex flex-col gap-2" style={{ textShadow: "0 1px 2px rgba(0,0,0,0.28)" }}>
        <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold uppercase tracking-[0.18em] text-sky-100">
          <span className="rounded-full bg-white/15 px-2.5 py-1">Freeze period</span>
          <span className="rounded-full bg-emerald-300/20 px-2.5 py-1 text-emerald-100">Active now</span>
        </div>
        <h3 className="text-xl font-bold tracking-tight text-white">Roster freeze is in effect</h3>
        <p className="max-w-2xl text-sm text-white/90">
          Only duties that are <strong>exactly identical in days</strong> can be swapped. Different dates or routes are on hold until the roster is published.
        </p>
        {freeze.startAt && <p className="text-xs text-sky-100/70">Started {formatDateTime(freeze.startAt)}</p>}
      </div>
    </div>
  );
}

function LayoverLine({ cities }: { cities: { name?: string; url?: string }[] }) {
  if (!cities.length) return null;
  return (
    <p className="text-xs opacity-70">
      Check out colleagues’ tips for{" "}
      {cities.map((city, index) => (
        <span key={city.url || city.name || index}>
          {index > 0 ? (index === cities.length - 1 ? " or " : ", ") : ""}
          {city.url ? (
            <a href={city.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
              {city.name}
            </a>
          ) : (
            city.name
          )}
        </span>
      ))}{" "}
      on LayoverLoop
    </p>
  );
}

function CardMeta({ offer }: { offer: Offer }) {
  const wanted = wantedDisplayText(offer);
  return (
    <div className="grid gap-1.5 text-sm text-neutral-700 dark:text-neutral-300">
      {offer.compensation && (
        <div>
          <Badge kind="compensation">💰 Compensation offered</Badge>
        </div>
      )}
      {offer.safetyPilot && (
        <div>
          <Badge kind="possible">Safety pilot</Badge>
        </div>
      )}
      {offer.freighter && (
        <div>
          <Badge kind="neutral">Freighter (DWC)</Badge>
        </div>
      )}
      {offer.posterNote && (
        <div>
          <strong className="text-neutral-900 dark:text-white">Poster note: </strong>
          <span>{offer.posterNote}</span>
        </div>
      )}
      {wanted && (
        <div>
          <strong className="text-neutral-900 dark:text-white">Wanted: </strong>
          <span>{wanted}</span>
        </div>
      )}
      {offer.conditionsText && (
        <div>
          <strong className="text-neutral-900 dark:text-white">Conditions: </strong>
          <span>{offer.conditionsText}</span>
        </div>
      )}
      {offer.layoverCities?.length ? <LayoverLine cities={offer.layoverCities} /> : null}
      <div>
        <strong className="text-neutral-900 dark:text-white">Staff ID: </strong>
        <span>{offer.staffIdMasked || "Not shown"}</span>
        {!offer.staffIdVisible && (
          <span className="text-xs text-neutral-500 dark:text-neutral-400">
            {offer.staffIdKnown ? " · Masked. Referral verification required." : " · Not included in this post."}
          </span>
        )}
      </div>
    </div>
  );
}

function OfferCard({ offer, onOpen, isAdmin, onEdit, onScreenshot }: { offer: Offer; onOpen: (id: number) => void; isAdmin?: boolean; onEdit?: (id: number) => void; onScreenshot?: (id: number) => void }) {
  /* Live updates are applied by MarketView without remounting existing cards. */
  const date = formatRange(offer.startDate, offer.endDate);
  const departure = offer.departure?.confidence === "exact" ? offer.departure.time : null;
  const inferredNumbers = offer.dutyCode ? [] : (offer.flightCandidates || []).map((candidate) => candidate.flightNumber).filter(Boolean);
  const match = offer.match || {};
  const dateColor = match.dateFit ? "green" : match.dateFitStatus === "conflict" ? "red" : "yellow";
  const hasWanted = Boolean(offer.wantedText || offer.wantedRoutes?.length || offer.wantedTypes?.length);
  const reciprocalColor = hasWanted ? (match.reciprocalFit ? "green" : match.reciprocalFitStatus === "conflict" ? "red" : "yellow") : null;
  const anyRed = dateColor === "red" || reciprocalColor === "red";
  const anyGreen = dateColor === "green" || reciprocalColor === "green";
  const bothYellow = dateColor === "yellow" && (reciprocalColor === null || reciprocalColor === "yellow");
  const showCompare = Boolean(match.calendarPreview?.days?.length) && !anyRed && (anyGreen || bothYellow);
  const title = offer.dutyCode ? (
    <span className="text-2xl font-bold tracking-tight text-neutral-900 dark:text-white">{offer.dutyCode}</span>
  ) : offer.category === "off" ? (
    <span className="text-2xl font-bold tracking-tight text-neutral-900 dark:text-white">OFF</span>
  ) : offer.category === "training" ? (
    <span className="text-2xl font-bold tracking-tight text-neutral-900 dark:text-white">TRAINING</span>
  ) : (
    <span className="text-2xl font-bold tracking-tight text-neutral-900 dark:text-white">{offer.route || "Duty needs review"}</span>
  );

  return (
    <GlassCard tint={0.56} data-offer-id={offer.offerId} className="group relative flex w-full flex-col gap-3 overflow-hidden p-5 drop-shadow-[0_18px_22px_rgba(10,40,54,0.22)]">
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-[3px] bg-[linear-gradient(180deg,#f5b73c,#2f8fa1_55%,#123c50)]" />
      <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[inherit] bg-[radial-gradient(120%_80%_at_100%_0%,rgba(165,121,26,0.14),transparent_46%)] opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
      {offer.isYours && (
        <span aria-hidden className="pointer-events-none absolute -right-10 top-4 z-10 rotate-45 bg-emerald-500 px-10 py-0.5 text-[9px] font-extrabold uppercase tracking-widest text-white shadow-md">
          Yours
        </span>
      )}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-2">
          {title}
          {offer.route && offer.dutyCode && (
            <span className="text-sm font-semibold tracking-wide text-neutral-700 dark:text-neutral-200">{offer.route}</span>
          )}
        </div>
        {offer.continent && (
          <span className="shrink-0 rounded-full bg-black/[0.05] px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-neutral-700 dark:bg-white/10 dark:text-neutral-200">
            {offer.continent}
          </span>
        )}
      </div>

      {offer.flightInferred && inferredNumbers.length >= 2 && (
        <div>
          <Badge kind="neutral">Flight not specified</Badge>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/10 pb-2 dark:border-white/10">
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">Dates</span>
          <span className="text-sm font-semibold tabular-nums">{date}</span>
          {offer.tripShape && offer.tripShape !== "flight" && (
            <span className="rounded-full border border-[#c8a45c]/40 bg-[#c8a45c]/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#7a5a14] dark:border-[#c8a45c]/30 dark:text-[#e7c77c]">
              {offer.tripShapeLabel || tripShapeText(offer.tripShape)}
            </span>
          )}
          {offer.flightStartDate && offer.startDate && offer.flightStartDate !== offer.startDate && (
            <span className="text-[10px] font-semibold text-neutral-500 dark:text-neutral-400">
              Flight {formatRange(offer.flightStartDate, offer.flightEndDate || offer.flightStartDate)}
            </span>
          )}
          {departure && (
            <span className="border-l border-black/10 pl-2 text-base font-bold tabular-nums dark:border-white/10" title="Local departure time">
              STD: {departure} L
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {expiryPill(offer)}
          {matchBadge(offer.match)}
        </div>
      </div>

      <CardMeta offer={offer} />

      {(Boolean(match.hasRoster) || showCompare || Boolean(match.reason)) && (
      <div className="flex flex-col gap-2 border-t border-black/10 pt-2 dark:border-white/10">
        {Boolean(match.hasRoster) && (
          <>
            <div className="flex flex-wrap gap-2">
              {fitChip("Date fit", match.dateFit, match.dateFitStatus)}
              {hasWanted && fitChip("Requested duty", match.reciprocalFit, match.reciprocalFitStatus)}
            </div>
            <MatchFactors factors={match.factors} />
          </>
        )}
        {showCompare && <ComparePreview preview={match.calendarPreview} compact />}
        {match.reason && !(match.factors && match.factors.length) && (
          <div className="text-xs text-neutral-600 dark:text-neutral-300">{match.reason}</div>
        )}
      </div>
      )}

      <MutualMatches offer={offer} onOpen={onOpen} />

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/10 pt-3 text-xs text-neutral-500 dark:border-white/10 dark:text-neutral-400">
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          {relativeTime(offer.freshness) && <span>Updated {relativeTime(offer.freshness)}</span>}
          <span>Offer #{offer.offerId}</span>
          {offer.attributionStatus === "provisional" && <span className="text-amber-700 dark:text-amber-300">Poster's staff ID not yet confirmed</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <GlassButton size="sm" onClick={() => onOpen(offer.offerId)}>
            Details
          </GlassButton>
          {isAdmin && onScreenshot && (
            <GlassButton size="sm" onClick={() => onScreenshot(offer.offerId)}>
              View screenshot
            </GlassButton>
          )}
          {isAdmin && onEdit && (
            <GlassButton size="sm" onClick={() => onEdit(offer.offerId)}>
              Edit offer
            </GlassButton>
          )}
        </div>
      </div>
    </GlassCard>
  );
}

/* ------------------------------------------------------------- detail */

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const WEEKDAY_ORDER: Record<string, number> = {
  mon: 0, monday: 0, tue: 1, tues: 1, tuesday: 1, wed: 2, wednesday: 2,
  thu: 3, thur: 3, thurs: 3, thursday: 3, fri: 4, friday: 4, sat: 5, saturday: 5, sun: 6, sunday: 6
};
function sortWeekdays(days: string[]) {
  const found = new Map<number, string>();
  const others: string[] = [];
  for (const raw of days) {
    const key = String(raw || "").trim();
    if (!key) continue;
    const index = WEEKDAY_ORDER[key.toLowerCase()];
    if (index !== undefined) found.set(index, WEEKDAYS[index]);
    else others.push(key);
  }
  const ordered = [...found.entries()].sort((a, b) => a[0] - b[0]).map(([, label]) => label);
  return [...ordered, ...others];
}

function FlightClock({ dep, arr, depUtc, arrUtc, durationMinutes }: { dep: string; arr: string; depUtc?: string; arrUtc?: string; durationMinutes?: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dark = document.documentElement.dataset.theme === "dark";
    const ink = dark ? "rgba(255,255,255,0.92)" : "rgba(16,34,46,0.9)";
    const muted = dark ? "rgba(255,255,255,0.4)" : "rgba(16,34,46,0.3)";
    const face = dark ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.6)";
    const edge = dark ? "rgba(255,255,255,0.16)" : "rgba(16,34,46,0.1)";
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = 220;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    const cx = size / 2;
    const cy = size / 2;
    const r = size / 2 - 14;
    const toMin = (value?: string) => {
      const match = /^(\d{1,2}):(\d{2})$/.exec(value || "");
      return match ? (Number(match[1]) * 60 + Number(match[2])) % 1440 : null;
    };
    const depMin = toMin(dep);
    const arrMin = toMin(arr);
    const depUtcMin = toMin(depUtc);
    const arrUtcMin = toMin(arrUtc);
    const offset = (local: number | null, utc: number | null) => (local === null || utc === null ? null : (local - utc + 1440) % 1440);
    const depOffset = offset(depMin, depUtcMin);
    const arrOffset = offset(arrMin, arrUtcMin);
    const isDay = (local: number | null, utc: number | null, off: number | null) => {
      if (local === null) return true;
      if (utc !== null && off !== null) {
        // Local sunrise/sunset approximated at 06:00/18:00, shifted into UTC by the station offset.
        const sunriseUtc = (360 - off + 1440) % 1440;
        const sunsetUtc = (1080 - off + 1440) % 1440;
        if (sunriseUtc < sunsetUtc) return utc >= sunriseUtc && utc < sunsetUtc;
        return utc >= sunriseUtc || utc < sunsetUtc;
      }
      return local >= 360 && local < 1080;
    };
    const depDay = isDay(depMin, depUtcMin, depOffset);
    const arrDay = isDay(arrMin, arrUtcMin, arrOffset);
    const dayGold = "#f0c25a";
    const dayGoldDeep = "#d9a12b";
    const nightTeal = "#0b4a52";
    const nightTealLight = "#2f8fa1";
    const startColor = depDay ? dayGold : nightTeal;
    const endColor = arrDay ? dayGoldDeep : nightTealLight;
    const glowColor = depDay || arrDay ? "rgba(240,194,90,0.5)" : "rgba(47,143,161,0.45)";
    const pm = depMin !== null && depMin >= 720;
    const majorLabels = pm ? [12, 15, 18, 21] : [12, 3, 6, 9];
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = face;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = edge;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, r - 2.5, 0, Math.PI * 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = dark ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.85)";
    ctx.stroke();
    for (let i = 0; i < 12; i += 1) {
      const angle = (i / 12) * Math.PI * 2 - Math.PI / 2;
      const majorIndex = i / 3;
      const major = i % 3 === 0;
      const outer = r - 4;
      const inner = r - (major ? 15 : 8);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
      ctx.lineTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
      ctx.lineWidth = major ? 2.6 : 1.2;
      ctx.strokeStyle = major ? ink : muted;
      ctx.stroke();
      if (major) {
        ctx.font = "700 11px ui-sans-serif, system-ui, sans-serif";
        ctx.fillStyle = ink;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(majorLabels[majorIndex]), cx + Math.cos(angle) * (r - 27), cy + Math.sin(angle) * (r - 27));
      }
    }
    if (depMin !== null && arrMin !== null) {
      const startAngle = ((depMin % 720) / 720) * Math.PI * 2 - Math.PI / 2;
      let duration = (arrMin - depMin + 1440) % 1440;
      if (duration === 0) duration = 1440;
      const utcDuration =
        depUtcMin !== null && arrUtcMin !== null
          ? (arrUtcMin - depUtcMin + 1440) % 1440 || 1440
          : null;
      const apiDuration =
        Number.isFinite(durationMinutes) && Number(durationMinutes) > 0
          ? Number(durationMinutes)
          : null;
      const totalMinutes = apiDuration ?? utcDuration ?? duration;
      const endAngle =
        startAngle + (Math.min(totalMinutes, 720) / 720) * Math.PI * 2;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r - 20, startAngle, endAngle, false);
      ctx.lineWidth = 14;
      ctx.lineCap = "round";
      ctx.strokeStyle = glowColor;
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = 16;
      ctx.stroke();
      ctx.restore();
      const sx = cx + Math.cos(startAngle) * (r - 20);
      const sy = cy + Math.sin(startAngle) * (r - 20);
      const ex = cx + Math.cos(endAngle) * (r - 20);
      const ey = cy + Math.sin(endAngle) * (r - 20);
      const gradient = ctx.createLinearGradient(sx, sy, ex, ey);
      gradient.addColorStop(0, startColor);
      gradient.addColorStop(1, endColor);
      ctx.beginPath();
      ctx.arc(cx, cy, r - 20, startAngle, endAngle, false);
      ctx.lineWidth = 8;
      ctx.lineCap = "round";
      ctx.strokeStyle = gradient;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(sx, sy, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = startColor;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(ex, ey, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = endColor;
      ctx.fill();
      const hours = Math.floor(totalMinutes / 60);
      const minutes = totalMinutes % 60;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "800 24px ui-sans-serif, system-ui, sans-serif";
      ctx.fillStyle = depDay && arrDay ? "#b8860b" : !depDay && !arrDay ? "#2f8fa1" : "#b8860b";
      ctx.fillText(`${hours}h${String(minutes).padStart(2, "0")}`, cx, cy - 2);
      ctx.font = "600 10px ui-sans-serif, system-ui, sans-serif";
      ctx.fillStyle = muted;
      ctx.fillText(`${dep} → ${arr}`, cx, cy + 20);
    } else {
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "600 12px ui-sans-serif, system-ui, sans-serif";
      ctx.fillStyle = muted;
      ctx.fillText("Times not stated", cx, cy);
    }
  }, [dep, arr, depUtc, arrUtc, durationMinutes]);
  return <canvas ref={ref} className="rounded-full" role="img" aria-label={`Departure ${dep}, arrival ${arr}`} />;
}

function OfferDetailModal({ open, offerId, demo, onClose, onOpen, isAdmin, onEdit, onScreenshot }: { open: boolean; offerId: number | null; demo: boolean; onClose: () => void; onOpen: (id: number) => void; isAdmin?: boolean; onEdit?: (id: number) => void; onScreenshot?: (id: number) => void }) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (offerId == null) return;
    let alive = true;
    setLoading(true);
    setOffer(null);
    if (demo) {
      setOffer(DEMO_OFFERS.find((item) => item.offerId === offerId) || null);
      setLoading(false);
      return;
    }
    api<{ offer: Offer }>(`/api/offers/${offerId}`, { cache: "no-store" })
      .then((payload) => {
        if (alive) setOffer(payload.offer);
      })
      .catch(() => {
        if (alive) setOffer(null);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [offerId, demo]);

  const match = offer?.match || {};
  const times = (offer?.flightCandidates || []).filter((candidate) => candidate.depTime || candidate.arrTime);
  const sourceTimes = Array.isArray(offer?.times) ? offer!.times.filter(Boolean).join(", ") : "";

  const shareImage = async () => {
    if (!offer) return;
    const blob = await buildShareCard(offer);
    if (!blob) {
      notify("Could not create the share card.");
      return;
    }
    const file = new File([blob], `crewsouk-${offer.offerId}.png`, { type: "image/png" });
    const nav = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean };
    if (nav.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: "CrewSouk swap", text: `${offer.dutyCode || ""} ${offer.route || ""}`.trim() });
        return;
      } catch {
        // fall through to download
      }
    }
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = file.name;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <CenterMorphModal open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <CenterMorphModalContent
        ariaLabel="Offer details"
        showCloseButton={false}
        className="max-w-2xl! border-transparent! bg-transparent! shadow-none! backdrop-blur-none! dark:border-transparent! dark:bg-transparent!"
      >
        <GlassCard
          solid
          material="tinted"
          className="relative flex max-h-[86vh] w-full flex-col gap-4 overflow-x-hidden overflow-y-auto overscroll-contain rounded-[30px] bg-white p-6 text-neutral-900 dark:bg-neutral-900 dark:text-white"
        >
          <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-[linear-gradient(90deg,#f5b73c,#2f8fa1,#123c50)]" />
          <div className="relative flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-amber-700 dark:text-amber-300">Market offer</div>
              <div className="mt-1 flex flex-wrap items-baseline gap-2">
                <span className="text-3xl font-bold tracking-tight text-neutral-900 dark:text-white">{offer ? offer.dutyCode || offer.route || "Duty" : "Offer details"}</span>
                {offer?.route && offer.dutyCode && <span className="text-sm font-semibold text-neutral-600 dark:text-neutral-300">{offer.route}</span>}
                {offer?.isYours && <Badge kind="fit">Yours</Badge>}
                {offer?.continent && <Badge kind="neutral">{offer.continent}</Badge>}
              </div>
              {offer && (
                <div className="mt-1 flex flex-wrap items-center gap-2 text-sm font-semibold tabular-nums text-neutral-700 dark:text-neutral-200">
                  <span>{formatRange(offer.startDate, offer.endDate)}</span>
                  {offer.tripShape && offer.tripShape !== "flight" && (
                    <span className="rounded-full border border-[#c8a45c]/40 bg-[#c8a45c]/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#7a5a14] dark:border-[#c8a45c]/30 dark:text-[#e7c77c]">
                      {offer.tripShapeLabel || tripShapeText(offer.tripShape)}
                    </span>
                  )}
                </div>
              )}
              {offer?.flightStartDate && offer.startDate && offer.flightStartDate !== offer.startDate && (
                <div className="mt-0.5 text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                  Flight date {formatRange(offer.flightStartDate, offer.flightEndDate || offer.flightStartDate)} · trip starts {formatRange(offer.startDate, offer.startDate)} with lead-in days.
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {isAdmin && onScreenshot && (
                <DialogButton onClick={() => onScreenshot(offerId)}>
                  View screenshot
                </DialogButton>
              )}
              {isAdmin && onEdit && (
                <DialogButton onClick={() => onEdit(offerId)}>
                  Edit offer
                </DialogButton>
              )}
              <DialogButton onClick={onClose}>
                Close
              </DialogButton>
            </div>
          </div>

          {loading && <div className="text-sm text-neutral-600 dark:text-neutral-300">Loading offer…</div>}
          {!loading && !offer && <div className="text-sm text-neutral-600 dark:text-neutral-300">This offer is no longer available.</div>}
          {offer && (
            <>
              <div className="flex flex-wrap gap-2">
                {expiryPill(offer)}
                {matchBadge(offer.match)}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <DetailField label="Wanted" value={wantedDisplayText(offer) || "Not stated"} wide />
                <div className="col-span-2 rounded-2xl border border-black/10 bg-white/60 p-3 shadow-sm dark:border-white/10 dark:bg-white/[0.05]">
                  <h5 className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-200">
                    <span className="size-1.5 rounded-full bg-amber-500" />
                    Times
                  </h5>
                  {times.length ? (
                    <div className="mt-2 flex flex-wrap items-center gap-3">
                      <div className="flex min-w-0 flex-1 flex-col gap-2">
                        {times.map((candidate, index) => {
                          const dayRows = candidate.days?.length
                            ? candidate.days
                            : [formatRange(offer!.flightStartDate || offer!.startDate, offer!.flightEndDate || offer!.endDate)];
                          return (
                            <div key={index} className="flex flex-col gap-1.5 rounded-xl border border-black/10 bg-white/60 p-2.5 dark:border-white/10 dark:bg-white/[0.04]">
                              <div className="text-xs font-bold text-neutral-900 dark:text-white">
                                {candidate.flightNumber ? `EK${String(candidate.flightNumber).replace(/^EK/i, "")}` : "Flight"}
                              </div>
                              <div className="flex flex-col">
                                {sortWeekdays(dayRows).map((day, dayIndex) => (
                                  <div key={`${day}-${dayIndex}`} className="flex items-center gap-2 py-0.5 text-xs font-medium text-neutral-800 dark:text-neutral-100">
                                    <span className="size-1.5 shrink-0 rounded-full bg-amber-500" />
                                    {day}
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <div className="flex flex-col items-center justify-center gap-1">
                        {times[0]?.depTime && times[0]?.arrTime ? <FlightClock dep={times[0].depTime} arr={times[0].arrTime} depUtc={times[0].depTimeUtc} arrUtc={times[0].arrTimeUtc} durationMinutes={times[0].durationMinutes} /> : null}
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">Local times</span>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-2 text-sm text-neutral-600 dark:text-neutral-300">Not stated</div>
                  )}
                </div>
                <DetailField label="Compensation" value={offer.compensation ? "Offered" : "Not stated"} />
                <DetailField label="Safety pilot" value={offer.safetyPilot ? "Yes (-A)" : "No"} />
                <DetailField label="Staff ID" value={offer.staffIdMasked || "Not shown"} />
                <DetailField label="Posted in group" value={formatPostedAt(offer.postedAt)} wide />
                <DetailField label="Expires" value={`${expiryCountdown(offer.expiresAt) || "—"} · ${formatDateTime(offer.expiresAt)}`} wide />
                <DetailField label="Conditions" value={offer.conditionsText || "None stated"} wide />
              </div>
              {offer.posterNote && (
                <div className="flex flex-col gap-1 rounded-2xl border border-black/10 bg-white/60 p-3 shadow-sm dark:border-white/10 dark:bg-white/[0.05]">
                  <h5 className="text-[10px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">Poster note</h5>
                  <p className="text-sm text-neutral-800 dark:text-neutral-100">{offer.posterNote}</p>
                </div>
              )}
              {offer.layoverCities?.length ? <LayoverLine cities={offer.layoverCities} /> : null}
              {(Boolean(match.hasRoster) || Boolean(match.calendarPreview?.days?.length) || Boolean(match.reason)) && (
              <div className="flex flex-col gap-2 rounded-2xl border border-black/10 bg-black/[0.03] p-3 dark:border-white/10 dark:bg-white/[0.04]">
                {Boolean(match.hasRoster) && (
                  <>
                    <div className="flex flex-wrap gap-2">
                      {fitChip("Date fit", match.dateFit, match.dateFitStatus)}
                      {(offer.wantedText || offer.wantedRoutes?.length || offer.wantedTypes?.length) && fitChip("Requested duty", match.reciprocalFit, match.reciprocalFitStatus)}
                    </div>
                    <MatchFactors factors={match.factors} />
                  </>
                )}
                <ComparePreview preview={match.calendarPreview} />
                {match.reason && !(match.factors && match.factors.length) && <div className="text-xs text-neutral-600 dark:text-neutral-300">{match.reason}</div>}
              </div>
              )}
              <MutualMatches offer={offer} onOpen={onOpen} />
              <p className="text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                Informational only. Verify dates, duty codes and approvals with the operator and your airline. This tool never approves a swap.
              </p>
            </>
          )}
        </GlassCard>
      </CenterMorphModalContent>
    </CenterMorphModal>
  );
}

const ADMIN_OFFER_CATEGORY_OPTIONS = [
  { value: "flight", label: "Flight" },
  { value: "off", label: "Off" },
  { value: "training", label: "Training" },
  { value: "office", label: "Office" },
  { value: "sim", label: "SIM" },
  { value: "sby", label: "SBY" },
  { value: "rest", label: "Rest" },
  { value: "rsv", label: "Reserve" },
  { value: "avbl", label: "Available" },
  { value: "other", label: "Other duty" },
  { value: "unknown", label: "Unknown" }
];

function adminOfferErrorText(code: string) {
  switch (code) {
    case "invalid_start_date":
    case "invalid_end_date":
    case "date_range_reversed":
      return "Check the start and end dates.";
    case "invalid_duty_code":
      return "Use 2–6 digits for the duty code, optionally followed by -A.";
    case "invalid_route":
      return "Use 3-letter airport codes separated by dashes.";
    case "invalid_times":
      return "Use valid HH:MM times.";
    case "staff_id_must_be_exactly_six_digits":
    case "invalid_staff_number":
      return "Staff ID must be exactly 6 digits.";
    case "offer_has_no_editable_duty":
      return "This offer has no editable duty.";
    default:
      return "Could not save the offer.";
  }
}

type AdminLeadKind = "rest" | "sby";

function adminShiftIso(iso: string, days: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function adminIsoDates(startIso: string, endIso: string) {
  const out: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startIso) || !/^\d{4}-\d{2}-\d{2}$/.test(endIso) || startIso > endIso) {
    return out;
  }
  let current = startIso;
  for (let index = 0; index < 366 && current <= endIso; index += 1) {
    out.push(current);
    current = adminShiftIso(current, 1);
  }
  return out;
}

function adminDayDiff(fromIso: string, toIso: string) {
  return Math.round(
    (Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000
  );
}

function adminEvidenceLayers(evidence: any) {
  const layers: any[] = [];
  if (evidence && typeof evidence === "object") {
    layers.push(evidence);
    if (evidence.evidence && typeof evidence.evidence === "object") {
      layers.push(evidence.evidence);
      if (evidence.evidence.evidence && typeof evidence.evidence.evidence === "object") {
        layers.push(evidence.evidence.evidence);
      }
    }
  }
  return layers;
}

function adminLeadState(
  evidence: any,
  startDate: string,
  endDate: string,
  flightDate: string
) {
  const empty = {
    flightStart: startDate,
    flightEnd: endDate >= startDate && endDate ? endDate : startDate,
    before: [] as AdminLeadKind[],
    after: [] as AdminLeadKind[]
  };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return empty;
  const layers = adminEvidenceLayers(evidence);
  const explicitFlightStart =
    /^\d{4}-\d{2}-\d{2}$/.test(flightDate) && flightDate >= startDate
      ? flightDate
      : layers
          .map((layer) => String(layer.flightStartDate || ""))
          .find((value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= startDate) ||
        startDate;
  const flightStart =
    endDate && explicitFlightStart > endDate ? startDate : explicitFlightStart;
  const beforeMap = new Map<string, AdminLeadKind>();
  for (const layer of layers) {
    for (const [key, kind] of [
      ["restDayBefore", "rest"],
      ["standby", "sby"]
    ] as const) {
      const marker = layer[key];
      if (!marker) continue;
      for (const date of adminIsoDates(String(marker.startDate || ""), String(marker.endDate || marker.startDate || ""))) {
        if (date < flightStart) beforeMap.set(date, kind);
      }
    }
  }
  const before = [...beforeMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([, kind]) => kind);
  const beforeGap = startDate < flightStart ? adminDayDiff(startDate, flightStart) : 0;
  while (before.length < beforeGap) before.unshift("rest");
  if (before.length > beforeGap) before.splice(0, before.length - beforeGap);

  const afterMap = new Map<string, AdminLeadKind>();
  for (const layer of layers) {
    for (const [key, kind] of [
      ["restDayAfter", "rest"],
      ["standbyAfter", "sby"]
    ] as const) {
      const marker = layer[key];
      if (!marker) continue;
      for (const date of adminIsoDates(String(marker.startDate || ""), String(marker.endDate || marker.startDate || ""))) {
        if (date > flightStart) afterMap.set(date, kind);
      }
    }
  }
  const afterDates = [...afterMap.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const flightEnd = afterDates.length
    ? adminShiftIso(afterDates[0][0], -1)
    : endDate && endDate >= flightStart
      ? endDate
      : flightStart;
  const after = afterDates.map(([, kind]) => kind);
  const afterGap = flightEnd < endDate ? adminDayDiff(flightEnd, endDate) : 0;
  while (after.length < afterGap) after.push("rest");
  if (after.length > afterGap) after.splice(afterGap);
  return { flightStart, flightEnd, before, after };
}

function AdminOfferEditorModal({ offerId, onClose, onSaved }: { offerId: number; onClose: () => void; onSaved: (offerId: number) => void }) {
  const notify = useContext(ToastContext);
  useLockBodyScroll(true);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [flightStartIso, setFlightStartIso] = useState("");
  const [flightEndIso, setFlightEndIso] = useState("");
  const [beforeMarkers, setBeforeMarkers] = useState<AdminLeadKind[]>([]);
  const [afterMarkers, setAfterMarkers] = useState<AdminLeadKind[]>([]);
  const [evidence, setEvidence] = useState<any>({});
  const [code, setCode] = useState("");
  const [route, setRoute] = useState("");
  const [category, setCategory] = useState("flight");
  const [staffId, setStaffId] = useState("");
  const [wanted, setWanted] = useState("");
  const [conditions, setConditions] = useState("");
  const [timeFrom, setTimeFrom] = useState("");
  const [timeTo, setTimeTo] = useState("");
  const [extraTimes, setExtraTimes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const visibleStartIso = flightStartIso
    ? adminShiftIso(flightStartIso, -beforeMarkers.length)
    : "";
  const visibleEndIso = flightEndIso
    ? adminShiftIso(flightEndIso, afterMarkers.length)
    : "";
  const leadBeforeDate = (index: number) =>
    adminShiftIso(flightStartIso, -(beforeMarkers.length - index));
  const leadAfterDate = (index: number) =>
    adminShiftIso(flightEndIso, index + 1);

  useEffect(() => {
    let alive = true;
    api<{ offer: any }>(`/api/admin/offers/${offerId}`)
      .then((payload) => {
        if (!alive) return;
        const detail = payload.offer || {};
        const startIso = /^\d{4}-\d{2}-\d{2}$/.test(String(detail.startDate || ""))
          ? String(detail.startDate)
          : "";
        const endIso = /^\d{4}-\d{2}-\d{2}$/.test(String(detail.endDate || ""))
          ? String(detail.endDate)
          : startIso;
        const offerEvidence =
          detail.evidence && typeof detail.evidence === "object" ? detail.evidence : {};
        const lead = adminLeadState(
          offerEvidence,
          startIso,
          endIso,
          String(detail.flightDate || "")
        );
        setFlightStartIso(lead.flightStart);
        setFlightEndIso(lead.flightEnd);
        setBeforeMarkers(lead.before);
        setAfterMarkers(lead.after);
        setEvidence(offerEvidence);
        setCode(detail.dutyCode || "");
        setRoute(detail.route || "");
        setCategory(detail.category || "flight");
        setStaffId(detail.staffId || "");
        setWanted(detail.wantedText || "");
        setConditions(detail.conditionsText || "");
        const list = Array.isArray(detail.times) ? detail.times.filter(Boolean).map(String) : [];
        setTimeFrom(list[0] || "");
        setTimeTo(list[1] || "");
        setExtraTimes(list.slice(2));
      })
      .catch((err) => {
        if (alive) setLoadError(adminOfferErrorText((err as Error).message));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [offerId]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  const buildEvidence = () => {
    const next = JSON.parse(JSON.stringify(evidence || {}));
    const beforeRest = beforeMarkers
      .map((kind, index) => (kind === "rest" ? leadBeforeDate(index) : ""))
      .filter(Boolean);
    const beforeSby = beforeMarkers
      .map((kind, index) => (kind === "sby" ? leadBeforeDate(index) : ""))
      .filter(Boolean);
    const afterRest = afterMarkers
      .map((kind, index) => (kind === "rest" ? leadAfterDate(index) : ""))
      .filter(Boolean);
    const afterSby = afterMarkers
      .map((kind, index) => (kind === "sby" ? leadAfterDate(index) : ""))
      .filter(Boolean);
    const apply = (layer: any) => {
      if (!layer || typeof layer !== "object") return;
      delete layer.manualDates;
      delete layer.restDayBefore;
      delete layer.restDayAfter;
      delete layer.standby;
      delete layer.standbyAfter;
      layer.flightStartDate = flightStartIso;
      layer.flightEndDate = flightEndIso;
      if (beforeRest.length) {
        layer.restDayBefore = {
          startDate: beforeRest[0],
          endDate: beforeRest[beforeRest.length - 1]
        };
      }
      if (beforeSby.length) {
        layer.standby = {
          startDate: beforeSby[0],
          endDate: beforeSby[beforeSby.length - 1],
          times: [],
          rawText: "SBY lead-in"
        };
      }
      if (afterRest.length) {
        layer.restDayAfter = {
          startDate: afterRest[0],
          endDate: afterRest[afterRest.length - 1]
        };
      }
      if (afterSby.length) {
        layer.standbyAfter = {
          startDate: afterSby[0],
          endDate: afterSby[afterSby.length - 1]
        };
      }
    };
    apply(next);
    if (next.evidence && typeof next.evidence === "object") apply(next.evidence);
    if (next.evidence?.evidence && typeof next.evidence.evidence === "object") {
      apply(next.evidence.evidence);
    }
    return next;
  };

  const save = async () => {
    setError("");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(flightStartIso)) {
      setError("Choose the first flight date.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(flightEndIso)) {
      setError("Choose the last flight date.");
      return;
    }
    if (flightEndIso < flightStartIso) {
      setError("Flight end date must be on or after the start date.");
      return;
    }
    const staffValue = staffId.trim();
    if (staffValue && !/^\d{6}$/.test(staffValue)) {
      setError("Staff ID must be exactly 6 digits.");
      return;
    }
    setBusy(true);
    try {
      await api(`/api/admin/offers/${offerId}`, {
        method: "PUT",
        body: {
          start_date: visibleStartIso,
          end_date: visibleEndIso || visibleStartIso,
          duty_code: code.trim(),
          route: route.trim(),
          category,
          staffId: staffValue,
          wantedText: wanted,
          conditionsText: conditions,
          times: [timeFrom, timeTo].filter(Boolean).concat(extraTimes),
          evidence_json: JSON.stringify(buildEvidence())
        }
      });
      notify("Offer saved.");
      onSaved(offerId);
      onClose();
    } catch (err) {
      setError(adminOfferErrorText((err as Error).message));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-layer fixed inset-0 z-40 flex items-end justify-center bg-black/45 sm:items-center sm:p-6" onClick={onClose}>
      <div className="max-h-[92vh] w-full max-w-2xl overflow-x-hidden overflow-y-auto" onClick={(event) => event.stopPropagation()}>
        <GlassCard solid material="tinted" className="relative flex w-full flex-col gap-4 bg-white p-6 text-neutral-900 shadow-[0_40px_90px_-40px_rgba(10,40,54,0.7)] dark:bg-neutral-900 dark:text-white">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-amber-700 dark:text-amber-300">Admin · Market offer #{offerId}</div>
              <div className="text-2xl font-bold tracking-tight">Edit offer</div>
            </div>
            <DialogButton onClick={onClose}>Close</DialogButton>
          </div>
          {loading && <div className="text-sm text-neutral-600 dark:text-neutral-300">Loading offer…</div>}
          {!loading && loadError && <div className="text-sm text-red-600 dark:text-red-300">{loadError}</div>}
          {!loading && !loadError && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5 rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm sm:col-span-2 dark:border-white/10 dark:bg-white/[0.05]">
                  <FieldLabel>Flight dates</FieldLabel>
                  <DateRangeInput
                    from={isoToDmy(flightStartIso)}
                    to={isoToDmy(flightEndIso)}
                    onChange={(fromValue, toValue) => {
                      const parsedFrom = parseDmy(fromValue);
                      const parsedTo = parseDmy(toValue);
                      setFlightStartIso(parsedFrom.iso || "");
                      setFlightEndIso(parsedTo.iso || parsedFrom.iso || "");
                    }}
                    label="Flight dates"
                  />
                  <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                    Market shows {formatRange(visibleStartIso, visibleEndIso) || "—"} · schedule lookup uses flight date {formatRange(flightStartIso, flightStartIso) || "—"}.
                  </p>
                </div>
                <div className="rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm sm:col-span-2 dark:border-white/10 dark:bg-white/[0.05]">
                  <FieldLabel>Rest / SBY days</FieldLabel>
                  <div className="mt-2 grid gap-3 sm:grid-cols-2">
                    {(([
                      ["before", beforeMarkers, setBeforeMarkers, "Before flight", "before"],
                      ["after", afterMarkers, setAfterMarkers, "After flight", "after"]
                    ] as const).map(([side, markers, setMarkers, label, suffix]) => (
                      <div key={side} className="rounded-xl border border-black/10 bg-white/50 p-2.5 dark:border-white/10 dark:bg-white/[0.04]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-600 dark:text-neutral-300">{label}</span>
                          <span className="text-[10px] font-semibold text-neutral-500 dark:text-neutral-400">
                            {markers.length ? `${markers.length} day${markers.length === 1 ? "" : "s"}` : "None"}
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {markers.map((marker, index) => {
                            const dateIso = side === "before" ? leadBeforeDate(index) : leadAfterDate(index);
                            return (
                              <span
                                key={`${side}-${marker}-${index}`}
                                className="inline-flex items-center gap-1 rounded-full border border-[#c8a45c]/45 bg-[#c8a45c]/12 px-2 py-1 text-[10px] font-bold text-neutral-800 dark:border-[#c8a45c]/30 dark:bg-[#c8a45c]/10 dark:text-neutral-100"
                              >
                                {marker === "rest" ? "REST" : "SBY"} · {isoToDmy(dateIso)}
                                <button
                                  type="button"
                                  aria-label={`Remove ${marker} day on ${isoToDmy(dateIso)}`}
                                  onClick={() => setMarkers((prev) => prev.filter((_, markerIndex) => markerIndex !== index))}
                                  className="ml-0.5 text-neutral-500 hover:text-red-600 dark:text-neutral-300 dark:hover:text-red-300"
                                >
                                  ×
                                </button>
                              </span>
                            );
                          })}
                          {!markers.length && (
                            <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                              No {side === "before" ? "lead-in" : "lead-out"} days
                            </span>
                          )}
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setMarkers((prev) =>
                                side === "before" ? ["rest" as AdminLeadKind, ...prev] : [...prev, "rest" as AdminLeadKind]
                              )
                            }
                            className="rounded-full border border-black/10 bg-white/75 px-2.5 py-1 text-[10px] font-bold text-neutral-700 shadow-sm transition hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-neutral-100 dark:hover:bg-white/15"
                          >
                            + Rest {suffix}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setMarkers((prev) =>
                                side === "before" ? ["sby" as AdminLeadKind, ...prev] : [...prev, "sby" as AdminLeadKind]
                              )
                            }
                            className="rounded-full border border-black/10 bg-white/75 px-2.5 py-1 text-[10px] font-bold text-neutral-700 shadow-sm transition hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-neutral-100 dark:hover:bg-white/15"
                          >
                            + SBY {suffix}
                          </button>
                        </div>
                      </div>
                    )))}
                  </div>
                  <p className="mt-2 text-[11px] text-neutral-500 dark:text-neutral-400">
                    Lead-in and lead-out days extend the Market dates while keeping the first actual flight day for flight number and times.
                  </p>
                </div>
                <label className="flex flex-col gap-1.5 rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm dark:border-white/10 dark:bg-white/[0.05]">
                  <FieldLabel>Code</FieldLabel>
                  <input className={inputClass} value={code} onChange={(event) => setCode(event.target.value.toUpperCase().slice(0, 6))} placeholder="045" maxLength={6} />
                </label>
                <label className="flex flex-col gap-1.5 rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm dark:border-white/10 dark:bg-white/[0.05]">
                  <FieldLabel>Staff ID</FieldLabel>
                  <input className={inputClass} inputMode="numeric" value={staffId} onChange={(event) => setStaffId(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="123456" maxLength={6} />
                </label>
                <label className="flex flex-col gap-1.5 rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm sm:col-span-2 dark:border-white/10 dark:bg-white/[0.05]">
                  <FieldLabel>Route</FieldLabel>
                  <input className={inputClass} value={route} onChange={(event) => setRoute(event.target.value.toUpperCase())} placeholder="GIG-EZE-GIG" />
                </label>
                <FilterDropdown label="Category" value={category} options={ADMIN_OFFER_CATEGORY_OPTIONS} onChange={setCategory} align="center" />
                <div className="rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm dark:border-white/10 dark:bg-white/[0.05]">
                  <FieldLabel>Duty times</FieldLabel>
                  <div className="mt-2 flex items-end gap-2">
                    <label className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="text-[10px] font-semibold text-neutral-500 dark:text-neutral-400">Check-in</span>
                      <input type="time" className={inputClass} value={timeFrom} onChange={(event) => setTimeFrom(event.target.value)} />
                    </label>
                    <span className="pb-2 text-neutral-400">→</span>
                    <label className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="text-[10px] font-semibold text-neutral-500 dark:text-neutral-400">Check-out</span>
                      <input type="time" className={inputClass} value={timeTo} onChange={(event) => setTimeTo(event.target.value)} />
                    </label>
                  </div>
                  <p className="mt-2 text-[11px] text-neutral-500 dark:text-neutral-400">
                    {extraTimes.length ? "Extra parsed times are kept unchanged." : "Use local duty times. Leave blank if unknown."}
                  </p>
                </div>
                <label className="flex flex-col gap-1.5 rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm sm:col-span-2 dark:border-white/10 dark:bg-white/[0.05]">
                  <FieldLabel>Wanted text</FieldLabel>
                  <textarea className={`${inputClass} min-h-20 resize-y`} rows={2} value={wanted} onChange={(event) => setWanted(event.target.value)} />
                </label>
                <label className="flex flex-col gap-1.5 rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm sm:col-span-2 dark:border-white/10 dark:bg-white/[0.05]">
                  <FieldLabel>Conditions</FieldLabel>
                  <textarea className={`${inputClass} min-h-20 resize-y`} rows={2} value={conditions} onChange={(event) => setConditions(event.target.value)} />
                </label>
              </div>
              {error && <p className="text-xs font-medium text-red-600 dark:text-red-300">{error}</p>}
              <div className="flex items-center justify-end gap-2">
                <DialogButton onClick={onClose} disabled={busy}>Cancel</DialogButton>
                <DialogButton tone="gold" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save changes"}</DialogButton>
              </div>
            </>
          )}
        </GlassCard>
      </div>
    </div>
  );
}

type AdminSourceInspector = {
  offerId: number;
  sourceId: number;
  status: string;
  intent?: string | null;
  attributionStatus?: string | null;
  blockedReason?: string | null;
  duty?: {
    category?: string | null;
    dutyCode?: string | null;
    route?: string | null;
    startDate?: string | null;
    endDate?: string | null;
    times?: string[];
    bbox?: { x: number; y: number; width: number; height: number } | null;
    yearInferred?: boolean;
    uncertain?: boolean;
    confidence?: number | null;
    evidence?: any;
  };
  staff?: string | null;
  caption?: string | null;
  occurredAt?: string | null;
  mediaWidth?: number | null;
  mediaHeight?: number | null;
  imageUrl?: string | null;
};

function AdminOfferSourceModal({ offerId, onClose, onEdit }: { offerId: number; onClose: () => void; onEdit?: (id: number) => void }) {
  useLockBodyScroll(true);
  const [data, setData] = useState<AdminSourceInspector | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    let alive = true;
    api<AdminSourceInspector>(`/api/admin/offers/${offerId}/source`)
      .then((payload) => {
        if (alive) setData(payload);
      })
      .catch(() => {
        if (alive) setError("Could not load the source screenshot.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [offerId]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  const duty = data?.duty || {};
  const bbox = duty.bbox;
  const naturalWidth = imageSize?.width || data?.mediaWidth || 0;
  const naturalHeight = imageSize?.height || data?.mediaHeight || 0;
  const rawText = duty.evidence?.rawText || duty.evidence?.evidence?.rawText || "";

  return (
    <div className="modal-layer fixed inset-0 z-40 flex items-end justify-center bg-black/45 sm:items-center sm:p-6" onClick={onClose}>
      <div className="max-h-[92vh] w-full max-w-2xl overflow-x-hidden overflow-y-auto" onClick={(event) => event.stopPropagation()}>
        <GlassCard solid material="tinted" className="relative flex w-full flex-col gap-4 bg-white p-6 text-neutral-900 shadow-[0_40px_90px_-40px_rgba(10,40,54,0.7)] dark:bg-neutral-900 dark:text-white">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-amber-700 dark:text-amber-300">Admin · Screenshot review</div>
              <div className="text-2xl font-bold tracking-tight">Source review</div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onEdit && <DialogButton onClick={() => onEdit(offerId)}>Edit offer</DialogButton>}
              <DialogButton onClick={onClose}>Close</DialogButton>
            </div>
          </div>
          {loading && <div className="text-sm text-neutral-600 dark:text-neutral-300">Loading source image…</div>}
          {!loading && error && <div className="text-sm text-red-600 dark:text-red-300">{error}</div>}
          {data && (
            <>
              <div className="flex flex-wrap gap-2 text-[11px] font-semibold">
                <span className="rounded-full bg-black/[0.06] px-2.5 py-1 dark:bg-white/10">Offer #{data.offerId}</span>
                <span className="rounded-full bg-black/[0.06] px-2.5 py-1 dark:bg-white/10">Source #{data.sourceId}</span>
                <span className="rounded-full bg-black/[0.06] px-2.5 py-1 dark:bg-white/10">{data.status}</span>
                {data.blockedReason && <span className="rounded-full bg-amber-400/20 px-2.5 py-1 text-amber-900 dark:text-amber-100">{data.blockedReason}</span>}
              </div>
              {data.imageUrl ? (
                <>
                  <div className="relative inline-block max-w-full self-start overflow-hidden rounded-xl border border-black/10 bg-black/[0.03] dark:border-white/10">
                    <img
                      src={data.imageUrl}
                      alt={`Original source screenshot for offer ${data.offerId}`}
                      className="block max-h-[55vh] w-auto max-w-full object-contain"
                      onLoad={(event) => {
                        const target = event.currentTarget;
                        setImageSize({
                          width: target.naturalWidth || data.mediaWidth || 1,
                          height: target.naturalHeight || data.mediaHeight || 1
                        });
                      }}
                    />
                    {bbox && bbox.width && bbox.height && naturalWidth && naturalHeight && (
                      <div
                        className="pointer-events-none absolute border-2 border-[#2f8fa1] shadow-[0_0_0_1px_rgba(255,255,255,0.65)]"
                        style={{
                          left: `${(bbox.x / naturalWidth) * 100}%`,
                          top: `${(bbox.y / naturalHeight) * 100}%`,
                          width: `${(bbox.width / naturalWidth) * 100}%`,
                          height: `${(bbox.height / naturalHeight) * 100}%`
                        }}
                      />
                    )}
                  </div>
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400">The highlighted box is the part we read. Compare it with the fields below.</p>
                </>
              ) : (
                <p className="rounded-xl border border-dashed border-black/10 p-4 text-sm text-neutral-600 dark:border-white/10 dark:text-neutral-300">
                  Source image unavailable (removed by retention or never downloaded).
                </p>
              )}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <DetailField label="Category" value={duty.category || "—"} />
                <DetailField label="Duty code" value={duty.dutyCode || "—"} />
                <DetailField label="Route" value={duty.route || "—"} />
                <DetailField label="Dates" value={formatRange(duty.startDate, duty.endDate) || "—"} />
                <DetailField label="Staff ID" value={data.staff || "—"} />
                <DetailField label="Intent" value={data.intent || "—"} />
                <DetailField label="Attribution" value={data.attributionStatus || "—"} />
                <DetailField label="Confidence" value={duty.confidence != null ? String(duty.confidence) : "—"} />
              </div>
              {duty.uncertain && (
                <p className="rounded-xl bg-amber-400/15 px-3 py-2 text-xs font-medium text-amber-900 dark:text-amber-100">This duty looks unsure. Check it.</p>
              )}
              {data.caption && (
                <div className="rounded-xl border border-black/10 bg-black/[0.03] p-3 text-sm text-neutral-800 dark:border-white/10 dark:bg-white/[0.04] dark:text-neutral-100">
                  {data.caption}
                </div>
              )}
              {rawText && <p className="text-[11px] text-neutral-500 dark:text-neutral-400">Screenshot text: {rawText}</p>}
              {data.occurredAt && <p className="text-[11px] text-neutral-500 dark:text-neutral-400">Posted {formatDateTime(data.occurredAt)}</p>}
            </>
          )}
        </GlassCard>
      </div>
    </div>
  );
}

function DetailField({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? "col-span-2" : ""}>
      <div className="flex h-full flex-col gap-1 rounded-2xl border border-black/10 bg-white/60 p-3 shadow-sm dark:border-white/10 dark:bg-white/[0.05]">
        <h5 className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-200">
          <span className="size-1.5 rounded-full bg-amber-500" />
          {label}
        </h5>
        <p className="text-sm font-medium text-neutral-900 dark:text-neutral-50">{value}</p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ watchlist */

function watchLabel(watch: Watch) {
  const bits: string[] = [];
  if (watch.route) bits.push(String(watch.route).toUpperCase());
  if (watch.startDate && watch.endDate) bits.push(formatRange(watch.startDate, watch.endDate));
  else if (watch.startDate) bits.push(`from ${formatRange(watch.startDate, watch.startDate)}`);
  else if (watch.endDate) bits.push(`until ${formatRange(watch.endDate, watch.endDate)}`);
  if (watch.safetyPilot) bits.push("Safety pilot");
  if (watch.compensation) bits.push("Compensation");
  if (watch.freighter) bits.push("Freighter (DWC)");
  if (watch.augmenting && watch.deadheading) bits.push("Augmenting or deadheading");
  else if (watch.augmenting) bits.push("Augmenting");
  else if (watch.deadheading) bits.push("Deadheading");
  return bits.join(" · ") || "Watch";
}

function watchMatches(offer: Offer, watch: Watch) {
  if (watch.route) {
    const route = String(watch.route).toUpperCase();
    const inCodes = (offer.routeCodes || []).some((code) => String(code).toUpperCase() === route);
    const inRoute = String(offer.route || "").toUpperCase().includes(route);
    if (!inCodes && !inRoute) return false;
  }
  const start = watch.startDate || watch.endDate;
  const end = watch.endDate || watch.startDate;
  if (start || end) {
    if (!offer.startDate || !offer.endDate) return false;
    if (offer.startDate > end! || offer.endDate < start!) return false;
  }
  if (watch.safetyPilot && !offer.safetyPilot) return false;
  if (watch.compensation && !offer.compensation) return false;
  if (watch.freighter && !offer.freighter) return false;
  const wantAug = Boolean(watch.augmenting);
  const wantDead = Boolean(watch.deadheading);
  if (wantAug || wantDead) {
    const kind = offer.tripKind;
    if (!((wantAug && kind === "augmenting") || (wantDead && kind === "deadheading"))) return false;
  }
  return Boolean(watch.route || watch.startDate || watch.endDate || watch.safetyPilot || watch.compensation || watch.freighter || wantAug || wantDead);
}

/* --------------------------------------------------------- market view */

const inputClass =
  "w-full rounded-xl border border-black/10 bg-white/80 px-3 py-2 text-sm font-medium text-neutral-900 shadow-sm outline-none placeholder:text-neutral-500 focus:border-neutral-400 dark:border-white/10 dark:bg-white/10 dark:text-white dark:placeholder:text-neutral-400";

function FieldLabel({ children, info }: { children: ReactNode; info?: string }) {
  return (
    <span className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400" title={info}>
      {children}
      {info && <span className="grid size-3.5 place-items-center rounded-full border border-current text-[8px] font-bold">i</span>}
    </span>
  );
}

const isoToday = () => new Date().toISOString().slice(0, 10);

function useLockBodyScroll(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const html = document.documentElement;
    const body = document.body;
    const previousHtml = html.style.overflow;
    const previousBody = body.style.overflow;
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    return () => {
      html.style.overflow = previousHtml;
      body.style.overflow = previousBody;
      requestAnimationFrame(() => {
        window.dispatchEvent(new Event("resize"));
        window.scrollTo(window.scrollX, window.scrollY);
      });
    };
  }, [active]);
}

function DateInput({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  const [open, setOpen] = useState(() => new URLSearchParams(location.search).has("dateopen") && label === "Start date in DD/MM/YYYY format");
  const [reelKey, setReelKey] = useState(0);
  const pendingDoneRef = useRef(false);
  const doneTimer = useRef(0);
  const parsed = parseDmy(value).iso;
  const [preview, setPreview] = useState<string | null>(parsed || isoToday());
  useEffect(() => {
    if (parsed) setPreview(parsed);
  }, [parsed]);
  const closeWithPending = () => {
    pendingDoneRef.current = false;
    setOpen(false);
    window.clearTimeout(doneTimer.current);
  };
  const done = () => {
    pendingDoneRef.current = true;
    window.clearTimeout(doneTimer.current);
    doneTimer.current = window.setTimeout(closeWithPending, 350);
  };
  const weekday = preview
    ? new Date(`${preview}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" })
    : "";
  return (
    <div className="relative min-w-0 flex-1">
      <button
        type="button"
        onClick={() => { setOpen(true); setReelKey((key) => key + 1); }}
        aria-label={`Open calendar for ${label}`}
        className={`${inputClass} flex h-10 items-center justify-between gap-2 text-left`}
      >
        <span className={value ? "" : "text-neutral-500 dark:text-neutral-400"}>{value || "DD/MM/YYYY"}</span>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 opacity-60"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
      </button>
      <CenterMorphModal open={open} onOpenChange={(next) => { if (!next) closeWithPending(); }}>
        <CenterMorphModalContent
          ariaLabel="Choose a date"
          showCloseButton={false}
          className="max-w-xl! border-transparent! bg-transparent! shadow-none! backdrop-blur-none! dark:border-transparent! dark:bg-transparent!"
        >
          <GlassCard solid material="tinted" className="flex w-full flex-col gap-3 overflow-hidden rounded-[30px] bg-white p-5 text-neutral-900 dark:bg-neutral-900 dark:text-white">
            <div className="flex items-center justify-between">
              <div className="text-lg font-bold tracking-tight">Choose a date</div>
              <button type="button" onClick={closeWithPending} aria-label="Close date picker" className="grid size-8 place-items-center rounded-full border border-black/10 bg-white/80 text-neutral-600 hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-neutral-200">×</button>
            </div>
            {weekday && <div className="text-center text-sm font-semibold text-neutral-700 dark:text-neutral-200">{weekday}</div>}
            <div className="glass-reel-wrap flex w-full justify-center overflow-x-auto py-2 [&_[data-reel]]:px-4">
              <GlassDateReel
                mode="date"
                key={reelKey}
                intro={false}
                defaultValue={parsed || isoToday()}
                onValueChange={(next) => {
                  const iso = String(next || "").slice(0, 10);
                  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
                    onChange(`${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`);
                    setPreview(iso);
                    if (pendingDoneRef.current) closeWithPending();
                  }
                }}
              />
            </div>
            <div className="flex justify-end">
              <button type="button" onClick={done} className="inline-flex items-center justify-center rounded-full border border-[#b8960c]/40 bg-[#f3d488] px-3.5 py-2 text-sm font-semibold text-[#3d2c00] shadow-sm hover:bg-[#f7dfa3]">Done</button>
            </div>
          </GlassCard>
        </CenterMorphModalContent>
      </CenterMorphModal>
    </div>
  );
}

function DateRangeInput({ from, to, onChange, label, compact = false }: { from: string; to: string; onChange: (from: string, to: string) => void; label: string; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [viewMonth, setViewMonth] = useState(() => {
    const base = parseDmy(from).iso || parseDmy(to).iso || isoToday();
    return `${base.slice(0, 7)}-01`;
  });
  const [draftFrom, setDraftFrom] = useState(() => parseDmy(from).iso || "");
  const [draftTo, setDraftTo] = useState(() => parseDmy(to).iso || "");
  const closeTimer = useRef(0);

  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  const closePicker = () => {
    window.clearTimeout(closeTimer.current);
    setOpen(false);
  };

  const openPicker = () => {
    const fromIso = parseDmy(from).iso || "";
    const toIso = parseDmy(to).iso || "";
    const base = fromIso || toIso || isoToday();
    setViewMonth(`${base.slice(0, 7)}-01`);
    setDraftFrom(fromIso);
    setDraftTo(toIso);
    setOpen(true);
  };

  const monthDate = new Date(`${viewMonth}T00:00:00Z`);
  const year = monthDate.getUTCFullYear();
  const month = monthDate.getUTCMonth() + 1;
  const monthLabel = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(monthDate);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const firstWeekday = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const cells: Array<string | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, index) => `${year}-${pad(month)}-${pad(index + 1)}`)
  ];
  while (cells.length % 7) cells.push(null);

  const shiftMonth = (delta: number) => {
    const next = new Date(`${viewMonth}T00:00:00Z`);
    next.setUTCMonth(next.getUTCMonth() + delta);
    setViewMonth(next.toISOString().slice(0, 10));
  };

  const pick = (iso: string) => {
    let nextFrom = draftFrom;
    let nextTo = draftTo;
    if (!draftFrom || (draftFrom && draftTo)) {
      nextFrom = iso;
      nextTo = "";
    } else if (iso < draftFrom) {
      nextFrom = iso;
      nextTo = draftFrom;
    } else {
      nextFrom = draftFrom;
      nextTo = iso;
    }
    setDraftFrom(nextFrom);
    setDraftTo(nextTo);
    onChange(isoToDmy(nextFrom), isoToDmy(nextTo));
    if (nextTo) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = window.setTimeout(closePicker, 180);
    }
  };

  const hasDates = Boolean(from || to);
  const display = from && to ? (from === to ? from : `${from} → ${to}`) : from ? `From ${from}` : to ? `Until ${to}` : "";
  return (
    <div className={compact ? "min-w-0" : "relative min-w-0 flex-1"}>
      <button
        type="button"
        onClick={openPicker}
        aria-label={`Open calendar for ${label}`}
        className={compact ? `${smallInput} flex w-full items-center justify-between gap-1 text-left` : `${inputClass} flex h-10 w-full items-center justify-between gap-2 text-left`}
      >
        <span className={!compact && !hasDates ? "text-neutral-500 dark:text-neutral-400" : ""}>
          {compact ? (hasDates ? "Dates ✓" : "Dates") : (display || "Any dates")}
        </span>
        {!compact && (
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 opacity-60"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
        )}
      </button>
      <CenterMorphModal open={open} onOpenChange={(next) => { if (!next) closePicker(); }}>
        <CenterMorphModalContent
          ariaLabel="Choose a date range"
          showCloseButton={false}
          className="max-w-md! border-transparent! bg-transparent! shadow-none! backdrop-blur-none! dark:border-transparent! dark:bg-transparent!"
        >
          <GlassCard solid material="tinted" className="flex w-full flex-col gap-3 overflow-hidden rounded-[30px] bg-white p-5 text-neutral-900 dark:bg-neutral-900 dark:text-white">
            <div className="flex items-center justify-between gap-2">
              <div className="text-base font-bold tracking-tight">Choose dates</div>
              <button type="button" onClick={closePicker} aria-label="Close date picker" className="grid size-8 place-items-center rounded-full border border-black/10 bg-white/80 text-neutral-600 hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-neutral-200">×</button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <button type="button" onClick={() => shiftMonth(-1)} aria-label="Previous month" className="grid size-9 place-items-center rounded-full border border-black/10 bg-white/80 text-neutral-700 hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-neutral-100">‹</button>
              <div className="text-sm font-bold">{monthLabel}</div>
              <button type="button" onClick={() => shiftMonth(1)} aria-label="Next month" className="grid size-9 place-items-center rounded-full border border-black/10 bg-white/80 text-neutral-700 hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-neutral-100">›</button>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
              {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((day) => <div key={day} className="py-1">{day}</div>)}
            </div>
            <div className="grid grid-cols-7 gap-y-1">
              {cells.map((iso, index) => {
                if (!iso) return <span key={`blank-${index}`} className="h-10" />;
                const isStart = iso === draftFrom;
                const isEnd = iso === draftTo && draftTo !== draftFrom;
                const isSingle = Boolean(draftFrom && draftTo && draftFrom === draftTo && iso === draftFrom);
                const isEndpoint = isStart || isEnd || isSingle;
                const inRange = Boolean(draftFrom && draftTo && iso > draftFrom && iso < draftTo);
                const hasRange = Boolean(draftFrom && draftTo && draftFrom !== draftTo);
                const isToday = iso === isoToday();
                const bandClass = inRange
                  ? "date-range-band"
                  : hasRange && isStart
                    ? "date-range-band-start"
                    : hasRange && isEnd
                      ? "date-range-band-end"
                      : "";
                return (
                  <div key={iso} className={`flex h-10 items-center justify-center ${bandClass}`}>
                    <button
                      type="button"
                      onClick={() => pick(iso)}
                      className={`relative z-10 grid h-9 w-9 place-items-center rounded-full text-sm font-semibold transition ${
                        isEndpoint
                          ? "bg-[#0f3345] text-white dark:bg-[#8fdce6] dark:text-[#06222b]"
                          : inRange
                            ? "text-neutral-900 dark:text-white"
                            : "text-neutral-700 hover:bg-black/[0.06] dark:text-neutral-200 dark:hover:bg-white/10"
                      } ${isToday && !isEndpoint ? "ring-1 ring-[#2f8fa1]/50" : ""}`}
                    >
                      {Number(iso.slice(8, 10))}
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => { setDraftFrom(""); setDraftTo(""); onChange("", ""); }}
                className="text-xs font-semibold text-neutral-600 underline underline-offset-4 hover:text-neutral-900 dark:text-neutral-300 dark:hover:text-white"
              >
                Clear dates
              </button>
              <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                {draftFrom && draftTo
                  ? draftFrom === draftTo
                    ? isoToDmy(draftFrom)
                    : `${isoToDmy(draftFrom)} → ${isoToDmy(draftTo)}`
                  : draftFrom
                    ? `Start ${isoToDmy(draftFrom)} · tap it again for a single day`
                    : "Tap a start date"}
              </span>
              <button type="button" onClick={closePicker} className="rounded-full border border-[#b8960c]/40 bg-[#f3d488] px-3 py-1.5 text-xs font-bold text-[#3d2c00] hover:bg-[#f7dfa3]">Done</button>
            </div>
          </GlassCard>
        </CenterMorphModalContent>
      </CenterMorphModal>
    </div>
  );
}

const smallInput = "w-full rounded-xl border border-black/10 bg-white/80 px-2 py-1.5 text-xs font-semibold text-neutral-900 shadow-sm outline-none dark:border-white/10 dark:bg-white/10 dark:text-white";

function CompactFilters({ filters, set, onMore }: { filters: Filters; set: <K extends keyof Filters>(key: K, value: Filters[K]) => void; onMore: () => void }) {
  return (
    <div className="sticky top-2 z-30 rounded-2xl border border-black/10 bg-white/80 p-2 shadow-[0_18px_40px_-24px_rgba(10,40,54,0.5)] backdrop-blur-xl dark:border-white/10 dark:bg-neutral-900/70">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
        <input className={smallInput} value={filters.destination} onChange={(event) => set("destination", event.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3))} placeholder="DEST" maxLength={3} />
        <DateRangeInput
          compact
          from={filters.dateFrom}
          to={filters.dateTo}
          onChange={(from, to) => { set("dateFrom", from); set("dateTo", to); }}
          label="Filter dates"
        />
        <select className={smallInput} value={filters.match} onChange={(event) => set("match", event.target.value)}>
          <option value="">All</option>
          <option value="fit">Perfect match</option>
          <option value="possible">Possible match</option>
          <option value="conflict">Conflicts</option>
        </select>
        <select className={smallInput} value={filters.continent} onChange={(event) => set("continent", event.target.value)}>
          <option value="">All continents</option>
          {CONTINENTS.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <select className={smallInput} value={filters.sort} onChange={(event) => set("sort", event.target.value)}>
          <option value="fresh">Newly posted</option>
          <option value="added">Newly added</option>
          <option value="date-asc">Nearest duties</option>
          <option value="date-desc">Furthest duties</option>
        </select>
        <button type="button" className={smallInput} onClick={onMore}>More</button>
      </div>
    </div>
  );
}

function FilterDropdown({ label, value, options, onChange, align = "start" }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void; align?: "start" | "center" | "end" }) {
  const selected = options.find((option) => option.value === value) || options[0];
  return (
    <div className="rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm dark:border-white/10 dark:bg-white/[0.05]">
      <FieldLabel>{label}</FieldLabel>
      <GlassDropdownMenu over="center">
        <GlassDropdownMenuTrigger className="mt-2 h-8! w-full! cursor-pointer justify-between px-3! text-xs! font-semibold focus-visible:ring-0! focus-visible:ring-offset-0!">
          <span className="truncate">{selected?.label ?? "Select"}</span>
          <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-4 shrink-0 opacity-60"><path d="m6 9 6 6 6-6" /></svg>
        </GlassDropdownMenuTrigger>
        <GlassDropdownMenuContent align={align} className="w-max! max-w-[min(26rem,calc(100vw-2rem))] overflow-visible whitespace-nowrap">
          {options.map((option) => (
            <GlassDropdownMenuItem key={option.value} onSelect={() => onChange(option.value)} className="h-8! whitespace-nowrap rounded-xl! px-3! text-xs!">
              {option.label}
            </GlassDropdownMenuItem>
          ))}
        </GlassDropdownMenuContent>
      </GlassDropdownMenu>
    </div>
  );
}

function MarketLoadingCard({ demo = false }: { demo?: boolean }) {
  const [ready, setReady] = useState(false);
  const [targetCount, setTargetCount] = useState(demo ? DEMO_OFFERS.length : 0);
  const [visibleCount, setVisibleCount] = useState(0);
  const [inView, setInView] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), 1000);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (demo) {
      setTargetCount(DEMO_OFFERS.length);
      return;
    }
    let alive = true;
    api<{ count?: number }>("/api/market/count")
      .then((payload) => {
        if (!alive) return;
        const count = Number(payload?.count);
        if (Number.isFinite(count) && count >= 0) setTargetCount(count);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [demo]);

  useEffect(() => {
    if (!ready) return;
    const node = cardRef.current;
    if (!node) return;
    if (!("IntersectionObserver" in window)) {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { threshold: 0.3 }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [ready]);

  useEffect(() => {
    if (inView) setVisibleCount(targetCount);
  }, [inView, targetCount]);

  if (!ready) return null;

  return (
    <div ref={cardRef} className="market-loading-card relative overflow-hidden rounded-[28px] border border-black/10 p-8 text-center shadow-[0_28px_70px_-40px_rgba(10,40,54,0.55)] dark:border-white/10">
      <div className="market-loader" aria-hidden="true">
        <span className="market-loader-ring market-loader-ring--a" />
        <span className="market-loader-ring market-loader-ring--b" />
        <span className="market-loader-ring market-loader-ring--c" />
        <span className="market-loader-globe" />
        <span className="market-loader-dot market-loader-dot--gold" />
        <span className="market-loader-dot market-loader-dot--teal" />
        <span className="market-loader-dot market-loader-dot--cream" />
      </div>
      <p className="text-[10px] font-bold uppercase tracking-[0.26em] text-[#a07c2c] dark:text-[#e7c77c]">CrewSouk Market</p>
      <h3 className="mt-1 flex flex-wrap items-center justify-center gap-x-2 text-2xl font-bold tracking-tight text-neutral-900 dark:text-white">
        <span>Gathering</span>
        <span className="inline-flex items-center text-[#2f8fa1] dark:text-[#8fdce6]">
          <SlidingNumber value={visibleCount} minDigits={Math.max(1, String(targetCount).length)} />
        </span>
        <span>open swaps</span>
      </h3>
      <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-300">Syncing approved duties, timings and roster matches…</p>
      <div className="market-loader-bars mt-4" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}

function MarketView({ demo, isAdmin, onOpenRoster, onOpenMembership, scrollToOfferId, onScrollToOfferHandled, initialFreeze, pendingAdminOfferId, onPendingAdminOfferHandled }: { demo: boolean; isAdmin?: boolean; onOpenRoster?: () => void; onOpenMembership?: () => void; scrollToOfferId?: number | null; onScrollToOfferHandled?: () => void; initialFreeze?: { active?: boolean; startAt?: string } | null; pendingAdminOfferId?: number | null; onPendingAdminOfferHandled?: () => void }) {
  const notify = useContext(ToastContext);
  const [offers, setOffers] = useState<Offer[]>(() => (demo ? DEMO_OFFERS : []));
  const offersRef = useRef<Offer[]>(offers);
  offersRef.current = offers;
  const [loading, setLoading] = useState(!demo);
  const [enteringIds, setEnteringIds] = useState<Set<number>>(new Set());
  const enteringTimers = useRef<Map<number, number>>(new Map());
  const scrollActivityRef = useRef(false);
  const scrollIdleTimerRef = useRef<number | null>(null);
  const pendingLiveRefreshRef = useRef(false);
  const [editOfferId, setEditOfferId] = useState<number | null>(null);
  const [screenshotOfferId, setScreenshotOfferId] = useState<number | null>(null);
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [renderedCount, setRenderedCount] = useState(0);

  useEffect(() => {
    if (pendingAdminOfferId == null || !isAdmin) return;
    setDetailId(null);
    setEditOfferId(pendingAdminOfferId);
    onPendingAdminOfferHandled?.();
  }, [pendingAdminOfferId, isAdmin, onPendingAdminOfferHandled]);
  const [freeze, setFreeze] = useState<Freeze>(() => initialFreeze ?? (new URLSearchParams(location.search).has("freeze") ? { active: true, startAt: new Date().toISOString() } : null));
  const [locked, setLocked] = useState(false);
  const [lockedCount, setLockedCount] = useState(0);
  const [teaser, setTeaser] = useState<{ dutyCode?: string; route?: string; startDate?: string; endDate?: string }[]>([]);
  const [savedSearch, setSavedSearch] = useState<SavedSearch | null>(() => {
    try {
      const raw = localStorage.getItem(SAVED_SEARCH_KEY);
      return raw ? (JSON.parse(raw) as SavedSearch) : null;
    } catch {
      return null;
    }
  });
  const [detailId, setDetailId] = useState<number | null>(() => {
    const id = Number(new URLSearchParams(location.search).get("offer"));
    return Number.isFinite(id) && id > 0 ? id : null;
  });
  const [watches, setWatches] = useState<Watch[]>([]);
  const [watchOpen, setWatchOpen] = useState(false);
  const [watchRoute, setWatchRoute] = useState("");
  const [watchFrom, setWatchFrom] = useState("");
  const [watchTo, setWatchTo] = useState("");
  const [watchFlags, setWatchFlags] = useState({ safetyPilot: false, compensation: false, augmenting: false, deadheading: false, freighter: false });
  const [watchError, setWatchError] = useState("");
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const scrollAnchorRef = useRef<{ id: number | null; top: number; y: number } | null>(null);
  const filtersRef = useRef<HTMLDivElement | null>(null);
  const [compactVisible, setCompactVisible] = useState(false);
  const forceCompact = new URLSearchParams(location.search).has("compact");
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [helpOpen, setHelpOpen] = useState(false);
  const [hasRoster, setHasRoster] = useState<boolean | null>(demo ? false : null);
  const [inviteDismissed, setInviteDismissed] = useState(() => {
    try {
      return localStorage.getItem("crewsouk_roster_invite_dismissed") === "1";
    } catch {
      return false;
    }
  });
  const [compareDismissed, setCompareDismissed] = useState(() => {
    try {
      return localStorage.getItem("crewsouk_compare_note_dismissed") === "1";
    } catch {
      return false;
    }
  });
  const pageSize = useMemo(() => (window.matchMedia("(max-width: 640px)").matches ? 8 : 16), []);
  const captureScrollAnchor = useCallback(() => {
    if (window.scrollY <= 8) {
      scrollAnchorRef.current = null;
      return;
    }
    const cards = document.querySelectorAll<HTMLElement>("[data-offer-id]");
    for (const card of cards) {
      const rect = card.getBoundingClientRect();
      if (rect.bottom > 0 && rect.top < window.innerHeight) {
        scrollAnchorRef.current = {
          id: Number(card.dataset.offerId),
          top: rect.top,
          y: window.scrollY
        };
        return;
      }
    }
    scrollAnchorRef.current = { id: null, top: 0, y: window.scrollY };
  }, []);
  const restoreScrollAnchor = useCallback(() => {
    const anchor = scrollAnchorRef.current;
    if (!anchor) return;
    scrollAnchorRef.current = null;
    if (anchor.id != null) {
      const card = document.querySelector<HTMLElement>(`[data-offer-id="${anchor.id}"]`);
      if (card) {
        const delta = card.getBoundingClientRect().top - anchor.top;
        if (Math.abs(delta) > 0.5) window.scrollBy(0, delta);
        return;
      }
    }
    if (Math.abs(window.scrollY - anchor.y) > 0.5) window.scrollTo(0, anchor.y);
  }, []);
  useLayoutEffect(() => {
    restoreScrollAnchor();
  }, [offers, restoreScrollAnchor]);

  useEffect(() => {
    if (demo) return;
    let alive = true;
    api<Market>("/api/market", { cache: "no-store" })
      .then((payload) => {
        if (alive) {
          setOffers(payload.offers || []);
          setFreeze(payload.freeze || null);
          setLocked(Boolean(payload.locked));
          setLockedCount(payload.lockedCount || 0);
          setTeaser(payload.teaser || []);
        }
      })
      .catch(() => {
        if (alive) setOffers([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [demo]);

  const markEnteringOffer = useCallback((offerId: number) => {
    setEnteringIds((prev) => {
      if (prev.has(offerId)) return prev;
      const next = new Set(prev);
      next.add(offerId);
      return next;
    });
    const existingTimer = enteringTimers.current.get(offerId);
    if (existingTimer) window.clearTimeout(existingTimer);
    const timer = window.setTimeout(() => {
      setEnteringIds((prev) => {
        if (!prev.has(offerId)) return prev;
        const next = new Set(prev);
        next.delete(offerId);
        return next;
      });
      enteringTimers.current.delete(offerId);
    }, 1600);
    enteringTimers.current.set(offerId, timer);
  }, []);

  useEffect(
    () => () => {
      for (const timer of enteringTimers.current.values()) window.clearTimeout(timer);
      enteringTimers.current.clear();
    },
    []
  );

  const syncMarketOffer = useCallback(
    async (offerId: number, animateNew = true) => {
      if (demo) return;
      if (scrollActivityRef.current) {
        pendingLiveRefreshRef.current = true;
        return;
      }
      try {
        const payload = await api<{ offer: Offer }>(`/api/offers/${offerId}`, { cache: "no-store" });
        if (scrollActivityRef.current) {
          pendingLiveRefreshRef.current = true;
          return;
        }
        const fresh = payload.offer;
        if (!fresh) return;
        const previous = offersRef.current;
        const index = previous.findIndex((offer) => Number(offer.offerId) === Number(offerId));
        const existed = index >= 0;
        let next: Offer[];
        if (index >= 0) {
          if (JSON.stringify(previous[index]) === JSON.stringify(fresh)) return;
          next = [...previous];
          next[index] = fresh;
        } else {
          next = [fresh, ...previous];
        }
        captureScrollAnchor();
        offersRef.current = next;
        setOffers(next);
        if (animateNew && !existed) markEnteringOffer(Number(offerId));
      } catch (error) {
        const status = (error as { status?: number })?.status;
        if (status === 404) {
          const previous = offersRef.current;
          const next = previous.filter((offer) => Number(offer.offerId) !== Number(offerId));
          if (next.length !== previous.length) {
            captureScrollAnchor();
            offersRef.current = next;
            setOffers(next);
          }
        }
      }
    },
    [demo, captureScrollAnchor, markEnteringOffer]
  );

  const refreshMarket = useCallback(
    async (animateNew = true) => {
      if (demo) return;
      if (scrollActivityRef.current) {
        pendingLiveRefreshRef.current = true;
        return;
      }
      try {
        const payload = await api<Market>("/api/market", { cache: "no-store" });
        if (scrollActivityRef.current) {
          pendingLiveRefreshRef.current = true;
          return;
        }
        const nextOffers = payload.offers || [];
        const previous = offersRef.current;
        const merged = mergeOfferSnapshot(previous, nextOffers);
        if (merged !== previous) {
          if (animateNew) {
            const known = new Set(previous.map((offer) => Number(offer.offerId)));
            for (const offer of nextOffers) {
              if (!known.has(Number(offer.offerId))) markEnteringOffer(Number(offer.offerId));
            }
          }
          captureScrollAnchor();
          offersRef.current = merged;
          setOffers(merged);
        }
        setFreeze((prev) => (JSON.stringify(prev) === JSON.stringify(payload.freeze || null) ? prev : payload.freeze || null));
        setLocked((prev) => (prev === Boolean(payload.locked) ? prev : Boolean(payload.locked)));
        setLockedCount((prev) => (prev === (payload.lockedCount || 0) ? prev : payload.lockedCount || 0));
        setTeaser((prev) => (JSON.stringify(prev) === JSON.stringify(payload.teaser || []) ? prev : payload.teaser || []));
      } catch {
        // Keep the current feed on a transient refresh failure.
      }
    },
    [demo, captureScrollAnchor, markEnteringOffer]
  );

  useEffect(() => {
    if (demo) return;
    const handleScroll = () => {
      scrollActivityRef.current = true;
      if (scrollIdleTimerRef.current != null) {
        window.clearTimeout(scrollIdleTimerRef.current);
      }
      scrollIdleTimerRef.current = window.setTimeout(() => {
        scrollIdleTimerRef.current = null;
        scrollActivityRef.current = false;
        if (pendingLiveRefreshRef.current) {
          pendingLiveRefreshRef.current = false;
          void refreshMarket(true);
        }
      }, 260);
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      if (scrollIdleTimerRef.current != null) {
        window.clearTimeout(scrollIdleTimerRef.current);
        scrollIdleTimerRef.current = null;
      }
      scrollActivityRef.current = false;
      pendingLiveRefreshRef.current = false;
    };
  }, [demo, refreshMarket]);

  useEffect(() => {
    if (demo) return;
    let closed = false;
    let connectedOnce = false;
    const removeOffer = (offerId: number) => {
      const previous = offersRef.current;
      const next = previous.filter((offer) => Number(offer.offerId) !== Number(offerId));
      if (next.length === previous.length) return;
      captureScrollAnchor();
      offersRef.current = next;
      setOffers(next);
    };
    const refreshTypes = new Set([
      "offer_created",
      "offer_approved",
      "offer_active",
      "offer_updated",
      "offer_staff_id_corrected",
      "offer_merged",
      "offer_repost_merged",
      "offer_promoted",
      "offer_merged_on_approval",
      "offer_created_manually",
      "late_staff_id_attached"
    ]);
    const removeTypes = new Set(["offer_withdrawn", "offer_expired", "offer_rejected"]);
    const enteringTypes = new Set(["offer_created", "offer_approved", "offer_active"]);
    const source = new EventSource("/api/events");
    source.addEventListener("open", () => {
      if (closed) return;
      if (connectedOnce) void refreshMarket(true);
      connectedOnce = true;
    });
    source.addEventListener("update", (event) => {
      if (closed) return;
      let data: any;
      try {
        data = JSON.parse((event as MessageEvent).data);
      } catch {
        return;
      }
      if (!data || data.type === "notification") return;
      if (scrollActivityRef.current) {
        pendingLiveRefreshRef.current = true;
        return;
      }
      if (data.type === "outdated_offers_expired") {
        const previous = offersRef.current;
        const next = previous.filter((offer) => !offer.expiresAt || Date.parse(offer.expiresAt) > Date.now());
        if (next.length !== previous.length) {
          captureScrollAnchor();
          offersRef.current = next;
          setOffers(next);
        }
        return;
      }
      const offerId = Number(data.entityId);
      if (!Number.isFinite(offerId)) return;
      if (removeTypes.has(data.type)) {
        removeOffer(offerId);
        return;
      }
      if (refreshTypes.has(data.type)) {
        if (data.type === "offer_created" && data.payload?.status !== "active") return;
        void syncMarketOffer(offerId, enteringTypes.has(data.type));
        const mergedId = Number(data.payload?.mergedOfferId);
        if (Number.isFinite(mergedId) && mergedId > 0) removeOffer(mergedId);
      }
    });
    return () => {
      closed = true;
      source.close();
    };
  }, [demo, captureScrollAnchor, syncMarketOffer, refreshMarket]);

  useEffect(() => {
    if (demo) return;
    let stopped = false;
    let running = false;
    const tick = () => {
      if (stopped || running || document.visibilityState === "hidden") return;
      if (scrollActivityRef.current) {
        pendingLiveRefreshRef.current = true;
        return;
      }
      running = true;
      void refreshMarket(true).finally(() => {
        running = false;
      });
    };
    const timer = window.setInterval(tick, 8000);
    const onVisible = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", tick);
    window.addEventListener("online", tick);
    window.addEventListener("pageshow", tick);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", tick);
      window.removeEventListener("online", tick);
      window.removeEventListener("pageshow", tick);
    };
  }, [demo, refreshMarket]);

  const loadWatches = useCallback(() => {
    if (demo) return;
    api<{ watches: Watch[] }>("/api/watchlist")
      .then((payload) => setWatches(payload.watches || []))
      .catch(() => setWatches([]));
  }, [demo]);
  useEffect(() => {
    loadWatches();
  }, [loadWatches]);

  useEffect(() => {
    if (demo) {
      setHasRoster(false);
      return;
    }
    let alive = true;
    api<{ rosters?: unknown[] }>("/api/my-roster")
      .then((payload) => {
        if (alive) setHasRoster(Boolean(payload.rosters?.length));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [demo]);

  useEffect(() => {
    if (savedSearch) setFilters(savedSearch.filters);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const range = useMemo(() => dateRange(filters), [filters]);
  const visible = useMemo(() => offers.filter((offer) => matchesCriteria(offer, filters, range)), [offers, filters, range]);
  const ordered = useMemo(() => sortOffers(visible, filters.sort), [visible, filters.sort]);
  useEffect(() => {
    let frame = 0;
    let lastCompact = false;
    const update = () => {
      frame = 0;
      const node = filtersRef.current;
      if (!node) return;
      const next = node.getBoundingClientRect().bottom < 72 && window.scrollY > 80;
      if (next === lastCompact) return;
      lastCompact = next;
      setCompactVisible(next);
    };
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, []);

  const signature = JSON.stringify(filters);
  useEffect(() => {
    setRenderedCount(pageSize);
  }, [signature, pageSize]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setRenderedCount((count) => Math.min(ordered.length, Math.max(count, pageSize) + pageSize));
        }
      },
      { rootMargin: "900px 0px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [ordered.length, pageSize]);

  const shown = ordered.slice(0, Math.max(renderedCount, pageSize));

  useEffect(() => {
    if (scrollToOfferId == null || loading) return;
    const targetId = Number(scrollToOfferId);
    if (!offers.some((offer) => Number(offer.offerId) === targetId)) {
      onScrollToOfferHandled?.();
      return;
    }
    if (JSON.stringify(filters) !== JSON.stringify(DEFAULT_FILTERS)) {
      setFilters(DEFAULT_FILTERS);
      return;
    }
    const index = ordered.findIndex((offer) => Number(offer.offerId) === targetId);
    if (index < 0) return;
    if (shown.length <= index) {
      setRenderedCount((count) => Math.max(count, index + 1, pageSize));
      return;
    }
    const timer = window.setTimeout(() => {
      const card = document.querySelector<HTMLElement>(`[data-offer-id="${targetId}"]`);
      if (!card) {
        setRenderedCount((count) => Math.max(count + 4, index + 1));
        return;
      }
      card.scrollIntoView({ behavior: "smooth", block: "center" });
      card.classList.add("offer-card-target");
      window.setTimeout(() => card.classList.remove("offer-card-target"), 2600);
      onScrollToOfferHandled?.();
    }, 80);
    return () => window.clearTimeout(timer);
  }, [scrollToOfferId, loading, offers, filters, ordered, shown.length, pageSize, onScrollToOfferHandled]);
  const active = useMemo(() => {
    const bits: string[] = [];
    if (filters.destination) bits.push(filters.destination.toUpperCase());
    if (range.from && range.to) bits.push(formatRange(range.from, range.to));
    else if (range.from) bits.push(`from ${formatRange(range.from, range.from)}`);
    else if (range.to) bits.push(`until ${formatRange(range.to, range.to)}`);
    if (filters.continent) bits.push(filters.continent);
    if (filters.tripType) bits.push(filters.tripType === "standard" ? "Standard trip" : filters.tripType.charAt(0).toUpperCase() + filters.tripType.slice(1));
    if (filters.match) bits.push(filters.match === "fit" ? "Fits" : filters.match === "possible" ? "Possible" : "Conflict");
    if (filters.compensation) bits.push("Compensation");
    if (filters.safetyPilot) bits.push("Safety pilot");
    if (filters.status === "expiring") bits.push("Expiring <72h");
    return bits.join(" · ");
  }, [filters, range]);

  const addWatch = async () => {
    setWatchError("");
    const start = parseDmy(watchFrom);
    const end = parseDmy(watchTo);
    if (start.error || end.error) {
      setWatchError(start.error || end.error || "");
      return;
    }
    const route = watchRoute.trim().toUpperCase();
    const body = {
      route: route || null,
      startDate: start.iso,
      endDate: end.iso,
      safetyPilot: watchFlags.safetyPilot,
      compensation: watchFlags.compensation,
      augmenting: watchFlags.augmenting,
      deadheading: watchFlags.deadheading,
      freighter: watchFlags.freighter
    };
    if (!body.route && !body.startDate && !body.endDate && !body.safetyPilot && !body.compensation && !body.augmenting && !body.deadheading && !body.freighter) {
      setWatchError("Add a route, a date, or a trip type.");
      return;
    }
    if (start.iso && end.iso && start.iso > end.iso) {
      setWatchError("The start date is after the end date.");
      return;
    }
    try {
      if (demo) {
        setWatches((prev) => [{ id: `demo-${Date.now()}`, ...body }, ...prev]);
      } else {
        const payload = await api<{ watch: Watch }>("/api/watchlist", { method: "POST", body });
        setWatches((prev) => [payload.watch, ...prev]);
      }
      setWatchRoute("");
      setWatchFrom("");
      setWatchTo("");
      setWatchFlags({ safetyPilot: false, compensation: false, augmenting: false, deadheading: false, freighter: false });
      notify("Watch added.");
    } catch (error) {
      const code = (error as Error).message;
      setWatchError(code === "membership_required" ? "A membership is needed for alerts." : "Could not add the watch.");
    }
  };

  const removeWatch = async (id: string) => {
    try {
      if (!demo) await api(`/api/watchlist/${encodeURIComponent(id)}`, { method: "DELETE" });
      setWatches((prev) => prev.filter((watch) => watch.id !== id));
      notify("Watch removed.");
    } catch {
      notify("Could not remove the watch.");
    }
  };

  const set = <K extends keyof Filters>(key: K, value: Filters[K]) => setFilters((prev) => ({ ...prev, [key]: value }));

  const persistSaved = (next: SavedSearch | null) => {
    setSavedSearch(next);
    try {
      if (next) localStorage.setItem(SAVED_SEARCH_KEY, JSON.stringify(next));
      else localStorage.removeItem(SAVED_SEARCH_KEY);
    } catch {
      // ignore storage failures
    }
  };
  const newSince = savedSearch ? offers.filter((offer) => !savedSearch.seen.includes(offer.offerId)).length : 0;
  const rememberSearch = () => {
    persistSaved({ filters, seen: offers.map((offer) => offer.offerId) });
    notify("Search remembered.");
  };
  const markSeen = () => {
    if (savedSearch) persistSaved({ ...savedSearch, seen: offers.map((offer) => offer.offerId) });
  };

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-neutral-500 dark:text-neutral-400">Duty swaps</p>
          <h2 className="text-3xl font-bold tracking-tight text-neutral-900 dark:text-white">Market</h2>
        </div>
        <span className="flex items-center gap-2 rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
          <span className="size-2 rounded-full bg-emerald-500" /> Live
        </span>
      </div>
      <LayoverPromo />
      {freeze?.active ? <FreezeBanner freeze={freeze} /> : null}
      {locked && teaser.length > 0 && (
        <div className="relative">
          <div className="pointer-events-none grid grid-cols-1 gap-3 opacity-50 blur-[3px] select-none sm:grid-cols-2 lg:grid-cols-4">
            {teaser.map((item, index) => (
              <GlassCard key={`${item.dutyCode || "duty"}-${index}`} className="p-4">
                <div className="text-[10px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">{item.dutyCode || "Duty"}</div>
                <div className="mt-1 text-lg font-bold text-neutral-900 dark:text-white">{item.route || "Route"}</div>
                <div className="text-xs text-neutral-500 dark:text-neutral-400">{item.startDate} → {item.endDate}</div>
              </GlassCard>
            ))}
          </div>
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent via-white/20 to-white/50 dark:to-neutral-950/60" />
        </div>
      )}
      {locked && (
        <GlassCard className="flex w-full flex-wrap items-center justify-between gap-3 rounded-full px-5 py-4 sm:px-6">
          <div>
            <div className="text-sm font-semibold">Membership needed to see every swap</div>
            <div className="text-sm opacity-70">{lockedCount} open swaps are waiting. Your trial has ended.</div>
            <div className="text-[11px] font-semibold text-[#8a6a1f] dark:text-[#e7c77c]">AED 9.99 / month or AED 79.99 / year · 4 months free</div>
          </div>
          <GlassButton onClick={onOpenMembership}>Activate membership</GlassButton>
        </GlassCard>
      )}
      {savedSearch && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={markSeen}
            className="flex min-w-0 items-center gap-2 rounded-full border border-black/10 bg-white/55 px-3 py-1.5 text-sm font-semibold shadow-sm dark:border-white/10 dark:bg-white/10"
          >
            <span className="truncate">My saved search</span>
            {newSince > 0 && <span className="shrink-0 text-xs text-emerald-700 dark:text-emerald-300">{newSince} new since your last check</span>}
          </button>
          <button type="button" onClick={() => persistSaved(null)} className="text-sm font-semibold text-neutral-600 underline-offset-4 hover:underline dark:text-neutral-300">
            Forget saved search
          </button>
        </div>
      )}
      {(compactVisible || forceCompact) && <CompactFilters filters={filters} set={set} onMore={() => filtersRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })} />}
      <div ref={filtersRef}>
      <GlassCard id="market-filters" className="p-4">
        <button type="button" onClick={() => setFiltersOpen((value) => !value)} aria-expanded={filtersOpen} className="flex w-full items-center justify-between gap-3 text-left">
          <span className="text-sm font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-200">Filters</span>
          <svg className={`size-4 shrink-0 transition-transform duration-300 ${filtersOpen ? "rotate-180" : ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
        </button>
        <div className={`grid transition-[grid-template-rows] duration-300 ${filtersOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
          <div className="overflow-hidden">
            <div className="grid grid-cols-2 gap-3 pt-3 md:grid-cols-4">
          <div className="col-span-2 flex flex-col gap-1.5 rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm dark:border-white/10 dark:bg-white/[0.05]">
            <FieldLabel info="Tap the field to choose a start and end date. Start date alone shows duties starting that day. End date alone shows duties finishing that day. Both dates show duties that start and finish inside the window.">Dates</FieldLabel>
            <DateRangeInput
              from={filters.dateFrom}
              to={filters.dateTo}
              onChange={(from, to) => { set("dateFrom", from); set("dateTo", to); }}
              label="Filter dates"
            />
            {range.error && <span className="text-xs font-medium text-red-600 dark:text-red-300">{range.error}</span>}
          </div>
          <label className="flex flex-col gap-1.5 rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm dark:border-white/10 dark:bg-white/[0.05]">
            <FieldLabel info="Matches any airport code in the offer's ordered route. Use a 3-letter code such as FRA.">Destination</FieldLabel>
            <input className={inputClass} value={filters.destination} onChange={(event) => set("destination", event.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3))} placeholder="e.g. FRA" maxLength={3} />
          </label>
          <FilterDropdown label="Status" value={filters.status} onChange={(next) => set("status", next || "active")} options={[{ value: "active", label: "Open offers" }, { value: "expiring", label: "Expiring soon (<72h)" }]} />
          <FilterDropdown label="Matches" value={filters.match} onChange={(next) => set("match", next || "")} options={[{ value: "", label: "All" }, { value: "fit", label: "Perfect match" }, { value: "possible", label: "Possible match" }, { value: "conflict", label: "Conflicts" }]} />
          <div className="flex flex-col gap-2 rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm dark:border-white/10 dark:bg-white/[0.05]">
            <Checkbox size="sm" label="Compensation offered" theme="light" checked={filters.compensation} onChange={(checked) => set("compensation", checked)} color="#2f8fa1" />
            <Checkbox size="sm" label="Safety pilot" theme="light" checked={filters.safetyPilot} onChange={(checked) => set("safetyPilot", checked)} color="#2f8fa1" />
          </div>
          <FilterDropdown label="Continent" value={filters.continent} onChange={(next) => set("continent", next || "")} options={[{ value: "", label: "All continents" }, ...CONTINENTS.map((name) => ({ value: name, label: name }))]} />
          <FilterDropdown label="Trip type" value={filters.tripType} onChange={(next) => set("tripType", next || "")} options={[{ value: "", label: "All trip types" }, { value: "augmenting", label: "Augmenting" }, { value: "deadheading", label: "Deadheading" }, { value: "standard", label: "Standard" }, { value: "freighter", label: "Freighter (DWC)" }]} />
          <FilterDropdown label="Sort" value={filters.sort} onChange={(next) => set("sort", next || "fresh")} options={[{ value: "fresh", label: "Newly posted" }, { value: "added", label: "Newly added" }, { value: "date-asc", label: "Nearest duty first" }, { value: "date-desc", label: "Furthest duty first" }]} />
          <div className="col-span-2 flex items-end justify-end md:col-span-4">
            <button type="button" className="text-sm font-semibold text-neutral-600 underline-offset-4 hover:underline dark:text-neutral-300" onClick={() => setFilters(DEFAULT_FILTERS)}>
              Reset filters
            </button>
          </div>
        </div>
        </div>
        </div>
      </GlassCard>
      </div>

      <div className="flex min-h-6 flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-medium text-neutral-600 dark:text-neutral-300">
          {loading ? "Preparing the market…" : active ? `${active} · ${ordered.length} offer${ordered.length === 1 ? "" : "s"}` : `${ordered.length} offers`}
        </span>
        <div className="flex items-center gap-3">
          {active && (
            <button type="button" onClick={rememberSearch} className="text-sm font-semibold text-neutral-600 underline-offset-4 hover:underline dark:text-neutral-300">
              Remember this search
            </button>
          )}
        </div>
      </div>

      {hasRoster === false && !inviteDismissed && (
        <GlassCard className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <div className="text-sm font-semibold">Want to compare offers with your duties?</div>
            <p className="text-sm opacity-70">Your roster adds date-fit labels. It does not create more offers.</p>
          </div>
          <div className="flex items-center gap-2">
            <GlassButton size="sm" onClick={onOpenRoster}>See how My Roster works</GlassButton>
            <button
              type="button"
              className="text-sm font-semibold underline-offset-4 hover:underline"
              onClick={() => {
                setInviteDismissed(true);
                try { localStorage.setItem("crewsouk_roster_invite_dismissed", "1"); } catch {}
              }}
            >
              Dismiss
            </button>
          </div>
        </GlassCard>
      )}

      <GlassCard className="flex flex-col gap-3 p-4">
        <button type="button" onClick={() => setWatchOpen((value) => !value)} aria-expanded={watchOpen} className="flex w-full flex-wrap items-center justify-between gap-2 text-left">
          <span className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-200">
            Watchlist
            <span className="rounded-full bg-black/[0.06] px-2 py-0.5 text-xs font-semibold text-neutral-700 dark:bg-white/10 dark:text-neutral-200">{watches.length}</span>
          </span>
          <span className="flex items-center gap-2 text-xs font-medium text-neutral-500 dark:text-neutral-400">
            Get alerts for a route, date range, safety pilot, or compensation
            <svg className={`size-4 shrink-0 transition-transform duration-300 ${watchOpen ? "rotate-180" : ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
          </span>
        </button>
        <div className={`grid transition-[grid-template-rows] duration-300 ${watchOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
          <div className="overflow-hidden">
            <div className="flex flex-col gap-3 pt-1">
          <form
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-4"
            onSubmit={(event) => {
              event.preventDefault();
              addWatch();
            }}
          >
            <label className="flex flex-col gap-1.5 rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm dark:border-white/10 dark:bg-white/[0.05]">
              <FieldLabel>Route</FieldLabel>
              <input className={inputClass} value={watchRoute} onChange={(event) => setWatchRoute(event.target.value.toUpperCase().replace(/[^A-Z -]/g, "").slice(0, 16))} placeholder="e.g. FRA" maxLength={16} autoComplete="off" />
            </label>
            <div className="flex flex-col gap-1.5 rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm dark:border-white/10 dark:bg-white/[0.05] sm:col-span-1 md:col-span-2">
              <FieldLabel>Dates</FieldLabel>
              <DateRangeInput
                from={watchFrom}
                to={watchTo}
                onChange={(fromValue, toValue) => {
                  setWatchFrom(fromValue);
                  setWatchTo(toValue);
                }}
                label="Watch dates"
              />
            </div>
            <div className="flex items-center justify-center rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm dark:border-white/10 dark:bg-white/[0.05]">
              <GlassButton type="submit">Add watch</GlassButton>
            </div>
            <div className="col-span-2 grid grid-cols-2 gap-x-6 gap-y-2 rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm dark:border-white/10 dark:bg-white/[0.05] sm:grid-cols-3 md:col-span-4">
              {([
                ["safetyPilot", "Safety pilot duties"],
                ["compensation", "Compensation offered (flight or SIM)"],
                ["freighter", "Freighter (DWC)"],
                ["augmenting", "Augmenting trips"],
                ["deadheading", "Deadheading trips"]
              ] as const).map(([key, label]) => (
                <label key={key} className="flex min-w-0 cursor-pointer items-center gap-2">
                  <Checkbox size="sm" label="" theme="light" checked={watchFlags[key]} onChange={(checked) => setWatchFlags((prev) => ({ ...prev, [key]: checked }))} color="#2f8fa1" />
                  <span className="min-w-0 text-sm font-medium text-neutral-700 dark:text-neutral-300">{label}</span>
                </label>
              ))}
            </div>
            {watchError && <p className="col-span-2 text-xs font-medium text-red-600 dark:text-red-300 md:col-span-4">{watchError}</p>}
          </form>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Alerts go to your linked Telegram chat and follow your digest and quiet-hour settings. <a href="#settings" className="underline underline-offset-4">Open Settings</a> to connect Telegram.
          </p>
          <div className="flex flex-col gap-2">
            {watches.length === 0 && <p className="text-xs text-neutral-500 dark:text-neutral-400">No alerts yet. Add a route, dates, or trip type to get notified when a match appears.</p>}
            {watches.map((watch) => {
              const matches = offers.filter((offer) => watchMatches(offer, watch)).length;
              return (
                <div key={watch.id} className="watch-live-card flex items-center justify-between gap-3 rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.045] p-2.5 dark:border-emerald-400/15 dark:bg-emerald-400/[0.055]">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="watch-radar" aria-hidden="true">
                      <span className="watch-radar-ring" />
                      <span className="watch-radar-ring watch-radar-ring--late" />
                      <span className="watch-radar-core" />
                    </span>
                    <div className="min-w-0">
                      <strong className="block truncate text-sm text-neutral-900 dark:text-white">{watchLabel(watch)}</strong>
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                        <span className="watch-active-badge"><span className="watch-active-dot" />Active</span>
                        <span>{matches ? `${matches} open offer${matches === 1 ? "" : "s"} match now` : "No open matches right now"}</span>
                      </span>
                      <span className="mt-0.5 block text-[11px] leading-snug text-neutral-500 dark:text-neutral-400">We'll notify you when new matching duties land in the Market.</span>
                    </div>
                  </div>
                  <GlassButton size="sm" onClick={() => removeWatch(watch.id)}>Remove</GlassButton>
                </div>
              );
            })}
          </div>
            </div>
          </div>
        </div>
      </GlassCard>

      <GlassCard className="p-4">
        <button type="button" onClick={() => setHelpOpen((value) => !value)} aria-expanded={helpOpen} className="flex w-full items-center justify-between gap-3 text-left">
          <span className="text-sm font-semibold">How the Market and matching labels work</span>
          <svg className={`size-4 shrink-0 transition-transform duration-300 ${helpOpen ? "rotate-180" : ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
        </button>
        <div className={`grid transition-[grid-template-rows] duration-300 ${helpOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
          <div className="overflow-hidden">

            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-xs opacity-80">
              <li><strong>Fits known dates and stated request:</strong> the incoming dates fit your remaining known roster, and your outgoing duty matches the poster's dates and route.</li>
              <li><strong>Possible — upload or check your roster:</strong> we still need roster details, or the poster's request is incomplete.</li>
              <li><strong>Conflict:</strong> a known duty overlaps the incoming date, or your outgoing duty does not match the request.</li>
              <li><strong>Freshness:</strong> when the offer was last updated. Staff IDs are masked unless your account is referral-verified.</li>
              <li><strong>Open offers:</strong> all active approved offers. <strong>Expiring soon (&lt;72h)</strong> keeps duties that start within the next 72 hours.</li>
              <li><strong>Compensation offered:</strong> found from money emojis, currency amounts, “willing to pay”, payment/cash/paid/incentive/reimburse and similar wording. Treat it as a signal, not an agreement.</li>
              <li><strong>Expires in:</strong> the countdown shows when the offer leaves the Market — 24 hours before the duty starts, using Dubai time.</li>
              <li><strong>Dates:</strong> tap the date field to open the calendar and pick a start and end date. Start date alone shows duties starting that day; both dates show duties that start and finish inside the window.</li>
              <li><strong>Continent:</strong> derived from the first non-base airport in the route. Use it to narrow the Market by region.</li>
              <li><strong>Sort:</strong> most recent on group, newly added, nearest duty first, or furthest duty first.</li>
            </ul>
          </div>
        </div>
      </GlassCard>

      {loading ? (
        <MarketLoadingCard demo={demo} />
      ) : range.error ? null : shown.length === 0 ? (
        <GlassCard className="p-6 text-sm text-neutral-700 dark:text-neutral-300">{offers.length ? "No offers match these filters." : "No open offers right now."}</GlassCard>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" style={{ overflowAnchor: "none" }}>
            {shown.map((offer) => (
              <div
                key={offer.offerId}
                className={enteringIds.has(Number(offer.offerId)) ? "offer-card-enter" : undefined}
              >
                <OfferCard
                  offer={offer}
                  onOpen={(id) => setDetailId(id)}
                  isAdmin={isAdmin}
                  onEdit={(id) => { setDetailId(null); setEditOfferId(id); }}
                  onScreenshot={(id) => { setDetailId(null); setScreenshotOfferId(id); }}
                />
              </div>
            ))}
          </div>
          <div ref={sentinelRef} />
          {!loading && ordered.length > 0 && (
            <div className="pt-2 text-center text-[11px] font-semibold uppercase tracking-[0.18em] text-neutral-500 dark:text-neutral-400">
              {shown.length >= ordered.length ? `All ${ordered.length} offer${ordered.length === 1 ? "" : "s"} shown` : `Showing ${shown.length} of ${ordered.length} · scroll for more`}
            </div>
          )}
        </>
      )}

      <OfferDetailModal
        open={detailId !== null}
        offerId={detailId}
        demo={demo}
        isAdmin={isAdmin}
        onClose={() => setDetailId(null)}
        onOpen={(id) => setDetailId(id)}
        onEdit={(id) => { setDetailId(null); setEditOfferId(id); }}
        onScreenshot={(id) => { setDetailId(null); setScreenshotOfferId(id); }}
      />
      {editOfferId && (
        <AdminOfferEditorModal
          offerId={editOfferId}
          onClose={() => setEditOfferId(null)}
          onSaved={(savedId) => { void syncMarketOffer(savedId, false); }}
        />
      )}
      {screenshotOfferId && (
        <AdminOfferSourceModal
          offerId={screenshotOfferId}
          onClose={() => setScreenshotOfferId(null)}
          onEdit={(id) => { setScreenshotOfferId(null); setEditOfferId(id); }}
        />
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- shell */

function Toasts({ items, onDone }: { items: { id: number; message: string }[]; onDone: (id: number) => void }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4">
      {items.map((item) => (
        <ToastItem key={item.id} item={item} onDone={onDone} />
      ))}
    </div>
  );
}

function ToastItem({ item, onDone }: { item: { id: number; message: string }; onDone: (id: number) => void }) {
  useEffect(() => {
    const timer = window.setTimeout(() => onDone(item.id), 3200);
    return () => window.clearTimeout(timer);
  }, [item.id, onDone]);
  return <div className="pointer-events-auto w-full max-w-sm rounded-2xl border border-white/15 bg-neutral-900/95 px-4 py-3 text-sm font-medium text-white shadow-xl backdrop-blur">{item.message}</div>;
}

const AUTH_PRIMARY = "inline-flex h-11 w-full items-center justify-center rounded-full border border-[#b8960c]/40 bg-[#f3d488] px-4 text-sm font-semibold text-[#3d2c00] shadow-sm transition hover:bg-[#f7dfa3] disabled:cursor-not-allowed disabled:opacity-60";
const AUTH_SECONDARY = "inline-flex h-11 w-full items-center justify-center rounded-full border border-black/10 bg-white/85 px-4 text-sm font-semibold text-neutral-900 shadow-sm transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-60 dark:border-white/15 dark:bg-white/10 dark:text-white dark:hover:bg-white/15";
const AUTH_LINK = "text-left text-xs font-semibold text-neutral-600 underline underline-offset-4 transition hover:text-neutral-900 dark:text-neutral-300 dark:hover:text-white";

function PasswordChecklist({ value }: { value: string }) {
  const checks = [
    ["length", "At least 8 characters", value.length >= 8],
    ["letter", "At least one letter", /[A-Za-z]/.test(value)],
    ["number", "At least one number", /[0-9]/.test(value)]
  ] as const;
  return (
    <ul className="password-requirements flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {checks.map(([key, label, met]) => (
        <li key={key} className={`flex items-center gap-1.5 ${met ? "text-emerald-700 dark:text-emerald-300" : "text-neutral-500 dark:text-neutral-400"}`}>
          <span className={`grid size-3.5 place-items-center rounded-full border ${met ? "border-emerald-500 bg-emerald-500 text-white" : "border-neutral-400"}`}>
            {met && <svg viewBox="0 0 24 24" width="9" height="9" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>}
          </span>
          {label}
        </li>
      ))}
    </ul>
  );
}

function BiometricSignupModal({ label, onDone }: { label: string; onDone: (added: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [added, setAdded] = useState(false);
  useLockBodyScroll(true);

  const add = async () => {
    setError("");
    setBusy(true);
    try {
      const options = await api("/api/auth/webauthn/register/options", { method: "POST", body: {} });
      const response = await startRegistration({ optionsJSON: options as never });
      const discoverable = Boolean((response as { clientExtensionResults?: { credProps?: { rk?: boolean } } }).clientExtensionResults?.credProps?.rk);
      await api("/api/auth/webauthn/register/verify", { method: "POST", body: { response, discoverable } });
      setAdded(true);
      window.setTimeout(() => onDone(true), 800);
    } catch {
      setError("Could not add biometric sign-in. Try again or skip for now.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-layer fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-4">
      <GlassCard solid material="tinted" className="flex w-full max-w-sm flex-col items-center gap-3 bg-white p-6 text-center text-neutral-900 dark:bg-neutral-900 dark:text-white">
        <div className={`grid size-14 place-items-center rounded-full ${added ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300" : "bg-[#2f8fa1]/12 text-[#2f8fa1] dark:bg-white/10 dark:text-[#8fd4de]"}`}>
          {added
            ? <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 5 5L20 7" /></svg>
            : <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4" /><path d="M14 13.12c0 2.38 0 6.38-1 8.88" /><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02" /><path d="M2 12a10 10 0 0 1 18-6" /><path d="M2 16h.01" /><path d="M21.8 16c.2-2 .131-5.354 0-6" /><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2" /><path d="M8.65 22c.21-.66.45-1.32.57-2" /><path d="M9 6.8a6 6 0 0 1 9 5.2v2" /></svg>}
        </div>
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-neutral-500 dark:text-neutral-400">{added ? "Ready" : "One more step"}</p>
        <h2 className="text-2xl font-bold tracking-tight">{added ? "Biometric sign-in added" : "Protect your account"}</h2>
        <p className="text-sm text-neutral-600 dark:text-neutral-300">
          {added ? "Enter your staff number at sign-in, then use the passkey saved here." : `Add ${label} now so you can sign in with your staff number and one tap next time.`}
        </p>
        {!added && <p className="text-[11px] text-neutral-500 dark:text-neutral-400">You can add or remove it later in Settings.</p>}
        {error && <p className="text-xs font-medium text-red-600 dark:text-red-300">{error}</p>}
        {!added && (
          <div className="mt-1 flex w-full flex-col gap-2">
            <button type="button" onClick={add} disabled={busy} className={AUTH_PRIMARY}>{busy ? "Waiting for biometrics…" : `Add ${label}`}</button>
            <button type="button" onClick={() => onDone(false)} className={AUTH_LINK + " text-center"} disabled={busy}>Skip for now</button>
          </div>
        )}
      </GlassCard>
    </div>
  );
}

function ResetSuccessModal({ onContinue }: { onContinue: () => void }) {
  return (
    <div className="modal-layer fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-4" onClick={onContinue}>
      <GlassCard solid material="tinted" className="flex w-full max-w-sm flex-col items-center gap-3 bg-white p-6 text-center text-neutral-900 dark:bg-neutral-900 dark:text-white" >
        <div className="grid size-16 place-items-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
          <svg viewBox="0 0 64 64" width="52" height="52" fill="none"><circle cx="32" cy="32" r="28" stroke="currentColor" strokeWidth="3" opacity="0.18" /><path d="M19 33.5 28.5 43 46 22" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </div>
        <h2 className="text-2xl font-bold tracking-tight">Password updated</h2>
        <p className="text-sm text-neutral-600 dark:text-neutral-300">Sign in again with your new password. Tip: add biometric sign-in in Settings so next time is just one tap.</p>
        <button type="button" onClick={onContinue} className={AUTH_PRIMARY}>Back to sign in</button>
      </GlassCard>
    </div>
  );
}

function FirstLoginNotificationsModal({ onEnable, onSkip, busy }: { onEnable: () => void; onSkip: () => void; busy: boolean }) {
  useLockBodyScroll(true);
  return (
    <div className="modal-layer fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-4">
      <GlassCard solid material="tinted" className="flex w-full max-w-sm flex-col items-center gap-3 bg-white p-6 text-center text-neutral-900 dark:bg-neutral-900 dark:text-white">
        <div className="grid size-14 place-items-center rounded-full bg-[#2f8fa1]/12 text-[#2f8fa1] dark:bg-white/10 dark:text-[#8fd4de]">
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8" /><path d="M10.3 21a2 2 0 0 0 3.4 0" /></svg>
        </div>
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-neutral-500 dark:text-neutral-400">Notifications</p>
        <h2 className="text-2xl font-bold tracking-tight">Don’t miss a swap</h2>
        <p className="text-sm text-neutral-600 dark:text-neutral-300">
          Allow notifications so we can alert you when a match, watchlist item, or chain update needs your attention.
        </p>
        <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
          On iPhone, add CrewSouk to your Home Screen first. You can change this anytime in Settings.
        </p>
        <div className="mt-1 flex w-full flex-col gap-2">
          <button type="button" onClick={onEnable} disabled={busy} className={AUTH_PRIMARY}>
            {busy ? "Turning on…" : "Enable notifications"}
          </button>
          <button type="button" onClick={onSkip} disabled={busy} className={AUTH_LINK + " text-center"}>
            Not now
          </button>
        </div>
      </GlassCard>
    </div>
  );
}

async function enablePushForDevice() {
  try {
    if (
      typeof Notification === "undefined" ||
      !("serviceWorker" in navigator) ||
      !("PushManager" in window)
    ) {
      return;
    }
    const info = await api<PushInfo>("/api/push/config").catch(() => null);
    if (!info?.enabled || !info.publicKey) return;
    const permission = await Notification.requestPermission();
    if (permission !== "granted") return;
    const registration = await navigator.serviceWorker.register("/sw.js", {
      updateViaCache: "none"
    });
    await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(info.publicKey)
    });
    await api("/api/push/subscribe", {
      method: "POST",
      body: { subscription: subscription.toJSON() }
    });
  } catch {
    // best effort; the Settings toggle can enable it later
  }
}

declare const __BUILD_ID__: string;
const APP_BUILD_ID = typeof __BUILD_ID__ === "string" ? __BUILD_ID__ : "dev";

const INSTALL_DISMISS_KEY = "crewsouk_install_dismissed";
const INSTALL_DISMISS_DAYS = 14;

function InstallBanner() {
  const [prompt, setPrompt] = useState<any>(null);
  const [visible, setVisible] = useState(false);
  const [ios, setIos] = useState(false);

  useEffect(() => {
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as any).standalone === true;
    if (standalone) return;
    try {
      const stored = localStorage.getItem(INSTALL_DISMISS_KEY);
      if (stored === "installed") return;
      const dismissedAt = Number(stored || 0);
      if (dismissedAt && Date.now() - dismissedAt < INSTALL_DISMISS_DAYS * 86_400_000) return;
    } catch {
      // ignore
    }
    const iosDevice = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
    setIos(iosDevice);
    const onPrompt = (event: any) => {
      event.preventDefault();
      setPrompt(event);
      setVisible(true);
    };
    const onReady = () => {
      const deferred = (window as any).__deferredInstallPrompt;
      if (deferred) {
        setPrompt(deferred);
        setVisible(true);
      }
    };
    const onInstalled = () => {
      try {
        localStorage.setItem(INSTALL_DISMISS_KEY, "installed");
      } catch {
        // ignore
      }
      (window as any).__deferredInstallPrompt = null;
      setPrompt(null);
      setVisible(false);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("install-prompt-ready", onReady);
    window.addEventListener("appinstalled", onInstalled);
    onReady();
    let timer = 0;
    if (iosDevice) {
      timer = window.setTimeout(() => setVisible(true), 1600);
    }
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("install-prompt-ready", onReady);
      window.removeEventListener("appinstalled", onInstalled);
      if (timer) window.clearTimeout(timer);
    };
  }, []);

  if (!visible) return null;
  const dismiss = () => {
    try {
      localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now()));
    } catch {
      // ignore
    }
    setVisible(false);
  };
  return (
    <div className="mb-4 flex w-full items-center gap-3 rounded-2xl border border-white/60 bg-white/85 px-4 py-3 shadow-sm backdrop-blur dark:border-white/10 dark:bg-neutral-900/85">
      <img src="/brand/crewsouk-logo-transparent.png" alt="" className="size-9 shrink-0 object-contain" />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold text-neutral-900 dark:text-white">Install CrewSouk</p>
        <p className="text-[11px] leading-snug text-neutral-600 dark:text-neutral-300">
          {ios ? "Tap Share, then Add to Home Screen." : "Open it full-screen from your home screen."}
        </p>
      </div>
      {!ios && prompt && (
        <button
          type="button"
          onClick={async () => {
            try {
              prompt.prompt();
              const choice = await prompt.userChoice;
              (window as any).__deferredInstallPrompt = null;
              if (choice?.outcome === "accepted") {
                try {
                  localStorage.setItem(INSTALL_DISMISS_KEY, "installed");
                } catch {
                  // ignore
                }
                setPrompt(null);
                setVisible(false);
              } else {
                setPrompt(null);
              }
            } catch {
              // ignore
            }
          }}
          className="shrink-0 rounded-full bg-[#0f3345] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#16465c] dark:bg-[#8fdce6] dark:text-[#06222b]"
        >
          Install
        </button>
      )}
      <button
        type="button"
        onClick={dismiss}
        className="shrink-0 rounded-full px-2 py-1 text-[11px] font-semibold text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-white"
      >
        Dismiss
      </button>
    </div>
  );
}

function AuthView({ onAuthenticated, initialError }: { onAuthenticated: () => Promise<void>; initialError?: string }) {
  const notify = useContext(ToastContext);
  const invite = useMemo(() => readInviteLink(), []);
  const reset = useMemo(() => readResetLink(), []);
  const focusTelegram = useMemo(() => new URLSearchParams(location.search).get("focus") === "telegram", []);
  const [mode, setMode] = useState<"login" | "register" | "reset">(() => (reset ? "reset" : invite ? "register" : "login"));
  const [introOverride, setIntroOverride] = useState<string | null>(() => {
    if (reset) return reset.username ? `Reset link ready for ${reset.username}. Choose a new password — the reset code from the email is already filled in.` : "Reset link ready. Choose a new password — the reset code from the email is already filled in.";
    if (invite) return invite.staff ? "You're invited. Choose a password to set up your account — your invitation code and staff number from the email are already filled in." : "You're invited. Choose a password to set up your account — your invitation code from the email is already filled in.";
    return null;
  });
  const [theme, setTheme] = useState(() => (document.documentElement.dataset.theme === "dark" ? "dark" : "light"));

  const [loginUsername, setLoginUsername] = useState(() => {
    try {
      const remembered = localStorage.getItem("lastUsername") || "";
      return /^\d{6}$/.test(remembered) ? remembered : "";
    } catch {
      return "";
    }
  });
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState(initialError || "");
  const [loginBusy, setLoginBusy] = useState(false);

  const [inviteApplied] = useState(Boolean(invite));
  const [inviteCode, setInviteCode] = useState(invite?.code || "");
  const [registerStaff, setRegisterStaff] = useState(invite?.staff || "");
  const [registerPassword, setRegisterPassword] = useState("");
  const [registerConfirm, setRegisterConfirm] = useState("");
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [consentNudge, setConsentNudge] = useState(false);
  const [registerError, setRegisterError] = useState("");
  const [registerBusy, setRegisterBusy] = useState(false);

  const [resetStaff, setResetStaff] = useState(reset?.username || "");
  const [resetCode, setResetCode] = useState(reset?.code || "");
  const [newPassword, setNewPassword] = useState("");
  const [resetConfirm, setResetConfirm] = useState("");
  const [resetError, setResetError] = useState("");
  const [resetStatus, setResetStatus] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [requestBusy, setRequestBusy] = useState(false);
  const [resetDone, setResetDone] = useState(false);

  const [bioLabel, setBioLabel] = useState("");
  const [bioAvailable, setBioAvailable] = useState(false);
  const [bioSignup, setBioSignup] = useState(false);
  const bioResolve = useRef<((added: boolean) => void) | null>(null);

  const intro = introOverride || (mode === "login"
    ? "Invitation-only market for B777 first officers. Sign in, or redeem an invitation to join. We’re between us."
    : mode === "register"
      ? "Registration is invitation-only. Enter your invitation code and six-digit staff number to create your account."
      : "Use the one-time reset code from your admin to set a new password. Reset codes expire after 30 minutes.");
  const title = mode === "login" ? "Sign in" : mode === "register" ? "Create crew account" : "Reset password";

  useEffect(() => {
    if (reset) cleanAuthUrl("/reset/", ["reset", "u", "username"]);
    else if (invite) cleanAuthUrl("/invite/", ["invite", "staff"]);
  }, [invite, reset]);

  useEffect(() => {
    if (!biometricsSupported()) return;
    setBioLabel(biometricLabel());
    let alive = true;
    platformAuthenticatorIsAvailable()
      .then((available) => {
        if (alive && available) setBioAvailable(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const switchMode = (next: "login" | "register" | "reset") => {
    setMode(next);
    setIntroOverride(null);
    setLoginError("");
    setRegisterError("");
    setResetError("");
  };

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    document.documentElement.style.colorScheme = next;
    try {
      localStorage.setItem("swap_theme", next);
    } catch {
      // ignore
    }
    setTheme(next);
  };

  const finish = async (session?: { csrfToken?: string | null }) => {
    if (session?.csrfToken) csrfToken = session.csrfToken;
    await onAuthenticated();
  };

  const submitLogin = async () => {
    setLoginError("");
    const username = loginUsername.trim();
    setLoginBusy(true);
    try {
      const session = await api<{ csrfToken?: string; user: User }>("/api/auth/login", { method: "POST", body: { username, password: loginPassword, client: clientMetadata() } });
      try {
        localStorage.setItem("lastUsername", username);
      } catch {
        // ignore
      }
      await finish(session);
    } catch (error) {
      setLoginError(authErrorText(error));
    } finally {
      setLoginBusy(false);
    }
  };

  const biometricLogin = async () => {
    const username = loginUsername.trim();
    if (!username) {
      setLoginError("Enter your staff number first.");
      throw new Error("no_username");
    }
    setLoginError("");
    setLoginBusy(true);
    try {
      const options = await api("/api/auth/webauthn/login/options", { method: "POST", body: { username } });
      const response = await startAuthentication({ optionsJSON: options as never });
      const session = await api<{ csrfToken?: string; user: User }>("/api/auth/webauthn/login/verify", { method: "POST", body: { username, response, client: clientMetadata() } });
      try {
        localStorage.setItem("lastUsername", username);
      } catch {
        // ignore
      }
      await finish(session);
    } catch (error) {
      setLoginError(authErrorText(error));
      throw error;
    } finally {
      setLoginBusy(false);
    }
  };

  const askBiometric = () => {
    if (!biometricsSupported()) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      bioResolve.current = resolve;
      setBioSignup(true);
    });
  };

  const submitRegister = async () => {
    setRegisterError("");
    if (registerPassword !== registerConfirm) {
      setRegisterError("Passwords do not match.");
      return;
    }
    const problem = passwordProblem(registerPassword);
    if (problem) {
      setRegisterError(problem);
      return;
    }
    setRegisterBusy(true);
    try {
      const session = await api<{ csrfToken?: string; user: User }>("/api/auth/register", { method: "POST", body: { inviteCode, username: registerStaff, password: registerPassword, acceptTerms: true, client: clientMetadata() } });
      if (session.csrfToken) csrfToken = session.csrfToken;
      try {
        localStorage.setItem("lastUsername", registerStaff.trim());
      } catch {
        // ignore
      }
      const added = await askBiometric();
      await finish(session);
      notify(added ? "Crew account created with biometric sign-in." : "Crew account created.");
    } catch (error) {
      setRegisterError(authErrorText(error));
    } finally {
      setRegisterBusy(false);
    }
  };

  const requestReset = async () => {
    setResetError("");
    setResetStatus("");
    if (!/^\d{6}$/.test(resetStaff.trim())) {
      setResetError("Enter your six-digit staff number first.");
      return;
    }
    setRequestBusy(true);
    try {
      await api("/api/auth/request-reset", { method: "POST", body: { staffNumber: resetStaff.trim() } });
      setResetStatus("If this staff number is registered, a code is on its way to your Emirates email. It expires in 30 minutes.");
      notify("Check your Emirates email for the code.");
    } catch (error) {
      setResetError(authErrorText(error));
    } finally {
      setRequestBusy(false);
    }
  };

  const submitReset = async () => {
    setResetError("");
    if (newPassword !== resetConfirm) {
      setResetError("Passwords do not match.");
      return;
    }
    const problem = passwordProblem(newPassword);
    if (problem) {
      setResetError(problem);
      return;
    }
    setResetBusy(true);
    try {
      await api("/api/auth/reset-password", { method: "POST", body: { username: resetStaff, resetCode, newPassword } });
      setNewPassword("");
      setResetConfirm("");
      setResetDone(true);
    } catch (error) {
      setResetError(authErrorText(error));
    } finally {
      setResetBusy(false);
    }
  };

  return (
    <div className="app-bg flex min-h-dvh flex-col items-center justify-start px-4 pb-10 pt-6">
      <div className="w-full max-w-[28.5rem]">
        <InstallBanner />
        <GlassCard className="relative flex w-full flex-col gap-3 overflow-hidden p-7">
          <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-[linear-gradient(90deg,#0f3345,#2f93a4_55%,#a5791a)] dark:bg-[linear-gradient(90deg,#8fdce6,#d8b45a)]" />
          <button type="button" onClick={toggleTheme} aria-label="Switch theme" title="Switch theme" className={`${TOP_ICON_BUTTON} absolute right-4 top-4`}>
            {theme === "dark" ? SUN_ICON : MOON_ICON}
          </button>
          <img src="/brand/crewsouk-logo-transparent.png" alt="CrewSouk" className="size-[4.6rem] object-contain drop-shadow" />
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-neutral-500 dark:text-neutral-400">Authorised crew only</p>
          {focusTelegram && <p className="rounded-xl border border-amber-300/40 bg-amber-100/50 px-3 py-2 text-xs font-medium text-amber-900 dark:border-amber-300/20 dark:bg-amber-300/10 dark:text-amber-200">Sign in to connect Telegram and open your alert settings.</p>}
          <h2 className="text-3xl font-bold tracking-tight text-neutral-900 dark:text-white">{title}</h2>
          <p className="text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">{intro}</p>

          {mode === "login" && (
            <form className="mt-2 flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); void submitLogin(); }}>
              <label className="flex flex-col gap-1.5 text-sm font-medium text-neutral-700 dark:text-neutral-200">
                Staff number (6 digits)
                <input className={`${inputClass} h-11`} value={loginUsername} onChange={(event) => setLoginUsername(event.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" maxLength={6} placeholder="123456" autoComplete="username webauthn" />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium text-neutral-700 dark:text-neutral-200">
                Password
                <input className={`${inputClass} h-11`} type="password" value={loginPassword} onChange={(event) => setLoginPassword(event.target.value)} autoComplete="current-password" />
              </label>
              <button type="submit" disabled={loginBusy} className={AUTH_PRIMARY}>{loginBusy ? "Signing in…" : "Sign in"}</button>
              {bioAvailable && (
                <>
                  <GlassSlideToConfirm
                    size="md"
                    pendingLabel="Waiting for biometrics…"
                    successLabel="Signed in"
                    errorLabel="Try again"
                    onConfirm={biometricLogin}
                    onConfirmError={() => {}}
                    disabled={loginBusy}
                    fillClassName="bg-[#f3d488] text-[#3d2c00]"
                    className="w-full"
                  >
                    {`Slide to use ${bioLabel}`}
                  </GlassSlideToConfirm>
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400">Enter your staff number, then use your device biometric. Password sign-in stays available.</p>
                </>
              )}
              {loginError && <p className="text-xs font-medium text-red-600 dark:text-red-300" role="alert">{loginError}</p>}
            </form>
          )}

          {mode === "login" && (
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-2 border-t border-black/10 pt-3 dark:border-white/10">
              <button type="button" className={AUTH_LINK} onClick={() => switchMode("register")}>Have an invitation code?</button>
              <button type="button" className={AUTH_LINK} onClick={() => switchMode("reset")}>Redeem a password reset code</button>
            </div>
          )}

          {mode === "register" && (
            <form className="mt-2 flex flex-col gap-3" onSubmit={(event) => {
              event.preventDefault();
              if (!acceptTerms) {
                setAcceptTerms(true);
                setConsentNudge(true);
                try {
                  navigator.vibrate?.(10);
                } catch {
                  // haptics are optional
                }
                window.setTimeout(() => {
                  setConsentNudge(false);
                  void submitRegister();
                }, 560);
                return;
              }
              void submitRegister();
            }}>
              {inviteApplied && (
                <p className="flex items-center gap-1.5 rounded-xl border border-emerald-300/40 bg-emerald-100/50 px-3 py-2 text-xs font-semibold text-emerald-800 dark:border-emerald-300/20 dark:bg-emerald-300/10 dark:text-emerald-200">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 5 5L20 7" /></svg>
                  Invitation ready — your code from the email is filled in.
                </p>
              )}
              <label className="flex flex-col gap-1.5 text-sm font-medium text-neutral-700 dark:text-neutral-200">
                Invitation code
                <input className={`${inputClass} h-11 uppercase`} value={inviteCode} onChange={(event) => setInviteCode(event.target.value.toUpperCase())} autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} placeholder="CS-XXXX-XXXX" />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium text-neutral-700 dark:text-neutral-200">
                Staff number (6 digits)
                <input className={`${inputClass} h-11`} value={registerStaff} onChange={(event) => setRegisterStaff(event.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" maxLength={6} placeholder="123456" autoComplete="username" />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium text-neutral-700 dark:text-neutral-200">
                Password
                <input className={`${inputClass} h-11`} type="password" value={registerPassword} onChange={(event) => setRegisterPassword(event.target.value)} autoComplete="new-password" />
              </label>
              <PasswordChecklist value={registerPassword} />
              <label className="flex flex-col gap-1.5 text-sm font-medium text-neutral-700 dark:text-neutral-200">
                Confirm password
                <input className={`${inputClass} h-11`} type="password" value={registerConfirm} onChange={(event) => setRegisterConfirm(event.target.value)} autoComplete="new-password" />
              </label>
              <button type="submit" disabled={registerBusy} className={AUTH_PRIMARY}>{registerBusy ? "Creating account…" : "Create crew account"}</button>
              <div className={`flex items-start gap-2.5 rounded-xl border border-black/10 bg-white/50 p-2.5 dark:border-white/10 dark:bg-white/[0.05] ${consentNudge ? "consent-nudge" : ""}`}>
                <Checkbox size="sm" label="" theme="light" checked={acceptTerms} onChange={setAcceptTerms} color="#2f8fa1" />
                <p className="text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">
                  I agree to the <a href="/terms.html" target="_blank" rel="noopener" className="underline underline-offset-2">Terms of Use</a> and <a href="/privacy.html" target="_blank" rel="noopener" className="underline underline-offset-2">Privacy Policy</a>.
                </p>
              </div>
              {registerError && <p className="text-xs font-medium text-red-600 dark:text-red-300" role="alert">{registerError}</p>}
              <button type="button" className={AUTH_LINK} onClick={() => switchMode("login")}>Back to sign in</button>
            </form>
          )}

          {mode === "reset" && (
            <form className="mt-2 flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); void submitReset(); }}>
              <p className="text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">Enter your six-digit staff number and we'll email a one-time code to your Emirates address. It expires in 30 minutes.</p>
              <label className="flex flex-col gap-1.5 text-sm font-medium text-neutral-700 dark:text-neutral-200">
                Staff number (6 digits)
                <input className={`${inputClass} h-11`} value={resetStaff} onChange={(event) => setResetStaff(event.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" maxLength={6} placeholder="123456" autoComplete="username" />
              </label>
              <button type="button" onClick={() => void requestReset()} disabled={requestBusy} className={AUTH_SECONDARY}>{requestBusy ? "Sending…" : "Email me a reset code"}</button>
              {resetStatus && <p className="text-[11px] text-neutral-500 dark:text-neutral-400" role="status">{resetStatus}</p>}
              <label className="flex flex-col gap-1.5 text-sm font-medium text-neutral-700 dark:text-neutral-200">
                Reset code
                <input className={`${inputClass} h-11 uppercase`} value={resetCode} onChange={(event) => setResetCode(event.target.value.toUpperCase())} autoComplete="off" placeholder="RST-XXXX-XXXX-XXXX" />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium text-neutral-700 dark:text-neutral-200">
                New password
                <input className={`${inputClass} h-11`} type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" />
              </label>
              <PasswordChecklist value={newPassword} />
              <label className="flex flex-col gap-1.5 text-sm font-medium text-neutral-700 dark:text-neutral-200">
                Confirm new password
                <input className={`${inputClass} h-11`} type="password" value={resetConfirm} onChange={(event) => setResetConfirm(event.target.value)} autoComplete="new-password" />
              </label>
              <button type="submit" disabled={resetBusy} className={AUTH_PRIMARY}>{resetBusy ? "Updating…" : "Set new password"}</button>
              {resetError && <p className="text-xs font-medium text-red-600 dark:text-red-300" role="alert">{resetError}</p>}
              <button type="button" className={AUTH_LINK} onClick={() => switchMode("login")}>Back to sign in</button>
            </form>
          )}
        </GlassCard>
        <p className="mt-4 text-center text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
          Questions? Email us — we’re here: <a href="mailto:hello@crewsouk.app" className="underline underline-offset-2">hello@crewsouk.app</a>
        </p>
      </div>
      {bioSignup && (
        <BiometricSignupModal
          label={bioLabel || "passkey"}
          onDone={(added) => {
            setBioSignup(false);
            bioResolve.current?.(added);
            bioResolve.current = null;
          }}
        />
      )}
      {resetDone && <ResetSuccessModal onContinue={() => { setResetDone(false); switchMode("login"); }} />}
    </div>
  );
}

type NotificationItem = { id: number; kind: string; title: string; body: string; link?: string | null; action?: { type?: string; confirmationId?: number; step?: number } | null; read_at?: string | null; created_at?: string };

const TOP_ICON_BUTTON = "grid size-10 place-items-center rounded-xl border border-black/10 bg-white/80 text-neutral-600 shadow-sm transition hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-neutral-200 dark:hover:bg-white/15";
const INVITE_BUTTON = "inline-flex h-10 items-center gap-2 rounded-xl border border-[#b9a7f5] bg-[#efeaff] px-3 text-[#5b3fb0] shadow-sm transition hover:bg-[#e6ddff] dark:border-[#7c63c9]/50 dark:bg-[#2a2140] dark:text-[#d8ccff] dark:hover:bg-[#332850]";

const SUN_ICON = (<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>);
const MOON_ICON = (<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" /></svg>);
const BELL_ICON = (<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8" /><path d="M10.3 21a2 2 0 0 0 3.4 0" /></svg>);

const DEMO_ROSTER: Roster = {
  id: 1,
  sourceId: "demo-roster",
  status: "parsed",
  rosterMonth: "2026-12",
  uploadedAt: new Date().toISOString(),
  duties: [
    { id: 1, category: "flight", startDate: "2026-12-15", endDate: "2026-12-18", flightDate: "2026-12-15", dutyCode: "772", route: "DXB–CPT", times: ["09:10", "16:45"] },
    { id: 2, category: "off", startDate: "2026-12-19", endDate: "2026-12-19" },
    { id: 3, category: "flight", startDate: "2026-12-20", endDate: "2026-12-21", flightDate: "2026-12-20", dutyCode: "516", route: "DXB–DEL", times: ["02:40", "11:05"], evidence: { manualSplit: true, splitDate: "2026-12-21" } }
  ]
};

function rosterMonthLabel(key?: string | null) {
  if (!key || !/^\d{4}-\d{2}$/.test(key)) return "Roster";
  const [year, month] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function statusTone(status: string) {
  if (status === "parsed") return "bg-emerald-500/15 text-emerald-800 dark:text-emerald-200";
  if (status === "error") return "bg-red-500/15 text-red-800 dark:text-red-200";
  return "bg-amber-400/20 text-amber-900 dark:text-amber-100";
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1_048_576) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

function uploadRosterImage(file: File, rosterMonth: string, onProgress: (value: number) => void) {
  return new Promise<{ sourceId: string }>((resolve, reject) => {
    const form = new FormData();
    form.append("kind", "personal");
    form.append("image", file);
    form.append("rosterMonth", rosterMonth || "auto");
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/uploads");
    xhr.withCredentials = true;
    if (csrfToken) xhr.setRequestHeader("X-CSRF-Token", csrfToken);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText || "{}");
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else reject(new Error(data.error || `http_${xhr.status}`));
      } catch {
        reject(new Error("upload_failed"));
      }
    };
    xhr.onerror = () => reject(new Error("network"));
    xhr.send(form);
  });
}

type CalendarDuty = RosterDuty & { sourceId?: string; rosterMonth?: string | null; archived?: boolean };

function aggregateRosterDuties(rosters: Roster[]) {
  const seen = new Set<string>();
  const list: CalendarDuty[] = [];
  for (const roster of rosters) {
    for (const duty of roster.duties || []) {
      if (!duty.startDate) continue;
      const key = [duty.startDate, duty.endDate || duty.startDate, duty.category || "", duty.dutyCode || "", duty.route || ""].join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ ...duty, sourceId: roster.sourceId, rosterMonth: roster.rosterMonth, archived: Boolean(roster.archived || duty.archived) });
    }
  }
  return list;
}

function sourceForDate(rosters: Roster[], iso: string) {
  const month = iso.slice(0, 7);
  const active = rosters.filter((roster) => !roster.archived && roster.status !== "error");
  return (active.find((roster) => roster.rosterMonth === month) || active[0] || null)?.sourceId || null;
}

function dutyChipLabel(duty: CalendarDuty) {
  switch (duty.category) {
    case "off": return "OFF";
    case "training": return "TRG";
    case "sim": return "SIM";
    case "office": return "OFFICE";
    case "sby": return "SBY";
    case "rsv": return "RSV";
    case "avbl": return "AVBL";
    case "rest": return "REST";
    default: return [duty.dutyCode, duty.route].filter(Boolean).join(" ") || (duty.category && duty.category !== "unknown" ? duty.category : "?");
  }
}

function dutyChipTone(category?: string) {
  switch (category) {
    case "flight": return "bg-cyan-500/15 text-cyan-900 dark:text-cyan-100";
    case "sim": return "bg-amber-400/20 text-amber-900 dark:text-amber-100";
    case "sby":
    case "rsv": return "bg-violet-500/15 text-violet-900 dark:text-violet-100";
    case "avbl": return "bg-emerald-500/15 text-emerald-900 dark:text-emerald-100";
    case "rest":
    case "off": return "bg-neutral-500/10 text-neutral-700 dark:text-neutral-300";
    default: return "bg-black/[0.06] text-neutral-800 dark:bg-white/10 dark:text-neutral-100";
  }
}

function calendarDutyStart(duty: CalendarDuty) {
  const start = duty.startDate || "";
  const end = duty.endDate || duty.startDate || "";
  if (
    duty.category === "flight" &&
    duty.flightDate &&
    duty.flightDate >= start &&
    duty.flightDate <= end
  ) {
    return duty.flightDate;
  }
  return duty.startDate;
}

function dutyIataCodes(duty: CalendarDuty) {
  const source = Array.isArray(duty.routeCodes) && duty.routeCodes.length ? duty.routeCodes : String(duty.route || "").toUpperCase().match(/\b[A-Z]{3}\b/g) || [];
  const seen = new Set<string>();
  const codes: string[] = [];
  for (const raw of source) {
    const code = String(raw || "").toUpperCase();
    if (!/^[A-Z]{3}$/.test(code) || seen.has(code)) continue;
    seen.add(code);
    codes.push(code);
    if (codes.length === 2) break;
  }
  return codes;
}

function RosterCalendar({ monthKey, duties, splitMode, onEdit, onCreate, onSplit }: { monthKey: string; duties: CalendarDuty[]; splitMode: boolean; onEdit: (duty: CalendarDuty) => void; onCreate: (iso: string) => void; onSplit: (duty: CalendarDuty, splitDate: string) => void }) {
  const [year, month] = monthKey.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1, 1));
  const offset = (first.getUTCDay() + 6) % 7;
  const start = new Date(first.getTime() - offset * 86_400_000);
  return (
    <div className="mt-3 grid grid-cols-7 gap-1">
      {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => (
        <div key={day} className="py-1 text-center text-[10px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">{day}</div>
      ))}
      {Array.from({ length: 42 }, (_, index) => {
        const date = new Date(start.getTime() + index * 86_400_000);
        const iso = date.toISOString().slice(0, 10);
        const inMonth = date.getUTCMonth() === month - 1;
        const nextIso = new Date(date.getTime() + 86_400_000).toISOString().slice(0, 10);
        const dayDuties = duties.filter((duty) => {
          const end = duty.endDate || duty.startDate;
          const displayStart = calendarDutyStart(duty);
          return displayStart && iso >= displayStart && iso <= end!;
        });
        const priority: Record<string, number> = { flight: 9, training: 8, sim: 7, sby: 6, rsv: 5, avbl: 4, office: 3, rest: 2, off: 1 };
        const bestPriority = dayDuties.reduce((max, duty) => Math.max(max, priority[duty.category || "unknown"] || 0), 0);
        const visibleDuties = dayDuties.filter((duty) => (priority[duty.category || "unknown"] || 0) === bestPriority);
        const splitHere = duties.some((duty) => duty.evidence?.manualSplit && duty.evidence?.splitDate === iso);
        const spanning = splitMode && index % 7 !== 6 ? duties.find((duty) => {
          if (duty.archived) return false;
          const end = duty.endDate || duty.startDate;
          const displayStart = calendarDutyStart(duty);
          return displayStart && displayStart <= iso && end! >= nextIso;
        }) : null;
        const addable = inMonth && !dayDuties.length;
        return (
          <div
            key={iso}
            className={`relative min-h-20 rounded-xl border p-1.5 transition ${inMonth ? "border-black/[0.06] bg-white/45 dark:border-white/10 dark:bg-white/[0.04]" : "border-transparent bg-transparent opacity-40"} ${addable ? "cursor-pointer hover:border-amber-400/50 hover:bg-amber-400/10" : ""}`}
            onClick={addable ? () => onCreate(iso) : undefined}
            title={addable ? "Add a duty on this day" : undefined}
          >
            <div className="text-[11px] font-semibold tabular-nums text-neutral-600 dark:text-neutral-300">{date.getUTCDate()}</div>
            {splitHere && (
              <>
                <span aria-hidden className="pointer-events-none absolute inset-y-1 -left-0.5 w-0.5 rounded bg-amber-400" />
                <span title="Split here" className="pointer-events-none absolute right-1 top-1 size-2 rounded-full bg-amber-400 ring-2 ring-amber-200/70" />
              </>
            )}
            <div className="mt-1 flex flex-col gap-1">
              {visibleDuties.map((duty) => (
                <button
                  key={duty.id}
                  type="button"
                  disabled={duty.archived}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (!duty.archived) onEdit(duty);
                  }}
                  title={duty.archived ? "Past month — view only" : "Click to edit"}
                  className={`relative w-full rounded-[5px] p-0 text-left ${duty.archived ? "cursor-default opacity-60" : "cursor-pointer"}`}
                >
                  {duty.category === "flight" && dutyIataCodes(duty).length ? (
                    <span className="flex flex-col gap-0.5">
                      {dutyIataCodes(duty).map((code) => (
                        <span key={code} className={`block whitespace-nowrap rounded-[4px] border px-1 py-0.5 text-center text-[10px] font-bold ${dutyChipTone(duty.category)} ${duty.uncertain ? "border-amber-400/70" : duty.selected ? "border-emerald-500/60" : "border-transparent"} ${duty.selected && duty.uncertain ? "shadow-[inset_0_0_0_1px_rgba(16,185,129,0.55)]" : ""}`}>{code}</span>
                      ))}
                    </span>
                  ) : (
                    <span className={`block whitespace-nowrap rounded-[4px] border px-1 py-0.5 text-center text-[10px] font-bold ${dutyChipTone(duty.category)} ${duty.uncertain ? "border-amber-400/70" : duty.selected ? "border-emerald-500/60" : "border-transparent"} ${duty.selected && duty.uncertain ? "shadow-[inset_0_0_0_1px_rgba(16,185,129,0.55)]" : ""}`}>{dutyChipLabel(duty)}</span>
                  )}
                  {duty.uncertain && <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-amber-500" />}
                </button>
              ))}
            </div>
            {spanning && (
              <button
                type="button"
                aria-label="Split trip between these two days"
                title="Split here"
                onClick={(event) => {
                  event.stopPropagation();
                  onSplit(spanning, nextIso);
                }}
                className="absolute -right-1.5 top-1/2 z-10 grid size-5 -translate-y-1/2 place-items-center rounded-full border border-[#b8960c]/40 bg-white/90 text-[#8a6900] shadow-sm dark:bg-neutral-900"
              >
                <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12" /></svg>
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

const DUTY_CATEGORIES = [
  { value: "flight", label: "Flight" },
  { value: "off", label: "Day off" },
  { value: "rest", label: "Rest" },
  { value: "sim", label: "SIM" },
  { value: "training", label: "Training" },
  { value: "sby", label: "Standby" },
  { value: "rsv", label: "Reserve" },
  { value: "avbl", label: "Available" },
  { value: "office", label: "Office" },
  { value: "unknown", label: "Other" }
];

function isoToDmy(iso?: string | null) {
  return iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "";
}

function DialogButton({ children, onClick, disabled, tone, className }: { children: ReactNode; onClick?: () => void; disabled?: boolean; tone?: "gold" | "danger"; className?: string }) {
  const toneClass =
    tone === "gold"
      ? "border-[#b8960c]/40 bg-[#f3d488] text-[#3d2c00] hover:bg-[#f7dfa3]"
      : tone === "danger"
        ? "border-red-300/50 bg-red-400/15 text-red-700 hover:bg-red-400/25 dark:border-red-400/30 dark:text-red-200"
        : "border-black/10 bg-white/85 text-neutral-900 hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-white dark:hover:bg-white/15";
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-2 text-xs font-semibold shadow-sm transition disabled:opacity-50 sm:text-sm ${toneClass} ${className || ""}`}>
      {children}
    </button>
  );
}

function DutyDialog({ initial, create, roster, nextDuty, onClose, onSaved, notify, onUndoable }: { initial: CalendarDuty | null; create: { sourceId: string; iso: string } | null; roster: Roster | null; nextDuty: CalendarDuty | null; onClose: () => void; onSaved: () => void; notify: (message: string) => void; onUndoable?: (entry: { label: string; run: () => Promise<void> }) => void }) {
  useLockBodyScroll(true);
  const [start, setStart] = useState(isoToDmy(initial?.startDate || create?.iso));
  const [end, setEnd] = useState(isoToDmy(initial?.endDate || create?.iso));
  const [code, setCode] = useState(initial?.dutyCode || "");
  const [route, setRoute] = useState(initial?.route || "");
  const [category, setCategory] = useState(initial?.category || (create ? "rest" : "unknown"));
  const [splitDate, setSplitDate] = useState(isoToDmy(initial?.endDate || initial?.startDate));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [offered, setOffered] = useState(Boolean(initial?.selected));

  const save = async () => {
    setError("");
    const startParsed = parseDmy(start);
    const endParsed = parseDmy(end);
    if (startParsed.error || endParsed.error) { setError(startParsed.error || endParsed.error || ""); return; }
    if (!startParsed.iso) { setError("A start date is required."); return; }
    if (startParsed.iso && endParsed.iso && endParsed.iso < startParsed.iso) { setError("End date must be on or after the start date."); return; }
    const body = { start_date: startParsed.iso, end_date: endParsed.iso, duty_code: code.trim(), route: route.trim(), category };
    const before = initial
      ? { start_date: initial.startDate, end_date: initial.endDate, duty_code: initial.dutyCode || "", route: initial.route || "", category: initial.category || "unknown" }
      : null;
    setBusy(true);
    try {
      if (initial) await api(`/api/my-roster/duties/${initial.id}`, { method: "PUT", body });
      else if (create) await api("/api/my-roster/duties", { method: "POST", body: { sourceId: create.sourceId, ...body } });
      notify(initial ? "Trip updated." : "Duty added.");
      if (initial && before) {
        onUndoable?.({
          label: "Edit trip",
          run: async () => {
            await api(`/api/my-roster/duties/${initial.id}`, { method: "PUT", body: before });
            await onSaved();
          }
        });
      }
      onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!initial) return;
    setBusy(true);
    try {
      await api(`/api/my-roster/duties/${initial.id}`, { method: "DELETE" });
      notify("Trip deleted.");
      onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggleSelect = async () => {
    if (!initial) return;
    const next = !offered;
    try {
      await api(`/api/my-roster/duties/${initial.id}/select`, { method: "POST", body: { selected: next } });
      setOffered(next);
      notify(next ? "Trip offered for swap." : "Trip is no longer offered.");
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const split = async () => {
    if (!initial) return;
    const parsed = parseDmy(splitDate);
    if (parsed.error || !parsed.iso) { setError(parsed.error || "Choose a split date."); return; }
    const before = { start_date: initial.startDate, end_date: initial.endDate, duty_code: initial.dutyCode || "", route: initial.route || "", category: initial.category || "unknown" };
    const sourceId = initial.sourceId;
    const splitIso = parsed.iso;
    setBusy(true);
    try {
      await api(`/api/my-roster/duties/${initial.id}/split`, { method: "POST", body: { splitDate: splitIso } });
      notify("Trip split.");
      onUndoable?.({
        label: "Split trip",
        run: async () => {
          const payload = await api<{ rosters: Roster[] }>("/api/my-roster");
          const roster = (payload.rosters || []).find((entry) => entry.sourceId === sourceId);
          const created = (roster?.duties || []).find((duty) => duty.id !== initial.id && duty.startDate === splitIso);
          if (created) await api(`/api/my-roster/duties/${created.id}`, { method: "DELETE" });
          await api(`/api/my-roster/duties/${initial.id}`, { method: "PUT", body: before });
          await onSaved();
        }
      });
      onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const merge = async () => {
    if (!initial || !nextDuty) return;
    const firstBefore = { start_date: initial.startDate, end_date: initial.endDate, duty_code: initial.dutyCode || "", route: initial.route || "", category: initial.category || "flight" };
    const removed = nextDuty.sourceId
      ? { sourceId: nextDuty.sourceId, start_date: nextDuty.startDate, end_date: nextDuty.endDate, duty_code: nextDuty.dutyCode || "", route: nextDuty.route || "", category: nextDuty.category || "flight" }
      : null;
    setBusy(true);
    try {
      await api(`/api/my-roster/duties/${initial.id}/merge`, { method: "POST", body: { mergeWithId: nextDuty.id } });
      notify("Trips merged.");
      if (removed) {
        onUndoable?.({
          label: "Merge trips",
          run: async () => {
            await api(`/api/my-roster/duties/${initial.id}`, { method: "PUT", body: firstBefore });
            await api("/api/my-roster/duties", { method: "POST", body: removed });
            await onSaved();
          }
        });
      }
      onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-layer fixed inset-0 z-40 flex items-end justify-center bg-black/45 sm:items-center sm:p-6" onClick={onClose}>
      <div className="w-full max-w-2xl" onClick={(event) => event.stopPropagation()}>
        <GlassCard solid material="tinted" className="flex w-full flex-col gap-4 bg-white p-6 text-neutral-900 dark:bg-neutral-900 dark:text-white">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.18em] opacity-60">Calendar trip</div>
              <div className="text-2xl font-bold tracking-tight">{initial ? "Edit trip" : "Add duty"}</div>
            </div>
            <DialogButton onClick={onClose}>Close</DialogButton>
          </div>
          {initial?.uncertain && (
            <div className="rounded-xl bg-amber-400/15 px-3 py-2 text-xs text-amber-900 sm:col-span-2 dark:text-amber-100">
              <p>This duty may have been misread — double-check the dates and the duty code.</p>
              {Array.isArray(initial.evidence?.uncertainReasons) && initial.evidence.uncertainReasons.length > 0 && (
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {initial.evidence.uncertainReasons.map((reason, index) => <li key={index}>{reason}</li>)}
                </ul>
              )}
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5 rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm sm:col-span-2 dark:border-white/10 dark:bg-white/[0.05]">
              <FieldLabel>Dates</FieldLabel>
              <DateRangeInput
                from={start}
                to={end}
                onChange={(fromValue, toValue) => {
                  setStart(fromValue);
                  setEnd(toValue || fromValue);
                }}
                label="Duty dates"
              />
            </div>
            <label className="flex flex-col gap-1.5 rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm dark:border-white/10 dark:bg-white/[0.05]">
              <FieldLabel>Duty code</FieldLabel>
              <input className={inputClass} value={code} onChange={(event) => setCode(event.target.value.toUpperCase().slice(0, 4))} placeholder="045" maxLength={4} />
            </label>
            <FilterDropdown label="Category" value={category} options={DUTY_CATEGORIES} onChange={setCategory} align="center" />
            <label className="flex flex-col gap-1.5 rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm sm:col-span-2 dark:border-white/10 dark:bg-white/[0.05]">
              <FieldLabel>Route</FieldLabel>
              <input className={inputClass} value={route} onChange={(event) => setRoute(event.target.value.toUpperCase())} placeholder="GIG-EZE-GIG" />
            </label>
          </div>
          {error && <p className="text-xs font-medium text-red-600 dark:text-red-300">{error}</p>}
          <div className="flex flex-nowrap items-center gap-1.5">
            <DialogButton tone="gold" className="flex-1 min-w-0" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</DialogButton>
            {initial && (
              <>
                <DialogButton className="flex-1 min-w-0" onClick={toggleSelect}>{offered ? "Stop offer" : "Offer"}</DialogButton>
                <DialogButton tone="danger" className="flex-1 min-w-0" onClick={remove} disabled={busy}>Delete</DialogButton>
              </>
            )}
          </div>
          {initial && (
            <>
              <div className="flex flex-nowrap items-end gap-1.5 border-t border-black/10 pt-3 dark:border-white/10">
                <label className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <FieldLabel>Split from</FieldLabel>
                  <DateInput value={splitDate} onChange={setSplitDate} label="Split date" />
                </label>
                <DialogButton className="min-w-0" onClick={split} disabled={busy}>Split</DialogButton>
                {nextDuty && <DialogButton className="min-w-0" onClick={merge} disabled={busy}>Merge</DialogButton>}
              </div>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                Split starts the second trip on the chosen date (use the first day that should belong to it). Merge joins this trip with the next trip in the calendar; no date is needed.
              </p>
            </>
          )}
        </GlassCard>
      </div>
    </div>
  );
}

const SHARE_ROLES = [
  { value: "partner", label: "Partner" },
  { value: "children", label: "Children" },
  { value: "friend", label: "Friend" },
  { value: "family", label: "Family" }
];

function ShareDialog({ open, sourceId, initial, onClose, notify, onSaved }: { open: boolean; sourceId: string | null; initial: RosterShareSettings; onClose: () => void; notify: (message: string) => void; onSaved?: (next: { contacts: { email: string; role: string }[]; gender: string | null }) => void }) {
  const idRef = useRef(0);
  const gender = initial?.gender || null;
  const makeRow = (contact?: { email?: string; role?: string } | null) => ({ id: idRef.current++, email: contact?.email || "", role: contact?.role || "partner" });
  const [contacts, setContacts] = useState<{ id: number; email: string; role: string }[]>(() => {
    const rows = (initial?.contacts || []).filter((contact) => contact?.email).map((contact) => makeRow(contact));
    return rows.length ? rows : [makeRow(null)];
  });
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [revealed, setRevealed] = useState<number | null>(null);
  const revealTimer = useRef(0);
  const saveTimer = useRef(0);
  const mounted = useRef(false);
  const pending = useRef(false);
  const openedRef = useRef(false);
  const resettingRef = useRef(false);
  const contactsRef = useRef(contacts);
  contactsRef.current = contacts;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  useEffect(() => {
    if (!open) {
      openedRef.current = false;
      return;
    }
    if (openedRef.current) return;
    openedRef.current = true;
    const rows = (initial?.contacts || []).filter((contact) => contact?.email).map((contact) => makeRow(contact));
    resettingRef.current = true;
    setContacts(rows.length ? rows : [makeRow(null)]);
    setStatus("");
    setRevealed(null);
    setSaveState("idle");
  }, [open, initial]);

  const updateContact = (id: number, patch: Partial<{ email: string; role: string }>) => {
    setContacts((prev) => prev.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)));
  };

  const removeContact = (id: number) => {
    setContacts((prev) => {
      const next = prev.filter((entry) => entry.id !== id);
      return next.length ? next : [makeRow(null)];
    });
    setRevealed(null);
  };

  const persist = (rows: { id: number; email: string; role: string }[]) => {
    const saved = rows
      .map((entry) => ({ email: entry.email.trim(), role: entry.role }))
      .filter((entry) => entry.email);
    return api("/api/my-roster/share-settings", { method: "POST", body: { contacts: saved, gender } })
      .then(() => {
        pending.current = false;
        setSaveState("saved");
        onSavedRef.current?.({ contacts: saved, gender });
      })
      .catch(() => {
        pending.current = false;
        setSaveState("idle");
      });
  };

  useEffect(() => () => {
    window.clearTimeout(revealTimer.current);
    window.clearTimeout(saveTimer.current);
    if (pending.current) persist(contactsRef.current);
  }, []);

  useEffect(() => {
    if (resettingRef.current) {
      resettingRef.current = false;
      return;
    }
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    pending.current = true;
    window.clearTimeout(saveTimer.current);
    setSaveState("saving");
    saveTimer.current = window.setTimeout(() => persist(contactsRef.current), 300);
    return () => window.clearTimeout(saveTimer.current);
  }, [contacts, gender]);

  const focusRow = (id: number) => {
    window.clearTimeout(revealTimer.current);
    setRevealed(null);
    revealTimer.current = window.setTimeout(() => setRevealed(id), 1000);
  };

  const share = async () => {
    setStatus("");
    const normalized = contacts
      .map((contact) => ({ email: contact.email.trim().toLowerCase(), role: contact.role }))
      .filter((contact) => contact.email);
    if (!normalized.length) {
      setStatus("Add at least one email.");
      throw new Error("no_recipients");
    }
    setBusy(true);
    try {
      await api("/api/my-roster/share", { method: "POST", body: { contacts: normalized, gender, sourceId: sourceId ? Number(sourceId) : null } });
      notify("Roster shared by email.");
      onClose();
    } catch (error) {
      const code = (error as Error).message;
      setStatus(code === "membership_required" ? "Sharing is a membership feature." : code === "email_not_configured" ? "Email is not configured yet." : code === "invalid_role" ? "Choose a valid relationship." : code === "invalid_email" ? "Check the email addresses." : "Could not share the roster.");
      throw error;
    } finally {
      setBusy(false);
    }
  };

  return (
    <CenterMorphModal open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <CenterMorphModalContent
        ariaLabel="Share your roster"
        showCloseButton={false}
        className="max-w-xl! border-transparent! bg-transparent! shadow-none! backdrop-blur-none! dark:border-transparent! dark:bg-transparent!"
      >
        <GlassCard solid material="tinted" className="flex w-full flex-col gap-4 overflow-hidden rounded-[30px] bg-white p-6 text-neutral-900 dark:bg-neutral-900 dark:text-white">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.18em] opacity-60">Share</div>
              <div className="text-2xl font-bold tracking-tight">Share your roster</div>
            </div>
            <div className="flex items-center gap-2">
              <SaveStatus state={saveState} />
              <DialogButton onClick={onClose}>Close</DialogButton>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            {contacts.map((contact) => (
              <div key={contact.id} className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="email"
                  name={`share-recipient-${contact.id}`}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className={`${inputClass} h-11 flex-1 rounded-full`}
                  value={contact.email}
                  onChange={(event) => updateContact(contact.id, { email: event.target.value })}
                  onFocus={() => focusRow(contact.id)}
                  placeholder="Add an email address"
                />
                {revealed === contact.id && (
                  <>
                    <div className="reveal-control w-36 shrink-0" style={{ animationDelay: "0ms" }}>
                      <select
                        className="h-11 w-full rounded-full border border-black/10 bg-white/90 px-3 text-sm font-semibold text-neutral-900 shadow-sm outline-none dark:border-white/15 dark:bg-neutral-800 dark:text-white"
                        value={contact.role}
                        onChange={(event) => updateContact(contact.id, { role: event.target.value })}
                      >
                        {SHARE_ROLES.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}
                      </select>
                    </div>
                    <button
                      type="button"
                      aria-label="Remove contact"
                      className="reveal-control grid h-11 w-11 shrink-0 place-items-center rounded-full border border-red-300/50 bg-red-400/15 text-red-600 shadow-sm transition hover:bg-red-400/25 dark:border-red-400/30 dark:bg-red-500/15 dark:text-red-200"
                      style={{ animationDelay: "200ms" }}
                      onClick={() => removeContact(contact.id)}
                    >
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v5M14 11v5" /></svg>
                    </button>
                  </>
                )}
              </div>
            ))}
          </div>
          {contacts.length < 5 && (
            <DialogButton className="mx-auto" onClick={() => setContacts((prev) => [...prev, makeRow(null)])}>
              <span className="text-base leading-none">+</span> Add contact
            </DialogButton>
          )}
          {status && <p className="text-center text-xs font-medium text-red-600 dark:text-red-300">{status}</p>}
          <div className="mx-auto w-full max-w-xs">
            <GlassSlideToConfirm
              size="md"
              pendingLabel="Sharing"
              successLabel="Shared"
              onConfirm={share}
              fillClassName="bg-[#f3d488] text-[#3d2c00]"
            >
              Slide to share roster
            </GlassSlideToConfirm>
          </div>
        </GlassCard>
      </CenterMorphModalContent>
    </CenterMorphModal>
  );
}

function InviteDialog({ open, referralId, demo, onClose, notify, onInvited }: { open: boolean; referralId: string; demo: boolean; onClose: () => void; notify: (message: string) => void; onInvited?: () => void }) {
  const [target, setTarget] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ code: string; emailSent?: boolean; inviteUrl: string; staffNumber?: string | null; delivery?: string } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const openedRef = useRef(false);

  useEffect(() => {
    if (!open) {
      openedRef.current = false;
      return;
    }
    if (openedRef.current) return;
    openedRef.current = true;
    setTarget("");
    setError("");
    setResult(null);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [open]);

  const copy = async (text: string, message: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(message);
    } catch {
      notify("Could not copy. Select it manually.");
    }
  };

  const send = async () => {
    if (demo) {
      notify("Design preview — invitations are disabled.");
      return;
    }
    setError("");
    try {
      const response = await api<{ code: string; emailSent?: boolean; inviteUrl?: string; staffNumber?: string | null; delivery?: string }>("/api/referrals/invite", { method: "POST", body: { target: target.trim() } });
      const inviteUrl = response.inviteUrl || new URL(`/invite/${encodeURIComponent(response.code)}`, location.origin).toString();
      setResult({ ...response, inviteUrl });
      notify(response.emailSent ? "Invitation email sent." : "Invitation created. Share the link privately.");
      onInvited?.();
    } catch (err) {
      setError(authErrorText(err));
      throw err;
    }
  };

  const binding = result?.staffNumber ? ` This invitation is bound to staff number ${result.staffNumber}.` : "";
  const delivery = result
    ? (result.emailSent
      ? "The invitation email was sent. The link and code are also shown once here."
      : result.delivery === "not_configured"
        ? "Email delivery is not configured. Copy the invitation link and share it privately."
        : "Email delivery failed. Copy the invitation link and share it privately.") + binding
    : "";

  return (
    <CenterMorphModal open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <CenterMorphModalContent
        ariaLabel="Invite a friend"
        showCloseButton={false}
        align="top"
        className="max-w-md! border-transparent! bg-transparent! shadow-none! backdrop-blur-none! dark:border-transparent! dark:bg-transparent!"
      >
        <GlassCard solid material="tinted" className="flex w-full flex-col gap-3 overflow-hidden rounded-[30px] bg-white p-6 text-neutral-900 dark:bg-neutral-900 dark:text-white">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-neutral-500 dark:text-neutral-400">Referral invitation</p>
              <h2 className="text-2xl font-bold tracking-tight">Invite a friend</h2>
            </div>
            <DialogButton onClick={onClose}>Close</DialogButton>
          </div>
          <p className="rounded-xl border border-black/10 bg-white/60 px-3 py-2 text-xs font-medium text-neutral-700 dark:border-white/10 dark:bg-white/[0.05] dark:text-neutral-200">
            Your referral ID: <code className="font-bold tracking-wide text-neutral-900 dark:text-white">{referralId || "Not assigned"}</code>
          </p>
          <form className="flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); void send().catch(() => {}); }}>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-neutral-700 dark:text-neutral-200">
              Staff number (6 digits) or email address
              <input ref={inputRef} className={`${inputClass} h-11`} value={target} onChange={(event) => setTarget(event.target.value)} placeholder="123456 or name@example.com" autoComplete="off" />
            </label>
            <GlassSlideToConfirm
              size="md"
              pendingLabel="Sending…"
              successLabel="Sent"
              errorLabel="Try again"
              resetAfter={2500}
              onConfirm={send}
              fillClassName="bg-[#f3d488] text-[#3d2c00]"
              className="w-full"
            >
              Slide to send invitation
            </GlassSlideToConfirm>
            {error && <p className="text-xs font-medium text-red-600 dark:text-red-300" role="alert">{error}</p>}
          </form>
          {result && (
            <div className="flex flex-col gap-2 rounded-2xl border border-amber-400/50 bg-amber-50 p-3 text-amber-950 dark:border-amber-300/25 dark:bg-amber-300/10 dark:text-amber-100">
              <p className="text-sm font-bold">{result.emailSent ? "Invitation sent" : "Invitation created"}</p>
              <a href={result.inviteUrl} target="_blank" rel="noopener" className="truncate text-xs underline underline-offset-2">{result.inviteUrl}</a>
              <code className="rounded-lg bg-white/70 px-2 py-1 text-xs font-bold tracking-wider text-neutral-900 dark:bg-black/20 dark:text-white">{result.code}</code>
              <div className="flex flex-wrap gap-2">
                <DialogButton onClick={() => void copy(result.inviteUrl, "Invitation link copied.")}>Copy invitation link</DialogButton>
                <DialogButton onClick={() => void copy(result.code, "Invite code copied.")}>Copy code</DialogButton>
              </div>
              <p className="text-[11px] leading-relaxed opacity-80">{delivery}</p>
            </div>
          )}
          <p className="text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">The invitation link and code are shown once. If email delivery is not configured or fails, copy the link and share it privately.</p>
        </GlassCard>
      </CenterMorphModalContent>
    </CenterMorphModal>
  );
}

function ZoomableImage({ src }: { src: string }) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [fitWidth, setFitWidth] = useState(false);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ distance: number; scale: number } | null>(null);
  const clamp = (value: number) => Math.min(4, Math.max(1, value));
  const distance = () => {
    const points = [...pointers.current.values()];
    return points.length >= 2 ? Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) : 0;
  };
  return (
    <div
      className="relative overflow-hidden rounded-xl bg-black/5"
      style={{ touchAction: "none" }}
      onWheel={(event) => {
        event.preventDefault();
        setScale((value) => clamp(value + (event.deltaY < 0 ? 0.25 : -0.25)));
      }}
    >
      <div
        className="flex max-h-[70vh] items-center justify-center"
        style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`, transition: dragRef.current || pinchRef.current ? "none" : "transform 160ms ease" }}
      >
        <img
          src={src}
          alt="Uploaded roster"
          draggable={false}
          className={`${fitWidth ? "h-auto w-full" : "max-h-[70vh] w-auto"} select-none rounded-xl`}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
            if (pointers.current.size === 1) {
              dragRef.current = { x: event.clientX - offset.x, y: event.clientY - offset.y };
            } else if (pointers.current.size === 2) {
              pinchRef.current = { distance: distance(), scale };
              dragRef.current = null;
            }
          }}
          onPointerMove={(event) => {
            if (!pointers.current.has(event.pointerId)) return;
            pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
            if (pointers.current.size >= 2 && pinchRef.current) {
              const next = distance();
              if (pinchRef.current.distance > 0) setScale(clamp(pinchRef.current.scale * (next / pinchRef.current.distance)));
            } else if (dragRef.current) {
              setOffset({ x: event.clientX - dragRef.current.x, y: event.clientY - dragRef.current.y });
            }
          }}
          onPointerUp={(event) => {
            pointers.current.delete(event.pointerId);
            if (pointers.current.size < 2) pinchRef.current = null;
            if (pointers.current.size === 0) dragRef.current = null;
            event.currentTarget.releasePointerCapture?.(event.pointerId);
          }}
          onPointerCancel={(event) => {
            pointers.current.delete(event.pointerId);
            pinchRef.current = null;
            dragRef.current = null;
          }}
          onDoubleClick={() => {
            setScale((value) => (value > 1 ? 1 : 2));
            setOffset({ x: 0, y: 0 });
          }}
        />
      </div>
      <div className="absolute bottom-2 right-2 flex items-center gap-1 rounded-full bg-black/60 p-1 text-white backdrop-blur">
        <button type="button" className="grid size-7 place-items-center rounded-full hover:bg-white/15" onClick={() => setScale((value) => clamp(value - 0.3))} aria-label="Zoom out">−</button>
        <button
          type="button"
          className="grid size-7 place-items-center rounded-full hover:bg-white/15"
          aria-label="Toggle full width"
          onClick={() => {
            setFitWidth((value) => !value);
            setScale(1);
            setOffset({ x: 0, y: 0 });
          }}
        >
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 3H3v6M3 3l7 7M15 21h6v-6M21 21l-7-7" /></svg>
        </button>
        <button type="button" className="grid size-7 place-items-center rounded-full hover:bg-white/15" onClick={() => setScale((value) => clamp(value + 0.3))} aria-label="Zoom in">+</button>
      </div>
    </div>
  );
}

function RosterView({ demo }: { demo: boolean }) {
  const notify = useContext(ToastContext);
  const [rosters, setRosters] = useState<Roster[]>(demo ? [DEMO_ROSTER] : []);
  const [shareSettings, setShareSettings] = useState<RosterShareSettings>(null);
  const [loading, setLoading] = useState(!demo);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState("");
  const [calendarMonth, setCalendarMonth] = useState<string | null>(null);
  const [splitMode, setSplitMode] = useState(false);
  const [editing, setEditing] = useState<{ duty: CalendarDuty; roster: Roster | null } | null>(null);
  const [creating, setCreating] = useState<{ sourceId: string; iso: string } | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [imageOpen, setImageOpen] = useState(false);
  const [slideDir, setSlideDir] = useState(0);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const uploadRef = useRef<HTMLDivElement | null>(null);
  const [undoStack, setUndoStack] = useState<{ id: number; label: string; run: () => Promise<void> }[]>([]);

  const refresh = useCallback(async () => {
    if (demo) return;
    try {
      const payload = await api<{ rosters: Roster[]; share?: RosterShareSettings }>("/api/my-roster");
      setRosters(payload.rosters || []);
      setShareSettings(payload.share || null);
    } catch {
      // ignore
    }
  }, [demo]);

  useEffect(() => {
    if (demo) return;
    let alive = true;
    api<{ rosters: Roster[]; share?: RosterShareSettings }>("/api/my-roster")
      .then((payload) => {
        if (!alive) return;
        setRosters(payload.rosters || []);
        setShareSettings(payload.share || null);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [demo]);

  const duties = useMemo(() => aggregateRosterDuties(rosters), [rosters]);
  const months = useMemo(() => {
    const set = new Set<string>();
    for (const duty of duties) {
      if (duty.startDate) set.add(duty.startDate.slice(0, 7));
      if (duty.endDate) set.add(duty.endDate.slice(0, 7));
      if (duty.flightDate) set.add(duty.flightDate.slice(0, 7));
    }
    return [...set].sort();
  }, [duties]);
  const latest = useMemo(() => rosters.filter((roster) => !roster.archived)[0] || rosters[0] || null, [rosters]);
  const partialCount = useMemo(() => rosters.flatMap((roster) => roster.duties || []).filter((duty) => !duty.startDate).length, [rosters]);

  useEffect(() => {
    if (!months.length) {
      setCalendarMonth(null);
      return;
    }
    setCalendarMonth((current) => (current && months.includes(current) ? current : latest?.rosterMonth && months.includes(latest.rosterMonth) ? latest.rosterMonth : months[months.length - 1]));
  }, [months, latest]);

  const pushUndo = (entry: { label: string; run: () => Promise<void> }) => {
    setUndoStack((prev) => [{ ...entry, id: Date.now() + Math.random() }, ...prev].slice(0, 5));
  };
  const undoLast = async () => {
    const entry = undoStack[0];
    if (!entry) return;
    try {
      await entry.run();
      setUndoStack((prev) => prev.slice(1));
      notify(`Reverted: ${entry.label}.`);
    } catch {
      notify("Could not revert the last action.");
    }
  };

  const chooseFile = (nextFile: File) => {
    const accepted = /^image\/(jpeg|png|webp)$/.test(nextFile.type) || /\.(jpe?g|png|webp)$/i.test(nextFile.name);
    if (!accepted) { notify("Choose a PNG, JPG or WEBP image."); return; }
    if (nextFile.size > 15 * 1024 * 1024) { notify("Roster images must be up to 15 MB."); return; }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(nextFile);
    setPreviewUrl(URL.createObjectURL(nextFile));
  };

  const clearFile = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(null);
    setPreviewUrl(null);
    if (fileInput.current) fileInput.current.value = "";
  };

  const upload = () => {
    if (!file) {
      notify("Choose a roster image first.");
      return Promise.reject(new Error("image_required"));
    }
    if (demo) {
      notify("Upload is disabled in the design preview.");
      return Promise.resolve();
    }
    setUploading(true);
    setUploadStatus("Uploading…");
    let outcome: Roster | null = null;
    const work = (async () => {
      try {
        const data = await uploadRosterImage(file, "auto", () => {});
        setUploadStatus("Reading your roster — finding flights, rest days and SIM sessions…");
        const startedAt = Date.now();
        while (Date.now() - startedAt < 180000) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          const payload = await api<{ rosters: Roster[]; share?: RosterShareSettings }>("/api/my-roster");
          setRosters(payload.rosters || []);
          setShareSettings(payload.share || null);
          const match = (payload.rosters || []).find((roster) => roster.sourceId === data.sourceId);
          if (match && !["queued", "processing"].includes(match.status)) {
            outcome = match;
            break;
          }
        }
        clearFile();
        return outcome;
      } catch (error) {
        setUploadStatus("Upload failed.");
        notify("Could not upload the roster.");
        throw error;
      } finally {
        setUploading(false);
      }
    })();
    work.then(
      (finalRoster) => {
        if (!finalRoster) {
          setUploadStatus("Still processing — check back soon.");
          return;
        }
        if (finalRoster.status === "parsed") {
          playSuccessSweep(
            uploadRef.current,
            () => {
              setUploadStatus("Roster ready.");
              notify("Roster processed successfully.");
            },
            () => {
              document
                .getElementById("rosterCalendarCard")
                ?.scrollIntoView({ behavior: "smooth", block: "start" });
            }
          );
        } else {
          setUploadStatus(
            finalRoster.status === "error"
              ? "Roster could not be read."
              : "Roster needs a quick review."
          );
          if (finalRoster.status === "error") notify("Roster failed — try a clearer image.");
          else notify("Roster processed — check the calendar.");
        }
      },
      () => {}
    );
    return work;
  };

  const splitDate = (duty: CalendarDuty, nextIso: string) => {
    void (async () => {
      try {
        await api(`/api/my-roster/duties/${duty.id}/split`, { method: "POST", body: { splitDate: nextIso } });
        notify("Trip split.");
        await refresh();
      } catch {
        notify("Could not split the trip.");
      }
    })();
  };

  const nextDutyFor = (duty: CalendarDuty) => {
    if (!duty.sourceId || !duty.startDate) return null;
    const roster = rosters.find((entry) => entry.sourceId === duty.sourceId);
    const next = (roster?.duties || [])
      .filter((entry) => entry.category === "flight" && entry.id !== duty.id && entry.startDate && entry.startDate > (duty.startDate as string))
      .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)))[0];
    return next && roster ? ({ ...next, sourceId: roster.sourceId } as CalendarDuty) : null;
  };

  const shiftMonth = (amount: number) => {
    if (!calendarMonth || !months.length) return;
    const index = months.indexOf(calendarMonth);
    const next = months[Math.max(0, Math.min(months.length - 1, index + amount))];
    setSlideDir(amount > 0 ? 1 : -1);
    setCalendarMonth(next);
  };

  const shareSourceId = latest?.sourceId || null;
  const rosterImage = latest?.imageUrl || null;
  const rosterWarnings = latest?.warnings || [];
  const needsReview = Boolean(latest && (latest.status === "needs_review" || latest.calendarRejected || rosterWarnings.length));

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-neutral-500 dark:text-neutral-400">Your schedule</p>
          <h2 className="text-3xl font-bold tracking-tight text-neutral-900 dark:text-white">My roster</h2>
        </div>
        <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400">Private · stored for your account</span>
      </div>

      <GlassCard className="flex flex-col gap-4 p-5">
        <div className="flex items-start gap-3 rounded-2xl border border-amber-300/50 bg-amber-400/10 p-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-amber-400/25 text-[#8a6900] dark:text-amber-200">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
          </span>
          <div>
            <div className="text-sm font-bold text-neutral-900 dark:text-white">Use the calendar view, not the list</div>
            <div className="text-xs text-neutral-700 dark:text-neutral-300">Switch your roster app to its monthly calendar, then screenshot that. List view can't be read reliably.</div>
          </div>
        </div>

        <div
          ref={uploadRef}
          className={`relative flex min-h-40 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-6 text-center transition ${dragOver ? "border-[#b8960c] bg-amber-400/10" : "border-black/15 bg-white/40 dark:border-white/15 dark:bg-white/[0.04]"}`}
          onDragEnter={(event) => { event.preventDefault(); setDragOver(true); }}
          onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(event) => { event.preventDefault(); setDragOver(false); const dropped = event.dataTransfer.files?.[0]; if (dropped) chooseFile(dropped); }}
          onClick={() => fileInput.current?.click()}
        >
          <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(event) => { const selected = event.target.files?.[0]; if (selected) chooseFile(selected); }} />
          {file ? (
            <div className="flex w-full items-center gap-3 text-left">
              {previewUrl && <img src={previewUrl} alt="" className="h-20 w-16 rounded-lg object-cover ring-1 ring-black/10 dark:ring-white/10" />}
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-neutral-900 dark:text-white">{file.name}</div>
                <div className="text-xs text-neutral-500 dark:text-neutral-400">{formatBytes(file.size)} · ready</div>
              </div>
              <button type="button" className="text-sm font-bold text-neutral-500 hover:text-red-600" onClick={(event) => { event.stopPropagation(); clearFile(); }}>Remove</button>
            </div>
          ) : (
            <>
              <span className="grid size-12 place-items-center rounded-2xl bg-white/70 text-neutral-600 shadow-sm dark:bg-white/10 dark:text-neutral-200">
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 16V4M8 8l4-4 4 4" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></svg>
              </span>
              <div className="text-sm font-bold text-neutral-900 dark:text-white">Drop your roster here</div>
              <div className="text-xs text-neutral-500 dark:text-neutral-400">or click to choose a screenshot · PNG, JPG or WEBP · up to 15 MB</div>
            </>
          )}
        </div>

        {file && (
          <div className="flex flex-col items-center gap-2">
            <div className="w-full max-w-xs">
              <GlassSlideToConfirm
                size="md"
                pendingLabel="Uploading"
                successLabel="Uploaded"
                onConfirm={upload}
                fillClassName="bg-[#f3d488] text-[#3d2c00]"
              >
                Slide to upload roster
              </GlassSlideToConfirm>
            </div>
          </div>
        )}

        {(uploading || uploadStatus) && (
          <div className="flex flex-col items-center gap-2">
            <div className="progress-track relative h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
              {uploading && <span className="progress-indeterminate" />}
            </div>
            <span className="text-center text-xs text-neutral-500 dark:text-neutral-400">{uploadStatus}</span>
          </div>
        )}
      </GlassCard>

      {needsReview && (
        <GlassCard className="flex flex-wrap items-center justify-between gap-3 border-amber-300/50 p-4">
          <div>
            <div className="text-sm font-bold text-neutral-900 dark:text-white">Review this roster</div>
            <div className="text-xs text-neutral-600 dark:text-neutral-300">Some duties need a quick check. Tap a trip in the calendar to fix it, or view the screenshot.</div>
            {rosterWarnings.length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-4 text-xs font-medium text-amber-900 dark:text-amber-100">
                {rosterWarnings.map((warning, index) => <li key={index}>{warning}</li>)}
              </ul>
            )}
          </div>
          {rosterImage && <GlassButton size="sm" onClick={() => setImageOpen(true)}>View image</GlassButton>}
        </GlassCard>
      )}

      <GlassCard id="rosterCalendarCard" className="relative flex flex-col gap-2 p-5 shadow-[0_22px_44px_-34px_rgba(10,40,54,0.6)]">
        {rosterImage && (
          <button type="button" onClick={() => setImageOpen(true)} aria-label="Expand roster image" className="absolute right-4 top-4 z-10 overflow-hidden rounded-xl ring-1 ring-black/10 dark:ring-white/10">
            <img src={rosterImage} alt="" className="h-12 w-9 object-cover" />
            <span className="absolute inset-0 grid place-items-center bg-black/25 text-white">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 3H3v6M3 3l7 7M15 21h6v-6M21 21l-7-7" /></svg>
            </span>
          </button>
        )}
        <div className="pr-16">
          <div className="text-lg font-bold tracking-tight text-neutral-900 dark:text-white">Monthly calendar</div>
          <div className="text-xs text-neutral-500 dark:text-neutral-400">Tap a trip to edit; changes save instantly.</div>
          <div className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">Trips with a thin outline are on the Market; the others are not.</div>
        </div>
        <div className="mt-1 flex flex-col items-center gap-4">
          <div className="flex items-center gap-2">
            <GlassButton size="sm" onClick={() => setShareOpen(true)} disabled={!shareSourceId}>Share roster</GlassButton>
            <GlassButton size="sm" onClick={() => setSplitMode((value) => !value)}>{splitMode ? "Done splitting" : "Split trips"}</GlassButton>
            <GlassButton size="sm" onClick={undoLast} disabled={!undoStack.length}>Undo{undoStack.length ? ` (${undoStack.length})` : ""}</GlassButton>
          </div>
          <div className="flex items-center gap-2">
            <GlassButton size="sm" onClick={() => shiftMonth(-1)} disabled={!calendarMonth || months.indexOf(calendarMonth) <= 0} aria-label="Previous month">←</GlassButton>
            <span className="min-w-32 text-center text-sm font-semibold tabular-nums text-neutral-800 dark:text-neutral-100">{calendarMonth ? rosterMonthLabel(calendarMonth) : "No dated duties"}</span>
            <GlassButton size="sm" onClick={() => shiftMonth(1)} disabled={!calendarMonth || months.indexOf(calendarMonth) >= months.length - 1} aria-label="Next month">→</GlassButton>
          </div>
        </div>
        {splitMode && <p className="rounded-xl bg-amber-400/10 px-3 py-2 text-center text-xs text-amber-900 dark:text-amber-100">Tap the scissors between two days to split a merged trip there.</p>}
        {calendarMonth ? (
          <div
            className="cal-swipe -mx-1 mt-1"
            onTouchStart={(event) => {
              const touch = event.touches[0];
              touchStart.current = { x: touch.clientX, y: touch.clientY };
            }}
            onTouchEnd={(event) => {
              const startPoint = touchStart.current;
              touchStart.current = null;
              if (!startPoint) return;
              const touch = event.changedTouches[0];
              const dx = touch.clientX - startPoint.x;
              const dy = touch.clientY - startPoint.y;
              if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) shiftMonth(dx < 0 ? 1 : -1);
            }}
          >
            <div key={`${calendarMonth}-${slideDir}`} className={slideDir > 0 ? "cal-slide-left" : slideDir < 0 ? "cal-slide-right" : ""}>
              <RosterCalendar
                monthKey={calendarMonth}
                duties={duties}
                splitMode={splitMode}
                onEdit={(duty) => setEditing({ duty, roster: rosters.find((entry) => entry.sourceId === duty.sourceId) || null })}
                onCreate={(iso) => {
                  const sourceId = sourceForDate(rosters, iso);
                  if (!sourceId) { notify("Upload a roster first."); return; }
                  setCreating({ sourceId, iso });
                }}
                onSplit={splitDate}
              />
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-black/10 p-6 text-center text-xs text-neutral-500 dark:border-white/10 dark:text-neutral-400">
            {loading ? "Loading your roster…" : "Upload a roster with visible dates to build the monthly calendar."}
          </div>
        )}
        {partialCount > 0 && (
          <p className="text-center text-xs text-amber-700 dark:text-amber-200">
            {partialCount} dut{partialCount === 1 ? "y" : "ies"} still need a date — open the editor to fix {partialCount === 1 ? "it" : "them"}.
          </p>
        )}
      </GlassCard>

      {editing && (
        <DutyDialog
          initial={editing.duty}
          create={null}
          roster={editing.roster}
          nextDuty={editing.duty.category === "flight" ? nextDutyFor(editing.duty) : null}
          onClose={() => setEditing(null)}
          onSaved={refresh}
          notify={notify}
          onUndoable={pushUndo}
        />
      )}
      {creating && (
        <DutyDialog
          initial={null}
          create={creating}
          roster={rosters.find((entry) => entry.sourceId === creating.sourceId) || null}
          nextDuty={null}
          onClose={() => setCreating(null)}
          onSaved={refresh}
          notify={notify}
          onUndoable={pushUndo}
        />
      )}
      <ShareDialog open={shareOpen} sourceId={shareSourceId} initial={shareSettings} onClose={() => setShareOpen(false)} notify={notify} onSaved={(next) => setShareSettings(next)} />
      {rosterImage && (
        <CenterMorphModal open={imageOpen} onOpenChange={(next) => { if (!next) setImageOpen(false); }}>
          <CenterMorphModalContent
            ariaLabel="Roster image"
            showCloseButton={false}
            className="max-w-3xl! border-transparent! bg-transparent! shadow-none! backdrop-blur-none! dark:border-transparent! dark:bg-transparent!"
          >
            <GlassCard solid material="tinted" className="flex w-full flex-col gap-3 overflow-hidden rounded-[30px] bg-white p-6 text-neutral-900 dark:bg-neutral-900 dark:text-white">
              <div className="flex items-center justify-between gap-3">
                <div className="text-lg font-bold tracking-tight">Roster image</div>
                <DialogButton onClick={() => setImageOpen(false)}>Close</DialogButton>
              </div>
              <ZoomableImage src={rosterImage} />
            </GlassCard>
          </CenterMorphModalContent>
        </CenterMorphModal>
      )}
    </section>
  );
}

const ADMIN_TABS: GlassTabOption<string>[] = [
  {
    value: "review",
    label: "Review",
    icon: (
      <svg {...TAB_SVG_PROPS}>
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" /><path d="m9 12 2 2 4-4" />
      </svg>
    )
  },
  {
    value: "airlabs",
    label: "Airlabs",
    icon: (
      <svg {...TAB_SVG_PROPS}>
        <path d="M2 12h20" /><path d="M12 2a15 15 0 0 1 0 20a15 15 0 0 1 0-20Z" /><path d="M2 12a10 10 0 0 0 20 0a10 10 0 0 0-20 0Z" />
      </svg>
    )
  }
];

function AdminEmbed({ view }: { view: "review" | "airlabs" }) {
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== location.origin) return;
      if (event.data?.type === "cs-admin-session-expired") {
        window.dispatchEvent(new Event("session-expired"));
      }
      if (event.data?.type === "cs-open-offer") {
        window.dispatchEvent(
          new CustomEvent("crewsouk-admin-open-offer", {
            detail: { offerId: Number(event.data.offerId) }
          })
        );
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  return (
    <div className="overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm dark:border-white/10 dark:bg-neutral-900">
      <iframe
        src={`/admin-embed?view=${view}`}
        title={view === "review" ? "Admin review and connection" : "Airlabs"}
        className="h-[78vh] min-h-[560px] w-full border-0"
      />
    </div>
  );
}

function HeaderControls({ user, account, demo, onOpenMembership, onOpenMatchOffer }: { user: User; account: SettingsAccount | null; demo: boolean; onOpenMembership?: () => void; onOpenMatchOffer?: (offerId: number) => void }) {
  const notify = useContext(ToastContext);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [theme, setTheme] = useState<string>(() => (document.documentElement.dataset.theme === "dark" ? "dark" : "light"));
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [autoUnchecked, setAutoUnchecked] = useState(false);
  const [exiting, setExiting] = useState<Set<number>>(new Set());
  const [dismissedNotifications, setDismissedNotifications] = useState<Set<number>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem("crewsouk_notif_dismissed") || "[]"));
    } catch {
      return new Set();
    }
  });
  const visibleNotifications = notifications.filter((item) => !dismissedNotifications.has(item.id));

  const loadNotifications = useCallback(() => {
    if (demo || !user) return;
    api<{ notifications: NotificationItem[]; unread: number }>("/api/notifications")
      .then((data) => {
        setNotifications(data.notifications || []);
        setUnread(data.unread || 0);
      })
      .catch(() => {});
  }, [demo, user]);

  useEffect(() => {
    loadNotifications();
    const timer = window.setInterval(loadNotifications, 60000);
    return () => window.clearInterval(timer);
  }, [loadNotifications]);

  const toggleTheme = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const current = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    const next = current === "dark" ? "light" : "dark";
    const apply = () => {
      document.documentElement.dataset.theme = next;
      document.documentElement.style.colorScheme = next;
      try {
        localStorage.setItem("swap_theme", next);
      } catch {
        // ignore
      }
    };
    setTheme(next);
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const doc = document as Document & { startViewTransition?: (callback: () => void) => { ready: Promise<void>; finished: Promise<void> } };
    if (!doc.startViewTransition || reduced) {
      apply();
      return;
    }
    const x = event.clientX || window.innerWidth / 2;
    const y = event.clientY || 40;
    document.documentElement.setAttribute("data-theme-reveal", "");
    const transition = doc.startViewTransition(apply);
    transition.ready
      .then(() => {
        const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
        document.documentElement.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
          { duration: 520, easing: "cubic-bezier(0.65,0,0.2,1)", pseudoElement: "::view-transition-new(root)" }
        );
      })
      .catch(() => {});
    transition.finished.finally(() => document.documentElement.removeAttribute("data-theme-reveal"));
  };

  const markAll = async () => {
    if (demo) return;
    try {
      await api("/api/notifications/read-all", { method: "POST" });
    } catch {
      // ignore
    }
    const visible = visibleNotifications;
    if (!visible.length) {
      setUnread(0);
      return;
    }
    const step = Math.max(20, Math.min(140, 420 / visible.length));
    visible.forEach((item, index) => {
      window.setTimeout(() => beginExit(item.id), index * step);
    });
    const total = Math.max(0, (visible.length - 1) * step) + 280;
    window.setTimeout(() => {
      setNotifications((prev) => prev.filter((item) => !visible.some((entry) => entry.id === item.id)));
      persistDismissed(visible.map((item) => item.id));
      setExiting(new Set());
      setUnread(0);
      setOpen(false);
    }, total);
  };

  const beginExit = (id: number) => {
    setExiting((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  };

  const persistDismissed = (ids: number[]) => {
    setDismissedNotifications((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => next.add(id));
      try {
        localStorage.setItem("crewsouk_notif_dismissed", JSON.stringify([...next]));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const dismissNotification = async (item: NotificationItem) => {
    if (!demo) {
      try {
        await api(`/api/notifications/${item.id}/read`, { method: "POST" });
      } catch {
        // ignore
      }
    }
    const remaining = visibleNotifications.filter((entry) => entry.id !== item.id).length;
    beginExit(item.id);
    if (!item.read_at) setUnread((value) => Math.max(0, value - 1));
    window.setTimeout(() => {
      setNotifications((prev) => prev.filter((entry) => entry.id !== item.id));
      setExiting((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      persistDismissed([item.id]);
      if (remaining === 0) setOpen(false);
    }, 260);
  };

  const respondConfirmation = async (item: NotificationItem, decision: "confirm" | "decline") => {
    const confirmationId = item.action?.confirmationId;
    if (!confirmationId) return;
    try {
      await api(`/api/chains/confirmations/${confirmationId}/${decision}`, { method: "POST" });
      notify(decision === "confirm" ? "Answer recorded for this swap." : "Decline recorded.");
      loadNotifications();
    } catch {
      notify("Could not record your answer.");
    }
  };

  const openItem = async (item: NotificationItem) => {
    if (!demo) {
      try {
        await api(`/api/notifications/${item.id}/read`, { method: "POST" });
      } catch {
        // ignore
      }
    }
    setNotifications((prev) => prev.map((entry) => (entry.id === item.id ? { ...entry, read_at: new Date().toISOString() } : entry)));
    setUnread((value) => Math.max(0, value - 1));
    const link = String(item.link || "");
    const matchOffer = link.match(/[?&]notifOffer=(\d+)/);
    if (matchOffer) {
      setOpen(false);
      onOpenMatchOffer?.(Number(matchOffer[1]));
      return;
    }
    if (link === "#membership" || link === "/#membership" || /#membership$/.test(link)) {
      setOpen(false);
      onOpenMembership?.();
      return;
    }
    if (link) window.location.href = link;
  };

  return (
    <div className="ml-auto flex items-center gap-2">
      <button type="button" onClick={toggleTheme} aria-label="Toggle day or night" className={TOP_ICON_BUTTON}>
        {theme === "dark" ? SUN_ICON : MOON_ICON}
      </button>
      <div className="relative">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-label="Notifications"
          className={TOP_ICON_BUTTON}
        >
          {BELL_ICON}
          {unread > 0 && (
            <span className="absolute -right-1 -top-1 grid size-4 place-items-center rounded-full bg-red-500 text-[9px] font-bold text-white">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </button>
        <CenterMorphModal open={open} onOpenChange={setOpen}>
          <CenterMorphModalContent
            ariaLabel="Notifications"
            showCloseButton={false}
            align="top"
            topOffsetClassName="pb-4 pt-16 sm:pb-6 sm:pt-20"
            backdropClassName="bg-black/15!"
            className="max-w-3xl! border-transparent! bg-transparent! shadow-none! backdrop-blur-none! dark:border-transparent! dark:bg-transparent!"
          >
            <GlassCard solid tint={0.32} className="flex w-full max-w-3xl flex-col gap-2 rounded-[30px] bg-white/95 p-3 dark:bg-neutral-900/95">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-600 dark:text-neutral-300">Notifications</span>
                {visibleNotifications.length > 0 && (
                  <button type="button" onClick={markAll} className="text-[11px] font-semibold underline underline-offset-2">Mark all read</button>
                )}
              </div>
              {visibleNotifications.length === 0 && (
                <div className="flex flex-col items-center gap-1.5 rounded-xl border border-white/60 bg-white/70 px-4 py-6 text-center shadow-sm dark:border-white/10 dark:bg-white/[0.04]">
                  <span className="grid size-9 place-items-center rounded-full bg-black/[0.04] text-neutral-400 dark:bg-white/10 dark:text-neutral-300">
                    {BELL_ICON}
                  </span>
                  <span className="text-sm font-semibold text-neutral-800 dark:text-white">No new notifications</span>
                  <span className="text-[11px] text-neutral-500 dark:text-neutral-400">New swap matches and membership updates will appear here.</span>
                </div>
              )}
              <div className="no-scrollbar flex max-h-80 flex-col gap-1 overflow-y-auto">
                {visibleNotifications.map((item) => (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => openItem(item)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          openItem(item);
                        }
                      }}
                      className={`notif-item relative flex cursor-pointer flex-col items-start gap-0.5 rounded-xl border border-white/60 bg-white/90 px-3 py-2 pr-9 text-left shadow-sm dark:border-white/10 dark:bg-neutral-900/90 ${item.read_at ? "opacity-70" : ""} ${exiting.has(item.id) ? "notif-exit" : ""}`}
                    >
                      <span className="text-xs font-semibold text-neutral-900 dark:text-white">{item.title}</span>
                      {item.body && <span className="line-clamp-2 text-[11px] text-neutral-600 dark:text-neutral-300">{item.body}</span>}
                      {item.action?.type === "chain_confirmation" && (
                        <span className="mt-1 flex gap-1.5">
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              void respondConfirmation(item, "confirm");
                            }}
                            className="rounded-full bg-[#c8a45c] px-3 py-1 text-[11px] font-bold text-white hover:bg-[#a9883f]"
                          >
                            Yes
                          </button>
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              void respondConfirmation(item, "decline");
                            }}
                            className="rounded-full border border-neutral-300 px-3 py-1 text-[11px] font-semibold text-neutral-600 hover:bg-neutral-100 dark:border-white/15 dark:text-neutral-300 dark:hover:bg-white/10"
                          >
                            No
                          </button>
                        </span>
                      )}
                      <span className="text-[10px] text-neutral-500 dark:text-neutral-400">{relativeTime(item.created_at)}</span>
                      <button
                        type="button"
                        aria-label="Close notification"
                        onClick={(event) => {
                          event.stopPropagation();
                          dismissNotification(item);
                        }}
                        className="absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-full bg-black/5 text-sm text-neutral-500 hover:bg-red-500/10 hover:text-red-600 dark:bg-white/10 dark:text-neutral-300"
                      >
                        ×
                      </button>
                    </div>
                  ))}
              </div>
            </GlassCard>
          </CenterMorphModalContent>
        </CenterMorphModal>
      </div>
      {account?.referralId && (
        <button type="button" onClick={() => setInviteOpen(true)} className={INVITE_BUTTON} aria-label="Invite friends">
          <svg className="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M19 8v6M22 11h-6" /></svg>
          <span className="text-xs font-bold">Invite friends</span>
        </button>
      )}
      {user && (
        <div className="hidden items-center rounded-full bg-white/60 px-3.5 py-1.5 text-sm font-semibold text-neutral-800 shadow-sm ring-1 ring-white/60 backdrop-blur dark:bg-white/10 dark:text-white dark:ring-white/10 sm:inline-flex">
          {user.displayName || user.username || "Crew"}
        </div>
      )}
      {user && !demo && (
        <button
          type="button"
          onClick={async () => {
            try {
              await api("/api/auth/logout", { method: "POST" });
            } catch {
              // ignore
            }
            window.location.reload();
          }}
          aria-label="Sign out"
          className={`${TOP_ICON_BUTTON} hover:text-red-600`}
        >
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M10 17l5-5-5-5M15 12H3M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" /></svg>
        </button>
      )}
      <InviteDialog open={inviteOpen} referralId={account?.referralId || ""} demo={demo} onClose={() => setInviteOpen(false)} notify={notify} onInvited={loadNotifications} />
    </div>
  );
}


type SettingsAccount = {
  username?: string;
  displayName?: string;
  role?: string;
  staffNumber?: string | null;
  staffNumberRequired?: boolean;
  referralId?: string | null;
  referrerStaffNumber?: string | null;
  referrerName?: string | null;
  verified?: boolean;
};
type LocalPrice = { currency: string; amount: number; country?: string | null; baseCurrency?: string; baseAmount?: number; interval?: string };
type BillingInfo = {
  state?: string;
  marketLocked?: boolean;
  prices?: { eur?: number; aed?: number; monthlyAed?: number; yearlyAed?: number };
  pricing?: LocalPrice;
  pricingByInterval?: { month?: LocalPrice; year?: LocalPrice };
  intervals?: { month?: { configured?: boolean }; year?: { configured?: boolean } };
  trialDaysLeft?: number;
  trialHoursLeft?: number;
  trialEndsAt?: string | null;
  memberSince?: string | null;
  activeUntil?: string | null;
  graceUntil?: string | null;
  trialDays?: number;
  subscription?: { status?: string; currentPeriodEnd?: string; cancelAtPeriodEnd?: boolean } | null;
  [key: string]: unknown;
};
type DeviceInfo = { deviceType?: string; deviceName?: string; browser?: string; os?: string; screen?: string; timezone?: string; createdAt?: string; lastSeenAt?: string; current?: boolean };
type TelegramInfo = { configured?: boolean; botUsername?: string; linked?: boolean; username?: string; linkedAt?: string; alertsMode?: string };
type PushInfo = { enabled?: boolean; publicKey?: string; subscriptions?: number };
type WebauthnCred = { id: string; deviceType?: string; backedUp?: boolean; discoverable?: boolean; rpId?: string; createdAt?: string; lastUsedAt?: string };

const GENDER_OPTIONS = [
  { value: "", label: "Prefer not to say" },
  { value: "male", label: "Dad / he" },
  { value: "female", label: "Mom / she" }
];

const DEMO_SETTINGS_ACCOUNT: SettingsAccount = {
  username: "435309",
  displayName: "Demo crew",
  staffNumber: "435309",
  referralId: "ABCD2345",
  referrerStaffNumber: "654321",
  referrerName: "Jane Doe",
  verified: true,
  role: "crew"
};
const DEMO_BILLING: BillingInfo = { state: "trialing", trialDaysLeft: 5, prices: { eur: 2.49, aed: 9.99, monthlyAed: 9.99, yearlyAed: 79.99 }, pricing: { currency: "AED", amount: 9.99, country: "AE", interval: "month" }, pricingByInterval: { month: { currency: "AED", amount: 9.99, country: "AE", interval: "month" }, year: { currency: "AED", amount: 79.99, country: "AE", interval: "year" } }, intervals: { month: { configured: true }, year: { configured: true } }, trialDays: 7, trialEndsAt: new Date(Date.now() + 5 * 86_400_000).toISOString(), memberSince: new Date(Date.now() - 2 * 86_400_000).toISOString(), activeUntil: new Date(Date.now() + 5 * 86_400_000).toISOString() };
const DEMO_DEVICES: DeviceInfo[] = [{ deviceName: "Mac", deviceType: "Computer", browser: "Chrome 124", os: "macOS", createdAt: new Date().toISOString(), lastSeenAt: new Date().toISOString(), current: true }];

function urlBase64ToUint8Array(base64: string) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const normalized = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(normalized);
  const output = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) output[index] = raw.charCodeAt(index);
  return output;
}

function SaveStatus({ state }: { state: "idle" | "saving" | "saved" }) {
  if (state === "saving") return <span className="save-dots" aria-label="Saving"><i /><i /><i /></span>;
  if (state === "saved") {
    return (
      <svg className="size-4 text-emerald-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Saved">
        <path d="M20 6 9 17l-5-5" />
      </svg>
    );
  }
  return null;
}

function SettingsSection({ eyebrow, title, subtitle, children, defaultOpen = true, actions }: { eyebrow?: string; title: string; subtitle?: string; children: ReactNode; defaultOpen?: boolean; actions?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <GlassCard className="flex flex-col gap-2 p-5">
      <div className="flex items-start justify-between gap-3">
        <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="flex flex-1 items-start justify-between gap-3 text-left">
          <div>
            {eyebrow && <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-neutral-500 dark:text-neutral-400">{eyebrow}</p>}
            <div className="text-lg font-bold tracking-tight text-neutral-900 dark:text-white">{title}</div>
            {subtitle && <p className="text-xs text-neutral-500 dark:text-neutral-400">{subtitle}</p>}
          </div>
          <svg className={`mt-1 size-4 shrink-0 transition-transform duration-300 ${open ? "rotate-180" : ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
        </button>
        {actions}
      </div>
      <div className={`grid transition-[grid-template-rows] duration-300 ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
        <div className="overflow-hidden">
          <div className="flex flex-col gap-3 pt-2 pb-3">{children}</div>
        </div>
      </div>
    </GlassCard>
  );
}

function BillingBadge({ state }: { state?: string }) {
  const label = state === "trialing" ? "Trial active" : state === "active" || state === "trialing_subscription" ? "Active" : state === "comped" ? "Complimentary" : state === "admin" ? "Admin" : state === "past_due" ? "Payment due" : state === "disabled" ? "Membership off" : state === "expired" ? "Trial ended" : "…";
  const tone = state === "active" || state === "trialing_subscription" || state === "trialing" || state === "comped" || state === "admin" ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-200" : state === "past_due" ? "bg-amber-400/20 text-amber-900 dark:text-amber-100" : "bg-black/[0.05] text-neutral-600 dark:bg-white/10 dark:text-neutral-300";
  return <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${tone}`}>{label}</span>;
}

function formatLocalPrice(billing: BillingInfo | null, interval: "month" | "year" = "month") {
  const pricing = billing?.pricingByInterval?.[interval] || billing?.pricing;
  const currency = pricing?.currency || "AED";
  const amount =
    typeof pricing?.amount === "number"
      ? pricing.amount
      : interval === "year"
        ? 79.99
        : 9.99;
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
  } catch {
    return `${currency} ${Number(amount).toFixed(2)}`;
  }
}

function monthlyEquivalent(billing: BillingInfo | null) {
  const yearly = billing?.pricingByInterval?.year;
  if (!yearly || typeof yearly.amount !== "number") return null;
  const currency = yearly.currency || "AED";
  const value = yearly.amount / 12;
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}

function membershipDate(value?: string | null) {
  if (!value) return "Ongoing";
  const iso = String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || iso.startsWith("9999")) return "Ongoing";
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

function MembershipHero({ variant, badge, status, title, dateA, dateB, price, action }: { variant: string; badge: string; status: string; title: string; dateA: { label: string; value: string }; dateB: { label: string; value: string }; price?: string; action?: ReactNode }) {
  return (
    <div className={`membership-hero${variant === "trial" ? " membership-hero--trial" : ""}`}>
      <div className="membership-hero-inner">
        <div className="membership-hero-kicker">
          <span className="membership-hero-badge">{badge}</span>
          <span className="membership-hero-status">{status}</span>
        </div>
        <h4 className="membership-hero-title">{title}</h4>
        <div className="membership-hero-dates">
          <div className="membership-hero-date"><span>{dateA.label}</span><strong>{dateA.value}</strong></div>
          <div className="membership-hero-date"><span>{dateB.label}</span><strong>{dateB.value}</strong></div>
        </div>
        {price && <p className="membership-hero-price">{price}</p>}
        {action && <div className="membership-hero-actions">{action}</div>}
      </div>
    </div>
  );
}

function MembershipCard({ billing, onActivate, onManage, onCancel, onRefresh }: { billing: BillingInfo | null; onActivate: () => void; onManage: () => void; onCancel: () => void; onRefresh: () => void }) {
  const state = billing?.state;
  const localPrice = formatLocalPrice(billing, "month");
  const yearlyPrice = formatLocalPrice(billing, "year");

  if (state === "trialing") {
    const days = Number(billing?.trialDaysLeft || 0);
    const hours = Number(billing?.trialHoursLeft || 0);
    const status = days > 0 ? `${days} day${days === 1 ? "" : "s"} left` : hours > 0 ? `${hours} hour${hours === 1 ? "" : "s"} left` : "Active";
    return (
      <MembershipHero
        variant="trial"
        badge="Trial"
        status={status}
        title="Your trial is active"
        dateA={{ label: "Trial ends", value: membershipDate(billing?.trialEndsAt) }}
        dateB={{ label: "Then", value: `${localPrice} / month` }}
        price={`${localPrice} / month · ${yearlyPrice} / year`}
        action={<DialogButton tone="gold" onClick={onActivate}>Activate membership</DialogButton>}
      />
    );
  }

  if (state === "active" || state === "trialing_subscription") {
    return (
      <MembershipHero
        variant="active"
        badge="Member"
        status="Active"
        title="You’re a member"
        dateA={{ label: "Member since", value: membershipDate(billing?.memberSince) }}
        dateB={{ label: "Active until", value: membershipDate(billing?.activeUntil) }}
        action={
          <div className="flex flex-wrap gap-2">
            <DialogButton onClick={onManage}>Manage billing</DialogButton>
            <DialogButton onClick={onCancel}>Cancel membership</DialogButton>
          </div>
        }
      />
    );
  }

  if (state === "admin" || state === "comped") {
    return (
      <MembershipHero
        variant={state}
        badge={state === "admin" ? "Admin" : "Complimentary"}
        status="Active"
        title={state === "admin" ? "Admin access" : "Complimentary membership"}
        dateA={{ label: "Member since", value: membershipDate(billing?.memberSince) }}
        dateB={{ label: "Active until", value: state === "admin" ? "No expiry" : membershipDate(billing?.activeUntil) }}
      />
    );
  }

  const disabled = state === "disabled";
  const pastDue = state === "past_due";
  const status = !billing
    ? "Checking your access…"
    : disabled
      ? "Membership billing is not enabled on this build."
      : pastDue
        ? billing?.graceUntil
          ? `Payment failed. Access is open until ${membershipDate(billing.graceUntil)}.`
          : "Payment failed. Update your card to keep access."
        : "Your trial ended. Activate to reopen the Market.";
  const foot = !billing
    ? "Private membership. Cancel anytime."
    : disabled
      ? "The Market stays open for everyone."
      : pastDue
        ? "Polar retries failed payments automatically."
        : "Cancel anytime. Secure checkout by Polar.";

  return (
    <GlassCard className="membership-card flex flex-col gap-3 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-neutral-500 dark:text-neutral-400">Membership</p>
          <div className="text-lg font-bold tracking-tight text-neutral-900 dark:text-white">CrewSouk membership</div>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">{status}</p>
        </div>
        <BillingBadge state={state || "…"} />
      </div>
      {!disabled && !pastDue && billing && (
        <div className="membership-price-row">
          <p className="billing-price">{localPrice}<span>/ month</span></p>
          <p className="fine-print">{yearlyPrice}/year · 4 months free. Cancel anytime.</p>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {pastDue && <DialogButton onClick={onManage}>Update payment</DialogButton>}
        {pastDue && <DialogButton onClick={onActivate}>Try checkout</DialogButton>}
        {!disabled && !pastDue && <DialogButton tone="gold" onClick={onActivate}>Activate membership</DialogButton>}
        {!disabled && !pastDue && <DialogButton onClick={onRefresh}>Refresh access</DialogButton>}
      </div>
      <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{foot}</p>
    </GlassCard>
  );
}

function billingStateLabel(state?: string) {
  switch (state) {
    case "trialing": return "Trial active";
    case "active":
    case "trialing_subscription": return "Active";
    case "comped": return "Complimentary";
    case "admin": return "Admin";
    case "past_due": return "Payment due";
    case "disabled": return "Membership off";
    default: return "Trial ended";
  }
}

function billingDaysLeftText(billing: BillingInfo | null) {
  if (billing?.state !== "trialing") return "";
  const days = Number(billing.trialDaysLeft || 0);
  if (days <= 0) {
    const hours = Number(billing.trialHoursLeft || 0);
    return hours > 0 ? `Trial ends in ${hours} hour${hours === 1 ? "" : "s"}.` : "Trial ends today.";
  }
  return `Trial ends in ${days} day${days === 1 ? "" : "s"}.`;
}

function billingNextPaymentText(billing: BillingInfo | null) {
  const end = billing?.subscription?.currentPeriodEnd;
  if (!end) return "Membership active.";
  return billing?.subscription?.cancelAtPeriodEnd ? `Access ends ${membershipDate(end)}.` : `Next payment ${membershipDate(end)}.`;
}

function checkoutErrorMessage(error: unknown) {
  const code = (error as { message?: string })?.message || "";
  if (code === "billing_not_configured") return "Checkout is not configured yet. Please try again shortly.";
  if (code === "billing_disabled") return "Membership checkout is not enabled yet.";
  if (code === "network_error" || code === "network_timeout") return "Network unavailable. Check your connection and try again.";
  if (code === "unauthorized" || code === "invalid_csrf_token") return "Your session expired. Please sign in again, then retry.";
  if (code === "rate_limited" || code === "too_many_requests" || code === "too_many_attempts") return "Too many attempts. Please wait a moment and try again.";
  if (code === "checkout_creation_failed") return "Checkout could not be created. Please try again in a moment.";
  if (code === "yearly_not_configured") return "Yearly checkout is not set up yet. Choose monthly, or try again shortly.";
  if (code === "server_error" || /^http_5\d\d$/.test(code)) return "Checkout is temporarily unavailable. Please try again in a moment.";
  return "Could not open checkout. Please try again.";
}

const BILLING_BENEFITS = [
  ["01", "Live, deduplicated market", "Every current B777 FO swap in one calm view."],
  ["02", "Private roster matching", "Date-fit and requested-duty labels from your own roster."],
  ["03", "New-offer and watch alerts", "Know when a swap fits before the group fills up."],
  ["04", "Saved searches and sync", "Your searches, your roster, your crew network."],
  ["05", "Share your roster", "Email this month's roster to up to five people."],
  ["06", "Invite your crew", "Bring trusted colleagues in with a personal invite."]
] as const;

const BILLING_FAQS = [
  ["Can I cancel anytime?", "Yes. Cancel from the Polar customer portal in one tap. Access stays active until the end of the paid month."],
  ["What happens to my roster?", "Your private roster stays yours. It is never visible to admins or the group, and it is not deleted if you pause."],
  ["Is this per person?", "Yes. One membership covers one crew account. The price is shown in your local currency."]
] as const;

function BillingModal({ open, billing, demo, onClose, onBilling, onManage, notify }: { open: boolean; billing: BillingInfo | null; demo: boolean; onClose: () => void; onBilling: (next: BillingInfo) => void; onManage: () => void; notify: (message: string) => void }) {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [interval, setInterval] = useState<"month" | "year">("year");
  const yearConfigured = billing?.intervals?.year?.configured !== false;
  useEffect(() => {
    if (!yearConfigured) setInterval("month");
  }, [yearConfigured]);
  useEffect(() => {
    if (!open) return;
    setError("");
    setSuccess(false);
  }, [open]);

  const state = billing?.state;
  const isActive = state === "active" || state === "trialing_subscription";
  const isPremium = isActive || state === "comped" || state === "admin";
  const canActivate = !isPremium;
  const showManage = isActive || state === "past_due";
  const showRefresh = !(state === "comped" || state === "admin" || state === "disabled");
  const pill = billingStateLabel(state);
  const title = state === "trialing"
    ? "Your seat is still warm."
    : isActive
      ? "You’re already inside."
      : state === "comped" || state === "admin"
        ? "Complimentary access."
        : state === "past_due"
          ? "A payment needs attention."
          : "A week in.\nThe market is yours.";
  const monthlyPrice = formatLocalPrice(billing, "month");
  const yearlyPrice = formatLocalPrice(billing, "year");
  const yearlyMonthly = monthlyEquivalent(billing);
  const lede = state === "trialing"
    ? `${billingDaysLeftText(billing)} Keep the market, roster matching, and alerts for ${monthlyPrice}/month or ${yearlyPrice}/year (4 months free).`
    : isActive
      ? billingNextPaymentText(billing)
      : state === "comped" || state === "admin"
        ? (state === "admin" ? "Your admin account never needs a membership." : "Your account keeps complimentary access to the full market.")
        : state === "past_due"
          ? "Update your card in the Polar portal to keep your market access."
          : "Your trial has ended. Keep the private swap market, roster matching, and alerts that move your career forward.";

  const requestCheckout = async () => {
    try {
      return await api<{ url?: string; mock?: boolean }>("/api/billing/checkout", { method: "POST", body: { interval } });
    } catch (err) {
      if ((err as Error).message === "invalid_csrf_token") {
        const session = await api<Session>("/api/session").catch(() => null);
        if (session?.csrfToken) {
          csrfToken = session.csrfToken;
          return api<{ url?: string; mock?: boolean }>("/api/billing/checkout", { method: "POST", body: { interval } });
        }
      }
      throw err;
    }
  };

  const finishEmbedded = async () => {
    let next: BillingInfo | null = null;
    try {
      const refreshed = await api<{ billing: BillingInfo }>("/api/billing/refresh", { method: "POST", body: {} });
      next = refreshed?.billing || null;
    } catch {
      // fall through to a plain read
    }
    if (!next) {
      const latest = await api<{ billing: BillingInfo }>("/api/billing").catch(() => null);
      next = latest?.billing || null;
    }
    if (next) onBilling(next);
    if (next && !next.marketLocked) {
      playSuccessSweep(modalRef.current, () => {
        setSuccess(true);
        notify("Membership active. Welcome back inside.");
      });
    } else {
      setError("Payment received. Access may take a few seconds. Tap Refresh access.");
    }
  };

  const activate = async () => {
    if (demo) {
      notify("Design preview — checkout is disabled.");
      return;
    }
    setError("");
    try {
      const result = await requestCheckout();
      if (result?.mock) {
        const data = await api<{ billing: BillingInfo }>("/api/billing/mock-activate", { method: "POST", body: {} });
        if (data?.billing) onBilling(data.billing);
        playSuccessSweep(modalRef.current, () => {
          setSuccess(true);
          notify("Membership active. Welcome back inside.");
        });
        return;
      }
      if (!result?.url) throw new Error("checkout_creation_failed");
      const theme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
      try {
        const embed = await Promise.race([
          PolarEmbedCheckout.create(result.url, { theme }),
          new Promise<never>((_, reject) => {
            window.setTimeout(() => reject(new Error("embed_timeout")), 12000);
          })
        ]);
        embed.addEventListener("success", async (event: Event) => {
          event.preventDefault();
          embed.close();
          await finishEmbedded();
        });
        return;
      } catch {
        window.location.assign(result.url);
        return;
      }
    } catch (err) {
      setError(checkoutErrorMessage(err));
      throw err;
    }
  };

  const refresh = async () => {
    setError("");
    try {
      const refreshed = await api<{ billing: BillingInfo }>("/api/billing/refresh", { method: "POST", body: {} });
      if (refreshed?.billing) {
        onBilling(refreshed.billing);
        if (!refreshed.billing.marketLocked) {
          playSuccessSweep(modalRef.current, () => {
            setSuccess(true);
            notify("Membership active. Welcome back inside.");
          });
          return;
        }
      }
      setError("No active membership found yet. If you just paid, wait a few seconds and try again.");
    } catch {
      setError("Could not refresh access. Try again.");
    }
  };

  return (
    <CenterMorphModal open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <CenterMorphModalContent
        ariaLabel="CrewSouk membership"
        showCloseButton={false}
        className="max-w-4xl! border-transparent! bg-transparent! shadow-none! backdrop-blur-none! dark:border-transparent! dark:bg-transparent!"
      >
        <div ref={modalRef} className="w-full">
        <GlassCard solid material="tinted" className="relative max-h-[86vh] w-full overflow-y-auto rounded-[30px] bg-white p-0 text-neutral-900 dark:bg-neutral-900 dark:text-white">
          <button type="button" onClick={onClose} aria-label="Close membership" className="absolute right-3 top-3 z-10 grid size-9 place-items-center rounded-full border border-black/10 bg-white/90 text-neutral-500 shadow-sm transition hover:text-neutral-900 dark:border-white/15 dark:bg-neutral-800 dark:text-neutral-300 dark:hover:text-white">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
          {success ? (
            <div className="flex flex-col items-center gap-3 p-8 text-center">
              <div className="grid size-16 place-items-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.2 4.2L19 6.8" /></svg>
              </div>
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-neutral-500 dark:text-neutral-400">Membership active</p>
              <h3 className="text-2xl font-bold tracking-tight">Welcome back inside.</h3>
              <p className="max-w-sm text-sm text-neutral-600 dark:text-neutral-300">Your market access is unlocked. The swaps are waiting.</p>
              <DialogButton tone="gold" className="mt-1 h-11 px-5" onClick={onClose}>Back to the market</DialogButton>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2">
              <div
                className="relative flex flex-col gap-3 p-6 text-[#f7f2e8]"
                style={{ background: "radial-gradient(circle at 14% 8%, rgba(200,164,92,0.18), transparent 34%), radial-gradient(circle at 92% 88%, rgba(36,120,120,0.24), transparent 42%), linear-gradient(150deg, #04222c, #0a3a44)" }}
              >
                <div className="flex items-center gap-2 font-bold tracking-tight">
                  <img src="/brand/crewsouk-logo-transparent.png" alt="" className="size-9 rounded-lg bg-[#f7f2e8] object-contain p-0.5" />
                  <span>CrewSouk</span>
                </div>
                <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.2em] text-[#c8a45c]">CrewSouk Membership</p>
                <h2 className="whitespace-pre-line text-3xl font-normal leading-[1.05] tracking-tight" style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}>{title}</h2>
                <p className="text-xs leading-relaxed text-[#f7f2e8]/70">{lede}</p>
                <ul className="mt-1 flex list-none flex-col gap-2.5 p-0">
                  {BILLING_BENEFITS.map(([number, heading, copy]) => (
                    <li key={number} className="grid grid-cols-[1.55rem_1fr] items-start gap-2.5">
                      <span className="pt-0.5 text-xs text-[#c8a45c]" style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}>{number}</span>
                      <div>
                        <strong className="block text-xs font-bold text-[#f7f2e8]">{heading}</strong>
                        <p className="mt-0.5 text-[11px] leading-snug text-[#f7f2e8]/60">{copy}</p>
                      </div>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 border-t border-[#c8a45c]/25 pt-2 text-[11px] italic text-[#f7f2e8]/50">Private by design. Built for our crew.</p>
              </div>
              <div className="flex flex-col gap-3 bg-white p-6 dark:bg-neutral-900">
                <span className="inline-flex w-fit rounded-full border border-[#c8a45c]/55 bg-[#f6ead0]/70 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#7a5a14] dark:border-[#c8a45c]/40 dark:bg-[#c8a45c]/15 dark:text-[#e7c77c]">{pill}</span>
                <div className="flex items-center gap-2 rounded-xl border border-[#c8a45c]/45 bg-[#f6ead0]/60 px-3 py-2 text-[11px] font-bold text-[#7a5a14] dark:border-[#c8a45c]/35 dark:bg-[#c8a45c]/15 dark:text-[#e7c77c]">
                  <span className="rounded-full bg-[#c8a45c] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white">4 months free</span>
                  Yearly is the best value — {yearlyPrice}/year.
                </div>
                <div className="flex w-fit items-center gap-1 rounded-full border border-black/10 bg-black/[0.03] p-1 text-[11px] font-bold dark:border-white/10 dark:bg-white/[0.06]">
                  <button type="button" onClick={() => setInterval("month")} className={`rounded-full px-3 py-1 transition ${interval === "month" ? "bg-white text-neutral-900 shadow-sm dark:bg-white/15 dark:text-white" : "text-neutral-500 dark:text-neutral-400"}`}>Monthly</button>
                  <button type="button" onClick={() => yearConfigured && setInterval("year")} disabled={!yearConfigured} title={yearConfigured ? undefined : "Yearly checkout is not configured yet."} className={`flex items-center gap-1 rounded-full px-3 py-1 transition disabled:cursor-not-allowed disabled:opacity-50 ${interval === "year" ? "bg-white text-neutral-900 shadow-sm dark:bg-white/15 dark:text-white" : "text-neutral-500 dark:text-neutral-400"}`}>Yearly <span className="rounded-full bg-[#c8a45c] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white">4 months free</span></button>
                </div>
                <p className="text-3xl font-bold tracking-tight text-neutral-900 dark:text-white">{interval === "year" ? yearlyPrice : monthlyPrice}<span className="ml-1 text-sm font-semibold text-neutral-500 dark:text-neutral-400">/ {interval === "year" ? "year" : "month"}</span></p>
                {interval === "year" && yearlyMonthly && <p className="-mt-2 text-xs text-neutral-500 dark:text-neutral-400">≈ {yearlyMonthly}/month · 4 months free vs monthly</p>}
                <p className="-mt-2 text-xs text-neutral-500 dark:text-neutral-400">Cancel anytime.</p>
                {canActivate && (
                  <GlassSlideToConfirm
                    size="md"
                    pendingLabel="Opening checkout…"
                    successLabel="Checkout open"
                    errorLabel="Try again"
                    resetAfter={2500}
                    onConfirm={activate}
                    fillClassName="bg-[#f3d488] text-[#3d2c00]"
                    className="w-full"
                  >
                    {state === "past_due" ? "Slide to try checkout" : "Slide to activate membership"}
                  </GlassSlideToConfirm>
                )}
                {showManage && <DialogButton className="h-11 w-full justify-center text-sm" onClick={onManage}>Manage billing</DialogButton>}
                {showRefresh && <button type="button" onClick={refresh} className={`${AUTH_LINK} text-center`}>Already paid? Refresh access</button>}
                <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">Cards · Apple Pay · Google Pay</p>
                <p className="text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                  Secure checkout by Polar. Polar handles tax, receipts, and cancellation.<br />
                  <a href="/terms.html" target="_blank" rel="noopener" className="underline underline-offset-2">Terms</a> · <a href="/privacy.html" target="_blank" rel="noopener" className="underline underline-offset-2">Privacy</a> · <a href="/refund.html" target="_blank" rel="noopener" className="underline underline-offset-2">Refunds</a>
                </p>
                {error && <p className="text-xs font-medium text-red-600 dark:text-red-300" role="alert">{error}</p>}
                <div className="mt-1 flex flex-col gap-1">
                  {BILLING_FAQS.map(([question, answer]) => (
                    <details key={question} className="rounded-xl border border-black/10 bg-black/[0.02] px-3 py-2 dark:border-white/10 dark:bg-white/[0.04]">
                      <summary className="cursor-pointer text-xs font-semibold text-neutral-700 dark:text-neutral-200">{question}</summary>
                      <p className="mt-1.5 text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">{answer}</p>
                    </details>
                  ))}
                </div>
              </div>
            </div>
          )}
        </GlassCard>
        </div>
      </CenterMorphModalContent>
    </CenterMorphModal>
  );
}

function CancelMembershipModal({ billing, demo, onClose, notify }: { billing: BillingInfo | null; demo: boolean; onClose: () => void; notify: (message: string) => void }) {
  useLockBodyScroll(true);
  const [error, setError] = useState("");
  useEffect(() => {
    const handler = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);
  const openPortal = async () => {
    if (demo) {
      notify("Design preview — billing is disabled.");
      return;
    }
    setError("");
    try {
      const result = await api<{ url?: string }>("/api/billing/portal", {
        method: "POST",
        body: { intent: "cancel" }
      });
      if (!result?.url) throw new Error("portal_creation_failed");
      window.location.assign(result.url);
    } catch {
      setError("Could not open your Polar account. Try again.");
      throw new Error("portal_failed");
    }
  };
  return (
    <div className="modal-layer fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-black/60 p-3 sm:p-6" onClick={onClose}>
      <div className="my-auto w-full max-w-4xl" onClick={(event) => event.stopPropagation()}>
        <GlassCard solid material="tinted" className="relative max-h-[90vh] w-full overflow-y-auto rounded-3xl bg-white p-0 text-neutral-900 dark:bg-neutral-900 dark:text-white">
          <button type="button" onClick={onClose} aria-label="Close" className="absolute right-3 top-3 z-10 grid size-9 place-items-center rounded-full border border-black/10 bg-white/90 text-neutral-500 shadow-sm transition hover:text-neutral-900 dark:border-white/15 dark:bg-neutral-800 dark:text-neutral-300 dark:hover:text-white">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
          <div className="grid grid-cols-1 md:grid-cols-2">
            <div className="relative flex flex-col gap-3 p-6 text-[#f7f2e8]" style={{ background: "radial-gradient(circle at 14% 8%, rgba(200,164,92,0.18), transparent 34%), radial-gradient(circle at 92% 88%, rgba(36,120,120,0.24), transparent 42%), linear-gradient(150deg, #04222c, #0a3a44)" }}>
              <div className="flex items-center gap-2 font-bold tracking-tight">
                <img src="/brand/crewsouk-logo-transparent.png" alt="" className="size-9 rounded-lg bg-[#f7f2e8] object-contain p-0.5" />
                <span>CrewSouk</span>
              </div>
              <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.2em] text-[#c8a45c]">CrewSouk Membership</p>
              <h2 className="text-3xl font-normal leading-[1.05] tracking-tight" style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}>Before you go.</h2>
              <p className="text-xs leading-relaxed text-[#f7f2e8]/70">Here is what a membership keeps open for you.</p>
              <ul className="mt-1 flex list-none flex-col gap-2.5 p-0">
                {BILLING_BENEFITS.map(([number, heading, copy]) => (
                  <li key={number} className="grid grid-cols-[1.55rem_1fr] items-start gap-2.5">
                    <span className="pt-0.5 text-xs text-[#c8a45c]" style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}>{number}</span>
                    <div>
                      <strong className="block text-xs font-bold text-[#f7f2e8]">{heading}</strong>
                      <p className="mt-0.5 text-[11px] leading-snug text-[#f7f2e8]/60">{copy}</p>
                    </div>
                  </li>
                ))}
              </ul>
              <p className="mt-2 border-t border-[#c8a45c]/25 pt-2 text-[11px] italic text-[#f7f2e8]/50">Your roster and history stay saved.</p>
            </div>
            <div className="flex flex-col gap-3 bg-white p-6 dark:bg-neutral-900">
              <span className="inline-flex w-fit rounded-full border border-[#c8a45c]/55 bg-[#f6ead0]/70 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#7a5a14] dark:border-[#c8a45c]/40 dark:bg-[#c8a45c]/15 dark:text-[#e7c77c]">Membership active</span>
              <h3 className="text-2xl font-bold tracking-tight">Cancel your membership</h3>
              <p className="text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                You'll keep access until {membershipDate(billing?.activeUntil)}. Cancelling happens in your Polar account — slide below to open it.
              </p>
              <GlassSlideToConfirm
                size="md"
                pendingLabel="Opening Polar…"
                successLabel="Polar open"
                errorLabel="Try again"
                resetAfter={2500}
                onConfirm={openPortal}
                fillClassName="bg-[#f3d488] text-[#3d2c00]"
                className="w-full"
              >
                Slide to open your Polar account
              </GlassSlideToConfirm>
              <DialogButton className="h-11 w-full justify-center text-sm" onClick={onClose}>Keep my membership</DialogButton>
              {error && <p className="text-xs font-medium text-red-600 dark:text-red-300" role="alert">{error}</p>}
              <p className="text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                Changed your mind? You're welcome back anytime — rejoin in one tap and everything is still here.
              </p>
            </div>
          </div>
        </GlassCard>
      </div>
    </div>
  );
}

function CanceledNotice({ onClose, onRejoin }: { onClose: () => void; onRejoin: () => void }) {
  useLockBodyScroll(true);
  return (
    <div className="modal-layer fixed inset-0 z-[75] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div className="w-full max-w-md" onClick={(event) => event.stopPropagation()}>
        <GlassCard solid material="tinted" className="bg-white p-7 text-center text-neutral-900 dark:bg-neutral-900 dark:text-white">
          <div className="mx-auto grid size-16 place-items-center rounded-full bg-[#c8a45c]/15 text-[#8a6a1f] dark:text-[#e7c77c]">
            <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z" /></svg>
          </div>
          <p className="mt-3 text-[10px] font-bold uppercase tracking-[0.18em] text-neutral-500 dark:text-neutral-400">Membership cancelled</p>
          <h2 className="mt-1 text-2xl font-bold tracking-tight">We're sad to see you go.</h2>
          <p className="mt-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
            Your roster, matches and saved searches stay exactly where they are. If your paid period has ended, the Market is now in read-only preview. You can rejoin anytime.
          </p>
          <div className="mt-4 flex flex-col gap-2">
            <DialogButton tone="gold" className="h-11 justify-center" onClick={onRejoin}>Rejoin membership</DialogButton>
            <DialogButton className="h-11 justify-center" onClick={onClose}>Continue in preview</DialogButton>
          </div>
        </GlassCard>
      </div>
    </div>
  );
}

function SettingsView({ demo, session, openBillingSignal = 0, onOpenBillingSignalHandled }: { demo: boolean; session: Session | null; openBillingSignal?: number; onOpenBillingSignalHandled?: () => void }) {
  const notify = useContext(ToastContext);
  const [loading, setLoading] = useState(!demo);
  const [account, setAccount] = useState<SettingsAccount | null>(demo ? DEMO_SETTINGS_ACCOUNT : session?.account || null);
  const [share, setShare] = useState<RosterShareSettings>(demo ? { gender: "", contacts: [] } : null);
  const [billing, setBilling] = useState<BillingInfo | null>(demo ? DEMO_BILLING : session?.billing || null);
  const [billingOpen, setBillingOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [canceledNotice, setCanceledNotice] = useState(
    () => new URLSearchParams(window.location.search).get("canceled") === "1"
  );
  const [devices, setDevices] = useState<DeviceInfo[]>(demo ? DEMO_DEVICES : []);
  const [telegram, setTelegram] = useState<TelegramInfo | null>(demo ? { configured: true, linked: false, botUsername: "CrewSoukBot" } : null);
  const [pushInfo, setPushInfo] = useState<PushInfo | null>(null);
  const [pushOn, setPushOn] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushStatus, setPushStatus] = useState("Checking this device…");
  const [credentials, setCredentials] = useState<WebauthnCred[]>([]);
  const [telegramPending, setTelegramPending] = useState<string | null>(null);
  const telegramPoll = useRef(0);

  const [staffValue, setStaffValue] = useState("");
  const [staffState, setStaffState] = useState<"idle" | "saving" | "saved">("idle");
  const staffTimer = useRef(0);
  const [nameValue, setNameValue] = useState("");
  const [nameState, setNameState] = useState<"idle" | "saving" | "saved">("idle");
  const nameTimer = useRef(0);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState("");

  const loadSettings = useCallback(async () => {
    if (demo) return;
    api<{ account: SettingsAccount; share?: RosterShareSettings; billing?: BillingInfo }>("/api/my-roster")
      .then((payload) => {
        if (!payload) return;
        if (payload.account) setAccount(payload.account);
        setShare(payload.share || null);
      })
      .catch(() => {});
    api<{ billing?: BillingInfo }>("/api/billing")
      .then((payload) => {
        if (payload?.billing) setBilling(payload.billing);
      })
      .catch(() => {});
    api<{ devices: DeviceInfo[] }>("/api/auth/devices")
      .then((payload) => setDevices(payload?.devices || []))
      .catch(() => {});
    api<TelegramInfo>("/api/auth/telegram/status")
      .then((payload) => setTelegram(payload || null))
      .catch(() => {});
    api<{ credentials: WebauthnCred[] }>("/api/auth/webauthn/credentials")
      .then((payload) => setCredentials(payload?.credentials || []))
      .catch(() => {});
    try {
      const pushPayload = await api<PushInfo>("/api/push/config").catch(() => null);
      setPushInfo(pushPayload || null);
      if (pushPayload?.enabled && "serviceWorker" in navigator) {
        try {
          const registration = await navigator.serviceWorker.getRegistration();
          const subscription = await registration?.pushManager.getSubscription();
          setPushOn(Boolean(subscription));
          setPushStatus(subscription ? "On for this device. Works even when CrewSouk is closed." : Notification.permission === "denied" ? "Notifications are blocked in your browser settings." : "Off for this device.");
        } catch {
          setPushStatus("Could not check notification settings.");
        }
      } else {
        setPushStatus(pushPayload?.enabled ? "This browser does not support browser notifications." : "Browser notifications are not available on this deployment.");
      }
    } finally {
      setLoading(false);
    }
  }, [demo]);

  useEffect(() => {
    loadSettings().catch(() => setLoading(false));
    return () => window.clearTimeout(telegramPoll.current);
  }, [loadSettings]);

  useEffect(() => {
    if (!account) return;
    setStaffValue((current) => (current ? current : account.staffNumber || ""));
    setNameValue((current) => (current ? current : account.displayName || ""));
  }, [account]);

  const saveStaff = async (value: string) => {
    if (demo) { setStaffState("saved"); return; }
    setStaffState("saving");
    try {
      await api("/api/auth/profile", { method: "PUT", body: { staffNumber: value } });
      setStaffState("saved");
      setAccount((prev) => (prev ? { ...prev, staffNumber: value } : prev));
    } catch (error) {
      setStaffState("idle");
      notify((error as Error).message === "staff_number_taken" ? "That staff number is already in use." : "Could not save the staff number.");
    }
  };
  const changeStaff = (raw: string) => {
    const value = raw.replace(/\D/g, "").slice(0, 6);
    setStaffValue(value);
    window.clearTimeout(staffTimer.current);
    setStaffState("idle");
    if (/^\d{6}$/.test(value) && value !== (account?.staffNumber || "")) {
      setStaffState("saving");
      staffTimer.current = window.setTimeout(() => saveStaff(value), 300);
    }
  };

  const saveName = async (value: string) => {
    if (demo) { setNameState("saved"); return; }
    setNameState("saving");
    try {
      await api("/api/auth/profile", { method: "PUT", body: { displayName: value } });
      setNameState("saved");
      setAccount((prev) => (prev ? { ...prev, displayName: value } : prev));
    } catch {
      setNameState("idle");
      notify("Could not save your name.");
    }
  };
  const changeName = (raw: string) => {
    setNameValue(raw);
    window.clearTimeout(nameTimer.current);
    setNameState("idle");
    const trimmed = raw.trim().replace(/\s+/g, " ");
    if (!trimmed || trimmed.length > 80) return;
    if (trimmed !== (account?.displayName || "")) {
      setNameState("saving");
      nameTimer.current = window.setTimeout(() => saveName(trimmed), 300);
    }
  };

  const changeGender = async (value: string) => {
    setShare((prev) => ({ ...(prev || {}), gender: value }));
    if (demo) { notify("Email signature updated."); return; }
    try {
      await api("/api/my-roster/share-settings", { method: "POST", body: { gender: value || null } });
      notify("Email signature updated.");
    } catch {
      notify("Could not update the signature.");
    }
  };

  const openBilling = () => setBillingOpen(true);
  useEffect(() => {
    if (!openBillingSignal) return;
    setBillingOpen(true);
    onOpenBillingSignalHandled?.();
  }, [openBillingSignal, onOpenBillingSignalHandled]);
  useEffect(() => {
    if (!canceledNotice) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("canceled");
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
    const timer = window.setTimeout(() => {
      if (demo) return;
      api<{ billing: BillingInfo }>("/api/billing/refresh", { method: "POST", body: {} })
        .then((result) => {
          if (result?.billing) setBilling(result.billing);
        })
        .catch(() => {});
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [canceledNotice, demo]);

  const manage = async () => {
    if (demo) { notify("Design preview — billing is disabled."); return; }
    try {
      const result = await api<{ url?: string }>("/api/billing/portal", { method: "POST", body: {} });
      if (result?.url) window.open(result.url, "_blank", "noopener");
    } catch {
      notify("Could not open billing.");
    }
  };
  const refreshBilling = async () => {
    if (demo) return;
    try {
      const result = await api<{ billing: BillingInfo }>("/api/billing/refresh", { method: "POST", body: {} });
      setBilling(result.billing || null);
      notify("Membership refreshed.");
    } catch {
      notify("Could not refresh the membership.");
    }
  };

  const passwordChecks = {
    length: newPassword.length >= 8,
    letter: /[A-Za-z]/.test(newPassword),
    number: /[0-9]/.test(newPassword)
  };

  const updatePassword = async () => {
    setPasswordError("");
    if (newPassword !== confirmPassword) { setPasswordError("New passwords do not match."); return; }
    if (!passwordChecks.length) { setPasswordError("Use at least 8 characters."); return; }
    if (!passwordChecks.letter || !passwordChecks.number) { setPasswordError("Use at least one letter and one number."); return; }
    if (demo) { notify("Design preview — password is not changed."); return; }
    setPasswordBusy(true);
    try {
      await api("/api/auth/password", { method: "POST", body: { currentPassword, newPassword } });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      notify("Password updated. Other sessions were signed out.");
    } catch (error) {
      setPasswordError((error as Error).message === "invalid_current_password" ? "Your current password is incorrect." : "Could not update the password.");
    } finally {
      setPasswordBusy(false);
    }
  };

  const togglePush = async (checked: boolean) => {
    if (demo) { notify("Design preview — notifications are disabled."); return; }
    setPushBusy(true);
    try {
      if (!checked) {
        const registration = await navigator.serviceWorker.getRegistration();
        const subscription = await registration?.pushManager.getSubscription();
        if (subscription) {
          await api("/api/push/unsubscribe", { method: "POST", body: { endpoint: subscription.endpoint } }).catch(() => {});
          await subscription.unsubscribe();
        }
        setPushOn(false);
        setPushStatus("Off for this device.");
        return;
      }
      if (!pushInfo?.enabled || !pushInfo.publicKey) { setPushStatus("Browser notifications are not available on this deployment."); setPushOn(false); return; }
      const permission = await Notification.requestPermission();
      if (permission !== "granted") { setPushStatus("Notifications are blocked in your browser settings."); setPushOn(false); return; }
      const registration = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
      await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(pushInfo.publicKey) });
      await api("/api/push/subscribe", { method: "POST", body: { subscription: subscription.toJSON() } });
      setPushOn(true);
      setPushStatus("On for this device. Works even when CrewSouk is closed.");
      notify("Browser notifications are on for this device.");
    } catch {
      setPushStatus("Could not change notification settings.");
    } finally {
      setPushBusy(false);
    }
  };

  const sendTestPush = async () => {
    if (demo) return;
    try {
      await api("/api/push/test", { method: "POST", body: {} });
      notify("Test notification sent — check this device.");
    } catch {
      notify("Could not send the test notification.");
    }
  };

  const refreshTelegram = async () => {
    if (demo) return;
    try {
      const status = await api<TelegramInfo>("/api/auth/telegram/status");
      setTelegram(status);
      if (status.linked) window.clearTimeout(telegramPoll.current);
    } catch {
      // ignore
    }
  };
  const connectTelegram = async () => {
    if (demo) { notify("Design preview — Telegram is not linked."); return; }
    try {
      const result = await api<{ linked?: boolean; url?: string }>("/api/auth/telegram/link", { method: "POST", body: {} });
      if (result?.url) {
        setTelegramPending(result.url);
        window.open(result.url, "_blank", "noopener");
        let attempts = 0;
        const poll = async () => {
          attempts += 1;
          const status = await api<TelegramInfo>("/api/auth/telegram/status").catch(() => null);
          if (status) setTelegram(status);
          if (status?.linked || attempts >= 40) { setTelegramPending(null); return; }
          telegramPoll.current = window.setTimeout(poll, 3000);
        };
        telegramPoll.current = window.setTimeout(poll, 3000);
      } else {
        await refreshTelegram();
      }
    } catch (error) {
      notify((error as Error).message === "telegram_not_configured" ? "Telegram is not configured." : "Could not connect Telegram.");
    }
  };
  const disconnectTelegram = async () => {
    if (demo) return;
    try {
      await api("/api/auth/telegram/link", { method: "DELETE" });
      window.clearTimeout(telegramPoll.current);
      setTelegramPending(null);
      await refreshTelegram();
      notify("Telegram disconnected.");
    } catch {
      notify("Could not disconnect Telegram.");
    }
  };

  const loadCredentials = async () => {
    if (demo) return;
    const payload = await api<{ credentials: WebauthnCred[] }>("/api/auth/webauthn/credentials").catch(() => ({ credentials: [] }));
    setCredentials(payload.credentials || []);
  };
  const addBiometric = async () => {
    if (demo) { notify("Design preview — biometrics are disabled."); return; }
    try {
      const options = await api("/api/auth/webauthn/register/options", { method: "POST", body: {} });
      const response = await startRegistration({ optionsJSON: options as never });
      await api("/api/auth/webauthn/register/verify", { method: "POST", body: { response, discoverable: Boolean((response as { clientExtensionResults?: { credProps?: { rk?: boolean } } }).clientExtensionResults?.credProps?.rk) } });
      notify("Biometric sign-in added. Enter your staff number at sign-in, then use it.");
      await loadCredentials();
    } catch {
      notify("Could not add biometric sign-in.");
    }
  };
  const testBiometric = async () => {
    if (demo) return;
    try {
      const options = await api("/api/auth/webauthn/test/options", { method: "POST", body: {} });
      const response = await startAuthentication({ optionsJSON: options as never });
      await api("/api/auth/webauthn/test/verify", { method: "POST", body: { response } });
      notify("Biometric sign-in works on this device.");
      await loadCredentials();
    } catch {
      notify("Biometric test failed.");
    }
  };
  const removeBiometric = async (id: string) => {
    if (demo) return;
    try {
      await api(`/api/auth/webauthn/credentials/${encodeURIComponent(id)}`, { method: "DELETE" });
      await loadCredentials();
      notify("Biometric sign-in removed.");
    } catch {
      notify("Could not remove biometric sign-in.");
    }
  };

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-neutral-500 dark:text-neutral-400">Your account</p>
          <h2 className="text-3xl font-bold tracking-tight text-neutral-900 dark:text-white">Settings</h2>
        </div>
      </div>

      <MembershipCard billing={billing} onActivate={openBilling} onManage={manage} onCancel={() => setCancelOpen(true)} onRefresh={refreshBilling} />

      <SettingsSection eyebrow="Crew verification" title="Your crew profile" subtitle="Your staff number and how you appear on shared rosters.">
        <div className="rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm dark:border-white/10 dark:bg-white/[0.05]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${account?.verified ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-200" : "bg-amber-400/20 text-amber-900 dark:text-amber-100"}`}>
              {account?.verified ? "Verified referral" : "Referral not complete"}
            </span>
            <span className="text-[11px] text-neutral-500 dark:text-neutral-400">Verified accounts see staff IDs in the Market.</span>
          </div>
          <dl className="mt-3 grid grid-cols-3 gap-2">
            {([
              ["Staff number", account?.staffNumber],
              ["Referral ID", account?.referralId],
              ["Referrer", account?.referrerStaffNumber]
            ] as const).map(([label, value]) => (
              <div key={label} className="rounded-xl border border-black/[0.07] bg-white/70 px-3 py-2 dark:border-white/10 dark:bg-black/20">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">{label}</dt>
                <dd className="mt-0.5 truncate text-sm font-semibold text-neutral-900 dark:text-white">{value || "Not set"}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-[11px] text-neutral-500 dark:text-neutral-400">You need a six-digit staff number, a referral ID, and a referrer staff number.</p>
        </div>
        <label className="flex flex-col gap-1.5 rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm dark:border-white/10 dark:bg-white/[0.05]">
          <FieldLabel>Staff number (6 digits)</FieldLabel>
          <div className="flex items-center gap-2">
            <input className={inputClass} value={staffValue} onChange={(event) => changeStaff(event.target.value)} inputMode="numeric" maxLength={6} placeholder="123456" />
            <SaveStatus state={staffState} />
          </div>
        </label>
        <label className="flex flex-col gap-1.5 rounded-2xl border border-black/10 bg-white/55 p-3 shadow-sm dark:border-white/10 dark:bg-white/[0.05]">
          <FieldLabel>Your name (optional)</FieldLabel>
          <div className="flex items-center gap-2">
            <input className={inputClass} value={nameValue} onChange={(event) => changeName(event.target.value)} maxLength={80} placeholder="e.g. John R" />
            <SaveStatus state={nameState} />
          </div>
          <span className="text-[11px] text-neutral-500 dark:text-neutral-400">Shown to you and in your roster emails and invitations. Never shown in the Market.</span>
        </label>
        <FilterDropdown label="I am (email signature)" value={share?.gender || ""} options={GENDER_OPTIONS} onChange={changeGender} align="center" />
      </SettingsSection>

      <SettingsSection eyebrow="My account" title="Password &amp; sign-in" subtitle="Change your password. Other sessions are signed out.">
        <p className="text-xs text-neutral-600 dark:text-neutral-300">Logged in as <strong>{account?.username || "Not set"}</strong>.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1.5"><FieldLabel>Current password</FieldLabel><input className={inputClass} type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></label>
          <label className="flex flex-col gap-1.5"><FieldLabel>New password</FieldLabel><input className={inputClass} type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></label>
          <label className="flex flex-col gap-1.5"><FieldLabel>Confirm new password</FieldLabel><input className={inputClass} type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /></label>
        </div>
        <ul className="password-requirements flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {([["length", "At least 8 characters", passwordChecks.length], ["letter", "At least one letter", passwordChecks.letter], ["number", "At least one number", passwordChecks.number]] as const).map(([key, label, met]) => (
            <li key={key} className={`flex items-center gap-1.5 ${met ? "text-emerald-700 dark:text-emerald-300" : "text-neutral-500 dark:text-neutral-400"}`}>
              <span className={`grid size-3.5 place-items-center rounded-full border ${met ? "border-emerald-500 bg-emerald-500 text-white" : "border-neutral-400"}`}>
                {met && <svg viewBox="0 0 24 24" width="9" height="9" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>}
              </span>
              {label}
            </li>
          ))}
        </ul>
        {passwordError && <p className="text-xs font-medium text-red-600 dark:text-red-300">{passwordError}</p>}
        <DialogButton tone="gold" onClick={updatePassword} disabled={passwordBusy}>{passwordBusy ? "Updating…" : "Update password"}</DialogButton>
      </SettingsSection>

      <SettingsSection eyebrow="Alerts" title="Browser notifications" subtitle="Get matches, watch alerts and roster updates on this device, even when CrewSouk is closed.">
        <div className="flex items-center gap-3">
          <Switch size="md" label="" checked={pushOn} onChange={(checked) => togglePush(checked)} disabled={pushBusy || demo} color="#2f8fa1" />
          <span className="text-sm font-medium text-neutral-700 dark:text-neutral-300">Notify me on this device</span>
        </div>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">{pushStatus}</p>
        {pushOn && <DialogButton onClick={sendTestPush}>Send test notification</DialogButton>}
        <p className="text-[11px] text-neutral-500 dark:text-neutral-400">On iPhone, add CrewSouk to your Home Screen first; iOS only allows web notifications for installed web apps.</p>
      </SettingsSection>

      <SettingsSection eyebrow="Security" title="Connected devices" subtitle="Browsers and devices signed into your account. Sessions end after 48 hours.">
        {devices.length === 0 ? <p className="text-xs text-neutral-500 dark:text-neutral-400">No active devices found.</p> : devices.map((device, index) => (
          <div key={index} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-black/10 bg-white/55 p-3 text-sm dark:border-white/10 dark:bg-white/[0.05]">
            <div>
              <div className="font-semibold text-neutral-900 dark:text-white">{device.deviceName || device.deviceType || "Device"} {device.current && <span className="ml-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-800 dark:text-emerald-200">This device</span>}</div>
              <div className="text-xs text-neutral-500 dark:text-neutral-400">{device.browser || ""} {device.os ? `· ${device.os}` : ""} {device.lastSeenAt ? `· last seen ${relativeTime(device.lastSeenAt)}` : ""}</div>
            </div>
          </div>
        ))}
      </SettingsSection>

      {telegram?.configured && (
        <SettingsSection eyebrow="Alerts" title="Telegram alerts" subtitle="Get review and match alerts even when the web app is closed.">
          <p className="text-xs text-neutral-600 dark:text-neutral-300">
            {telegram.linked ? `Connected as ${telegram.username ? `@${telegram.username}` : "your Telegram account"}.` : telegramPending ? "Finish the link in Telegram." : "Not connected."}
          </p>
          <div className="flex flex-wrap gap-2">
            {!telegram.linked && <DialogButton onClick={connectTelegram}>Connect Telegram</DialogButton>}
            {telegram.linked && <DialogButton onClick={() => window.open(`https://t.me/${telegram.botUsername || ""}`, "_blank", "noopener")}>Open Telegram</DialogButton>}
            <DialogButton onClick={refreshTelegram}>Refresh status</DialogButton>
            {telegram.linked && <DialogButton tone="danger" onClick={disconnectTelegram}>Disconnect</DialogButton>}
          </div>
        </SettingsSection>
      )}

      <SettingsSection eyebrow="Security" title="Biometric sign-in" subtitle="Use Face ID, fingerprint, face unlock or a device passkey instead of your password.">
        {typeof window !== "undefined" && !("PublicKeyCredential" in window) ? (
          <p className="text-xs text-neutral-500 dark:text-neutral-400">This browser does not support biometric sign-in.</p>
        ) : (
          <>
            {credentials.length === 0 ? <p className="text-xs text-neutral-500 dark:text-neutral-400">No biometric sign-in saved yet.</p> : credentials.map((credential) => (
              <div key={credential.id} className="flex items-center justify-between gap-2 rounded-2xl border border-black/10 bg-white/55 p-3 text-sm dark:border-white/10 dark:bg-white/[0.05]">
                <div>
                  <div className="font-semibold text-neutral-900 dark:text-white">{credential.deviceType === "multiDevice" || credential.backedUp ? "Synced passkey" : "Device passkey"}</div>
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">Added {credential.createdAt ? formatPostedAt(credential.createdAt) : "unknown"} {credential.lastUsedAt ? `· last used ${relativeTime(credential.lastUsedAt)}` : "· not used yet"}</div>
                </div>
                <DialogButton tone="danger" onClick={() => removeBiometric(credential.id)}>Remove</DialogButton>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <DialogButton onClick={addBiometric}>Add biometric sign-in</DialogButton>
              <DialogButton onClick={testBiometric} disabled={!credentials.length}>Test biometric sign-in</DialogButton>
            </div>
          </>
        )}
      </SettingsSection>
      <BillingModal
        open={billingOpen}
        billing={billing}
        demo={demo}
        onClose={() => setBillingOpen(false)}
        onBilling={(next) => setBilling(next)}
        onManage={manage}
        notify={notify}
      />
      {cancelOpen && (
        <CancelMembershipModal
          billing={billing}
          demo={demo}
          onClose={() => setCancelOpen(false)}
          notify={notify}
        />
      )}
      {canceledNotice && (
        <CanceledNotice
          onClose={() => setCanceledNotice(false)}
          onRejoin={() => {
            setCanceledNotice(false);
            setBillingOpen(true);
          }}
        />
      )}
    </section>
  );
}

type ChainsResponse = {
  results?: any[];
  pending?: any[];
  diagnostics?: { reason?: string };
  dateMode?: string;
  note?: string;
  stats?: any;
};

function chainRange(duty: any) {
  if (!duty?.startDate) return "date TBC";
  if (!duty?.endDate || duty.endDate === duty.startDate) return duty.startDate;
  return `${duty.startDate} → ${duty.endDate}`;
}

function chainRouteTag(duty: any) {
  const codes = (duty?.routeCodes || []).map(String).filter(Boolean);
  const dest = codes.filter((code: string) => code !== "DXB" && code !== "DWC").pop();
  if (dest) return dest.slice(0, 4);
  const parts = String(duty?.route || "").split(/[–-]/).map((part) => part.trim()).filter(Boolean);
  return (parts[parts.length - 1] || "?").slice(0, 4);
}

function chainInterestLabel(status?: string) {
  if (status === "interested") return "Interested";
  if (status === "requested") return "Asked — waiting";
  if (status === "declined") return "Declined";
  if (status === "expired") return "Expired — ask again";
  return "Not asked yet";
}

function chainPreferenceLabel(status?: string) {
  if (status === "fit") return "Fits their request";
  if (status === "possible") return "Possible fit";
  if (status === "open") return "Open to anything";
  if (status === "ambiguous") return "Request unclear";
  return "Check";
}

function chainCopyText(chain: any) {
  const range = (duty: any) => chainRange(duty);
  const staff = (duty: any) => duty?.staffNumber || "unknown";
  const step = (swap: any) => {
    if (!swap) return "";
    const heading =
      swap.step === 1
        ? "Step 1 (swap 1 — bridge)"
        : "Step 2 (swap 2 — target, after swap 1 succeeds)";
    return [
      heading,
      `  You (staff ${staff(swap.youGive)}) give out your ${swap.youGive?.route || "duty"} (${range(swap.youGive)}) in exchange for ${swap.counterpart?.label || "the other pilot"} (staff ${staff(swap.youReceive)})'s ${swap.youReceive?.route || "duty"} (${range(swap.youReceive)}).`,
      `  Roster: ${swap.roster?.label || "not checked"}`,
      `  Interest: ${chainInterestLabel(swap.interest?.status)}${swap.interest?.conditional ? " (conditional)" : ""}`
    ].join("\n");
  };
  return [
    "CrewSouk — two-swap plan",
    `Your target: ${chain.target?.route || "target"} (${range(chain.target)}, staff ${staff(chain.target)}).`,
    `Your bridge: ${chain.bridge?.route || "bridge"} (${range(chain.bridge)}, staff ${staff(chain.bridge)}).`,
    `Your original duty: ${chain.original?.route || "your duty"} (${range(chain.original)}, staff ${staff(chain.original)}).`,
    "",
    step(chain.swaps?.[0]),
    "",
    step(chain.swaps?.[1]),
    "",
    `If swap 2 fails, you keep ${chain.bridge?.route || "the bridge"}. ${chain.netEffect || ""}`.trim(),
    ...((chain.blockers || []).length
      ? ["", "Open items:", ...(chain.blockers || []).map((blocker: any) => `- ${blocker.message}`)]
      : []),
    "",
    "Discovery only. Each swap is a separate bilateral exchange on the company platform."
  ].join("\n");
}

async function chainCopyToClipboard(text: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function ChainRopes({ chain }: { chain: any }) {
  const bridge = chain.bridge || {};
  const target = chain.target || {};
  const original = chain.original || {};
  const p1 = chain.swaps?.[0]?.counterpart || {};
  const p2 = chain.swaps?.[1]?.counterpart || {};
  const id = `port-${String(chain.chainId || chain.id || "chain").replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <div className="chains-port-ropes">
      <svg viewBox="0 0 640 420" className="chains-port-ropes-svg" aria-hidden="true">
        <path id={`${id}-r1`} className="chains-port-rope chains-port-rope--bridge" d="M 505 92 C 400 92 300 140 150 210" />
        <path className="chains-port-rope chains-port-rope--bridge chains-port-rope--strand" d="M 505 104 C 402 108 305 156 154 220" />
        <path id={`${id}-r2`} className="chains-port-rope chains-port-rope--target" d="M 150 210 C 300 270 400 328 505 328" />
        <path className="chains-port-rope chains-port-rope--target chains-port-rope--strand" d="M 154 220 C 305 282 402 340 505 340" />
        <g className="chains-port-token chains-port-token--bridge">
          <circle r="15" />
          <text textAnchor="middle" dominantBaseline="central">{chainRouteTag(bridge)}</text>
          <animateMotion dur="7s" repeatCount="indefinite" keyPoints="0;1" keyTimes="0;1" calcMode="linear"><mpath href={`#${id}-r1`} /></animateMotion>
        </g>
        <g className="chains-port-token chains-port-token--outgoing">
          <circle r="14" />
          <text textAnchor="middle" dominantBaseline="central">{chainRouteTag(original)}</text>
          <animateMotion dur="7s" begin="1.6s" repeatCount="indefinite" keyPoints="1;0" keyTimes="0;1" calcMode="linear"><mpath href={`#${id}-r1`} /></animateMotion>
        </g>
        <g className="chains-port-token chains-port-token--target">
          <circle r="15" />
          <text textAnchor="middle" dominantBaseline="central">{chainRouteTag(target)}</text>
          <animateMotion dur="7s" begin="0.8s" repeatCount="indefinite" keyPoints="1;0" keyTimes="0;1" calcMode="linear"><mpath href={`#${id}-r2`} /></animateMotion>
        </g>
        <g className="chains-port-token chains-port-token--handoff">
          <circle r="12" />
          <text textAnchor="middle" dominantBaseline="central">{chainRouteTag(bridge)}</text>
          <animateMotion dur="7s" begin="3.5s" repeatCount="indefinite" keyPoints="0;1" keyTimes="0;1" calcMode="linear"><mpath href={`#${id}-r2`} /></animateMotion>
        </g>
        <g className="chains-port-anchor chains-port-anchor--you"><circle cx="150" cy="210" r="34" /><text x="150" y="210" textAnchor="middle" dominantBaseline="central">YOU</text></g>
        <g className="chains-port-anchor chains-port-anchor--p1"><circle cx="505" cy="92" r="26" /><text x="505" y="92" textAnchor="middle" dominantBaseline="central">P1</text></g>
        <g className="chains-port-anchor chains-port-anchor--p2"><circle cx="505" cy="328" r="26" /><text x="505" y="328" textAnchor="middle" dominantBaseline="central">P2</text></g>
        <text className="chains-port-label chains-port-label--bridge" x="322" y="70" textAnchor="middle">SWAP 1 · {p1.label || "bridge pilot"}</text>
        <text className="chains-port-label chains-port-label--target" x="322" y="382" textAnchor="middle">SWAP 2 · {p2.label || "target pilot"}</text>
      </svg>
    </div>
  );
}

function ChainStep({ swap }: { swap: any }) {
  if (!swap) return null;
  const bridge = swap.kind === "bridge";
  const accent = bridge ? "#c8a45c" : "#2f93a4";
  const giveStaff = swap.youGive?.staffNumber || "—";
  const getStaff = swap.youReceive?.staffNumber || swap.counterpart?.staffNumber || "—";
  return (
    <div className="rounded-2xl border border-black/10 bg-white/45 p-3 dark:border-white/10 dark:bg-white/[0.05]">
      <div className="flex items-center gap-2">
        <span className="grid size-7 shrink-0 place-items-center rounded-full border text-xs font-bold" style={{ borderColor: accent, color: accent }}>{swap.step}</span>
        <p className="text-xs font-bold text-neutral-900 dark:text-white">
          Swap {swap.step} · you ↔ {swap.counterpart?.label || "pilot"}{swap.interest?.conditional ? " (conditional)" : ""}
        </p>
      </div>
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_1fr] sm:items-stretch">
        <div className="chainsv-duty-panel">
          <span className="text-[9px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">You give</span>
          <div className="flex flex-wrap items-baseline gap-1.5">
            <strong className="text-base text-neutral-900 dark:text-white">{swap.youGive?.route || "Duty"}</strong>
            <span className="chainsv-route-tag">{chainRouteTag(swap.youGive)}</span>
          </div>
          <span className="text-[11px] text-neutral-500 dark:text-neutral-400">{chainRange(swap.youGive)}{swap.youGive?.dutyCode ? ` · ${swap.youGive.dutyCode}` : ""}</span>
          <span className="chainsv-staff-chip">Staff {giveStaff}</span>
        </div>
        <div className="chainsv-swap-node" aria-hidden="true">⇄</div>
        <div className="chainsv-duty-panel">
          <span className="text-[9px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">You get</span>
          <div className="flex flex-wrap items-baseline gap-1.5">
            <strong className="text-base text-neutral-900 dark:text-white">{swap.youReceive?.route || "Duty"}</strong>
            <span className="chainsv-route-tag">{chainRouteTag(swap.youReceive)}</span>
            {bridge && <span className="text-[9px] font-bold uppercase tracking-wider text-[#8a6a1f] dark:text-[#e7c77c]">bridge</span>}
          </div>
          <span className="text-[11px] text-neutral-500 dark:text-neutral-400">{chainRange(swap.youReceive)}{swap.youReceive?.dutyCode ? ` · ${swap.youReceive.dutyCode}` : ""}</span>
          <span className="chainsv-staff-chip">Staff {getStaff}</span>
        </div>
      </div>
      <p className="mt-2 text-[11px] leading-snug text-neutral-600 dark:text-neutral-300">
        {swap.counterpart?.label}: {chainPreferenceLabel(swap.preference?.status).toLowerCase()} · {swap.roster?.label || "roster not checked"} · Interest: {chainInterestLabel(swap.interest?.status)}
      </p>
    </div>
  );
}

function ChainPlanCard({ chain, index, onAsk, onCopy, onDismiss, onProgress }: { chain: any; index: number; onAsk: (step: number) => void; onCopy: () => void; onDismiss: () => void; onProgress: (step: number, status: string) => void }) {
  const title =
    chain.planPhase === "swap1_completed"
      ? "Swap 1 complete — you hold the bridge"
      : chain.planPhase === "blocked"
        ? "Swap 2 blocked — swap 1 stands"
        : chain.state === "contactable_lead"
          ? "Ready two-swap plan"
          : chain.state === "needs_data_correction"
            ? "Needs data correction"
            : "Two swaps, ready to ask";
  const score =
    chain.planPhase === "swap1_completed"
      ? "Swap 1 reported"
      : chain.state === "contactable_lead"
        ? "Both interested"
        : chain.state === "needs_pilot_confirmation"
          ? "Waiting"
          : "Ask both pilots";
  const s1 = chain.swaps?.[0];
  const s2 = chain.swaps?.[1];
  const canAsk1 = s1 && !["interested", "requested", "declined"].includes(s1.interest?.status);
  const canAsk2 = s2 && !["interested", "requested", "declined"].includes(s2.interest?.status);
  return (
    <div className="relative">
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Remove this plan"
        className="absolute -right-2 -top-2 z-10 grid size-8 place-items-center rounded-full border border-red-400/60 bg-red-500 text-white shadow-lg transition hover:bg-red-400"
      >
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
      <GlassCard className="flex flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-neutral-500 dark:text-neutral-400">PLAN {String(index + 1).padStart(2, "0")}</p>
            <p className="text-lg font-bold tracking-tight text-neutral-900 dark:text-white">{title}</p>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{chain.dateMode === "same" ? "Same-date swaps" : "Nearby swaps (±1 day each)"} · target {chainRange(chain.target)}</p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-2">
            <span className="rounded-full bg-neutral-900/5 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-neutral-600 dark:bg-white/10 dark:text-neutral-300">{score}</span>
            <GlassButton size="sm" onClick={onCopy}>Copy plan</GlassButton>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl border border-black/10 bg-white/55 p-2.5 dark:border-white/10 dark:bg-white/[0.05]">
            <span className="block text-[9px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">Your target</span>
            <strong className="block text-base text-neutral-900 dark:text-white">{chain.target?.route || "—"}</strong>
            <span className="text-[11px] text-neutral-500 dark:text-neutral-400">{chainRange(chain.target)}</span>
          </div>
          <div className="rounded-xl border border-black/10 bg-white/55 p-2.5 dark:border-white/10 dark:bg-white/[0.05]">
            <span className="block text-[9px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">Your bridge</span>
            <strong className="block text-base text-neutral-900 dark:text-white">{chain.bridge?.route || "—"}</strong>
            <span className="text-[11px] text-neutral-500 dark:text-neutral-400">{chainRange(chain.bridge)}</span>
          </div>
        </div>
        <ChainRopes chain={chain} />
        <ChainsWorldMap chain={chain} />
        <ChainStep swap={s1} />
        <ChainStep swap={s2} />
        <p className="rounded-xl border border-black/10 border-l-2 border-l-[#c8a45c] bg-white/45 px-3 py-2 text-xs font-semibold text-neutral-700 dark:border-white/10 dark:border-l-[#e7c77c] dark:bg-white/[0.05] dark:text-neutral-200">
          If swap 2 fails, you keep {chain.bridge?.route || "the bridge"}. {chain.netEffect || ""}
        </p>
        {(chain.blockers || []).length > 0 && (
          <div className="grid gap-1.5">
            {(chain.blockers || []).map((blocker: any, index: number) => (
              <p key={`${blocker.type}-${index}`} className="rounded-lg border-l-2 border-[#c8a45c] bg-white/50 px-2.5 py-1.5 text-[11px] leading-snug text-neutral-700 dark:border-l-[#e7c77c] dark:bg-white/[0.05] dark:text-neutral-300">
                {blocker.message}
              </p>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {canAsk1 && (
            <GlassButton
              size="sm"
              onClick={() => onAsk(1)}
              disabled={s1.counterpart?.staffKnown === false}
              title={s1.counterpart?.staffKnown === false ? "Find the staff number in the company app before asking." : undefined}
            >
              {s1.counterpart?.staffKnown === false
                ? "Find staff number on the company app"
                : `Ask ${s1.counterpart?.label || "bridge pilot"}`}
            </GlassButton>
          )}
          {canAsk2 && (
            <GlassButton
              size="sm"
              onClick={() => onAsk(2)}
              disabled={s2?.counterpart?.staffKnown === false}
              title={s2?.counterpart?.staffKnown === false ? "Find the staff number in the company app before asking." : undefined}
            >
              {s2?.counterpart?.staffKnown === false
                ? "Find staff number on the company app"
                : `Ask ${s2?.counterpart?.label || "target pilot"}`}
            </GlassButton>
          )}
          {chain.planId && chain.planPhase === "swap1_submitted" && <GlassButton size="sm" onClick={() => onProgress(1, "completed")}>Record swap 1 completed</GlassButton>}
          {chain.planId && chain.planPhase === "swap1_completed" && (
            <>
              {chain.progress?.swap2?.status !== "submitted" && <GlassButton size="sm" onClick={() => onProgress(2, "submitted")}>Record swap 2 submitted</GlassButton>}
              <GlassButton size="sm" onClick={() => onProgress(2, "completed")}>Record swap 2 completed</GlassButton>
              <GlassButton size="sm" onClick={() => onProgress(2, "unavailable")}>Mark swap 2 unavailable</GlassButton>
            </>
          )}
          {chain.planId && !chain.planPhase && <GlassButton size="sm" onClick={() => onProgress(1, "submitted")}>Record swap 1 submitted</GlassButton>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] leading-relaxed text-neutral-500 dark:text-neutral-400">
          <span>Gold = swap 1 · teal = swap 2</span>
          <span>Discovery only. Two separate bilateral swaps; CrewSouk cannot approve either or undo swap 1.</span>
        </div>
      </GlassCard>
    </div>
  );
}

function ChainsEmpty({ searched, mode, reason }: { searched: boolean; mode: "nearby" | "same"; reason?: string }) {
  return (
    <div className="flex flex-col items-center rounded-[26px] border border-dashed border-[#c8a45c]/40 bg-white/55 px-6 py-10 text-center shadow-sm dark:bg-white/[0.05]">
      <div className="chainsv-empty-orbit" aria-hidden="true"><span /><span /><span /></div>
      <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-neutral-500 dark:text-neutral-400">
        {searched ? "No bridge plan found" : "Your search"}
      </p>
      <h3 className="mt-1 text-2xl font-semibold tracking-tight text-neutral-900 dark:text-white">
        {searched ? `No ${mode === "same" ? "same-date" : "nearby-date"} chains for this search` : "Anchor a chain on your duty"}
      </h3>
      <p className="mt-2 max-w-[34rem] text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
        {searched
          ? reason ||
            `Try another duty, widen the route or type request, or tick Open to anything. ${mode === "same" ? "Same-date mode requires exact start and end dates." : "Nearby mode allows start and end dates to differ by at most one day across the three duties."}`
          : "Pick the duty you are willing to give and the target you want. We find a bridge duty you can acquire first, then trade it for your target in a second swap."}
      </p>
    </div>
  );
}

function chainGiveDutyEligible(duty: CalendarDuty) {
  return Boolean(
    duty.selected &&
      !duty.archived &&
      duty.category === "flight" &&
      duty.startDate &&
      duty.endDate &&
      duty.startDate <= duty.endDate &&
      (duty.route || duty.dutyCode)
  );
}

function ChainsView({ demo }: { demo: boolean }) {
  const notify = useContext(ToastContext);
  const [duties, setDuties] = useState<CalendarDuty[]>([]);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [loading, setLoading] = useState(!demo);
  const [open, setOpen] = useState(true);
  const [autoUnchecked, setAutoUnchecked] = useState(false);
  const [route, setRoute] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [mode, setMode] = useState<"nearby" | "same">("nearby");
  const [type, setType] = useState("");
  const [searching, setSearching] = useState(false);
  const [response, setResponse] = useState<ChainsResponse | null>(null);
  const [error, setError] = useState("");
  const [freeze, setFreeze] = useState<{ active?: boolean; startAt?: string } | null>(null);
  const selectedTouchedRef = useRef(false);
  const searchScrollRef = useRef(false);
  const firstPlanRef = useRef<HTMLDivElement | null>(null);
  const noResultsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (demo) {
      const list = aggregateRosterDuties([DEMO_ROSTER])
        .filter((duty) => duty.route || duty.dutyCode)
        .slice(0, 6);
      setDuties(list);
      setSelectedIds(list.map((duty) => Number(duty.id)));
      setLoading(false);
      return;
    }
    let alive = true;
    const load = () =>
      api<{ rosters: Roster[] }>("/api/my-roster")
        .then((data) => {
          if (!alive) return;
          const list = aggregateRosterDuties(data.rosters || [])
            .filter(chainGiveDutyEligible)
            .sort(
              (a, b) =>
                String(a.startDate || "").localeCompare(String(b.startDate || "")) ||
                Number(a.id) - Number(b.id)
            );
          setDuties(list);
          const known = new Set(list.map((duty) => Number(duty.id)));
          setSelectedIds((prev) =>
            selectedTouchedRef.current ? prev.filter((id) => known.has(id)) : [...known]
          );
        })
        .catch(() => {})
        .finally(() => {
          if (alive) setLoading(false);
        });
    void load();
    const refresh = () => {
      if (!document.hidden) void load();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      alive = false;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [demo]);

  useEffect(() => {
    if (demo) return;
    let alive = true;
    api<{ freeze?: { active?: boolean; startAt?: string } }>("/api/freeze")
      .then((data) => {
        if (alive) setFreeze(data.freeze || null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [demo]);

  useEffect(() => {
    if (freeze?.active) setMode("same");
  }, [freeze]);

  const goal = () => ({
    open,
    routes: route ? [route] : [],
    types: type ? [type] : [],
    dates:
      from && to
        ? [{ start: from, end: to }]
        : from
          ? [{ start: from, end: from }]
          : to
            ? [{ start: to, end: to }]
            : []
  });

  const run = async (shouldScroll = true) => {
    if (!selectedIds.length) {
      notify("Select at least one duty.");
      return;
    }
    setSearching(true);
    setError("");
    try {
      const data = await api<ChainsResponse>("/api/chains", {
        method: "POST",
        body: { dutyIds: selectedIds, goal: goal(), mode }
      });
      if (shouldScroll) searchScrollRef.current = true;
      setResponse(data);
    } catch (error) {
      searchScrollRef.current = false;
      const failure = error as Error & { status?: number };
      if (failure?.message === "subscription_required" || failure?.status === 402) {
        setError("Chains are a membership feature. Activate CrewSouk in Settings to explore two-swap plans.");
      } else {
        setError("Could not search chains. Try again.");
      }
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    if (!searchScrollRef.current || searching || !response) return;
    searchScrollRef.current = false;
    const hasPlans = (response.results?.length || 0) + (response.pending?.length || 0) > 0;
    const target = hasPlans ? firstPlanRef.current : noResultsRef.current;
    if (!target) return;
    const timer = window.setTimeout(() => {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [response, searching]);

  const ensurePlan = async (chain: any): Promise<number | null> => {
    if (chain.planId) return Number(chain.planId);
    try {
      const data = await api<{ plan?: { id?: number } }>("/api/chains/plans", {
        method: "POST",
        body: { chainId: chain.chainId, fingerprint: chain.fingerprint, mode, dutyIds: selectedIds, goal: goal() }
      });
      return data?.plan?.id ? Number(data.plan.id) : null;
    } catch {
      return null;
    }
  };

  const ask = async (chain: any, step: number) => {
    try {
      await ensurePlan(chain);
      await api("/api/chains/request-confirmation", {
        method: "POST",
        body: { chainId: chain.chainId, fingerprint: chain.fingerprint, role: step === 1 ? "C" : "B", dutyIds: selectedIds, goal: goal(), mode }
      });
      notify(step === 2 ? "Asked the target pilot — conditional on you getting the bridge first." : "Asked the bridge pilot about swap 1.");
      await run(false);
    } catch (error) {
      const code = (error as Error)?.message || "";
      if (code === "pilot_not_registered") {
        notify("This pilot isn't on the platform yet. Invite him?");
      } else if (code === "in_app_unavailable") {
        notify("This pilot can't receive CrewSouk alerts yet.");
      } else if (code === "chain_changed") {
        notify("This plan changed. Run the search again.");
      } else if (code === "not_actionable") {
        notify("This plan can't be requested right now.");
      } else if (code === "already_answered") {
        notify("This pilot has already answered.");
      } else {
        notify("Could not send the request.");
      }
    }
  };

  const copy = async (chain: any) => {
    const ok = await chainCopyToClipboard(chainCopyText(chain));
    notify(ok ? "Plan copied — paste it into your notes." : "Could not copy. Select the plan text manually.");
  };

  const dismiss = async (chain: any) => {
    if (chain.planId) {
      try {
        await api(`/api/chains/plans/${chain.planId}`, { method: "DELETE" });
      } catch {
        // remove locally anyway
      }
    }
    setResponse((prev) =>
      prev
        ? {
            ...prev,
            results: (prev.results || []).filter((item) => item.id !== chain.id),
            pending: (prev.pending || []).filter((item) => item.id !== chain.id)
          }
        : prev
    );
    notify("Removed.");
  };

  const progress = async (chain: any, step: number, status: string) => {
    const planId = await ensurePlan(chain);
    if (!planId) {
      notify("Could not record progress.");
      return;
    }
    try {
      await api(`/api/chains/plans/${planId}/progress`, {
        method: "POST",
        body: { step, status, source: "pilot_reported" }
      });
      notify(status === "completed" ? `Swap ${step} recorded as completed.` : status === "submitted" ? `Swap ${step} recorded as submitted.` : "Swap 2 marked unavailable.");
      await run(false);
    } catch {
      notify("Could not record progress.");
    }
  };

  const plans = response ? [...(response.results || []), ...(response.pending || [])] : [];

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-neutral-500 dark:text-neutral-400">Two bilateral swaps</p>
          <h2 className="text-3xl font-bold tracking-tight text-neutral-900 dark:text-white">Chains</h2>
        </div>
      </div>

      <GlassCard className="flex flex-col gap-4 p-5">
        <div>
          <p className="text-sm font-bold text-neutral-900 dark:text-white">What I’ll give</p>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">Pick the duty you hand over. Each search takes exactly one duty off your roster.</p>
        </div>
        {loading ? (
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <div className="chainsv-empty-orbit" aria-hidden="true"><span /><span /><span /></div>
            <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400">Grabbing your duties…</p>
          </div>
        ) : duties.length === 0 ? (
          <p className="text-sm text-neutral-500 dark:text-neutral-400">No selected flight duties yet. Add or select duties in My roster, then come back.</p>
        ) : (
          <div className="grid gap-2">
            {duties.map((duty) => {
              const id = Number(duty.id);
              const checked = selectedIds.includes(id);
              return (
                <label key={id} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 transition ${checked ? "border-[#c8a45c]/60 bg-[#c8a45c]/10" : "border-black/10 bg-white/50 dark:border-white/10 dark:bg-white/[0.04]"}`}>
                  <Checkbox size="sm" label="" theme="light" checked={checked} color="#2f8fa1" onChange={(next) => { selectedTouchedRef.current = true; setSelectedIds((prev) => (next ? [...prev, id] : prev.filter((value) => value !== id))); }} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-bold text-neutral-900 dark:text-white">{duty.route || duty.dutyCode || "Duty"}</span>
                    <span className="text-[11px] text-neutral-500 dark:text-neutral-400">{chainRange(duty)}{duty.dutyCode ? ` · ${duty.dutyCode}` : ""}</span>
                  </span>
                </label>
              );
            })}
          </div>
        )}
        {duties.length > 0 && (
          <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
            {selectedIds.length} dut{selectedIds.length === 1 ? "y" : "ies"} selected
          </p>
        )}

        <div className="border-t border-black/10 pt-3 dark:border-white/10">
          <p className="text-sm font-bold text-neutral-900 dark:text-white">What I want</p>
          <label className={`mt-3 flex items-center justify-between gap-4 rounded-xl border px-3 py-2.5 transition ${open ? "border-[#c8a45c]/45 bg-[#c8a45c]/10" : "border-black/10 bg-white/50 dark:border-white/10 dark:bg-white/[0.04]"} ${autoUnchecked ? "chainsv-open-flash" : ""}`}>
            <span className="min-w-0">
              <span className="block text-xs font-bold text-neutral-900 dark:text-white">Open to anything</span>
              <span className="block text-[11px] text-neutral-500 dark:text-neutral-400">Maximum results — no route or type preference.</span>
            </span>
            <Checkbox size="md" label="" theme="light" checked={open} color="#2f8fa1" onChange={(value) => setOpen(value)} />
          </label>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <FieldLabel>Target destination</FieldLabel>
              <input
                className={inputClass}
                value={route}
                onChange={(event) => {
                  const next = event.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
                  setRoute(next);
                  if (next.length === 3 && open) {
                    setOpen(false);
                    setAutoUnchecked(true);
                    window.setTimeout(() => setAutoUnchecked(false), 480);
                  }
                }}
                placeholder="e.g. HKG"
                maxLength={3}
              />
            </label>
            <label className="flex flex-col gap-1">
              <FieldLabel>Date mode</FieldLabel>
              <select className={`${inputClass} disabled:cursor-not-allowed disabled:opacity-50`} value={mode} disabled={Boolean(freeze?.active)} onChange={(event) => setMode(event.target.value === "same" ? "same" : "nearby")}>
                <option value="nearby">Nearby (±1 day per swap)</option>
                <option value="same">Same exact dates</option>
              </select>
              {freeze?.active && (
                <span className="mt-1 flex justify-center">
                  <span className="inline-flex w-fit rounded-full border border-sky-400/40 bg-sky-500/15 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-sky-700 dark:border-sky-400/30 dark:bg-sky-400/15 dark:text-sky-200">
                    Freeze active — same exact dates
                  </span>
                </span>
              )}
            </label>
            <div className="flex flex-col gap-1 sm:col-span-2">
              <FieldLabel>Target dates</FieldLabel>
              <DateRangeInput
                from={isoToDmy(from)}
                to={isoToDmy(to)}
                onChange={(fromValue, toValue) => {
                  const parsedFrom = parseDmy(fromValue);
                  const parsedTo = parseDmy(toValue);
                  setFrom(parsedFrom.iso || "");
                  setTo(parsedTo.iso || "");
                }}
                label="Target dates"
              />
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {[
              ["EUROPE", "Europe"],
              ["FREIGHTER", "Freighter (DWC)"],
              ["UNITED_STATES", "United States"],
              ["EAST", "East (Asia + Oceania)"]
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => {
                  if (type === value) {
                    setType("");
                    return;
                  }
                  setType(value);
                  if (open) setOpen(false);
                }}
                className={`rounded-full border px-3 py-1.5 text-[11px] font-bold transition disabled:opacity-40 ${type === value ? "border-[#c8a45c] bg-[#c8a45c] text-white" : "border-black/10 bg-white/55 text-neutral-700 hover:border-[#c8a45c]/60 dark:border-white/10 dark:bg-white/[0.06] dark:text-neutral-200"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <GlassButton
            material="tinted"
            className="w-full justify-center bg-[#f3d488] text-[#3d2c00] hover:bg-[#f7e0a6] disabled:opacity-50"
            onClick={() => void run(true)}
            disabled={searching || !selectedIds.length}
          >
            {searching ? "Finding…" : "Find bridge plans"}
          </GlassButton>
          {error && <span className="text-xs font-medium text-red-600 dark:text-red-300">{error}</span>}
        </div>
      </GlassCard>

      {response ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-bold text-neutral-900 dark:text-white">{plans.length} plan{plans.length === 1 ? "" : "s"}</p>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">{response.diagnostics?.reason}</p>
          </div>
          {response.note && <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{response.note}</p>}
          {plans.length ? (
            plans.map((chain, index) => (
              <div key={chain.id} ref={index === 0 ? firstPlanRef : undefined} className="scroll-mt-4">
                <ChainPlanCard
                  chain={chain}
                  index={index}
                  onAsk={(step) => void ask(chain, step)}
                  onCopy={() => void copy(chain)}
                  onDismiss={() => void dismiss(chain)}
                  onProgress={(step, status) => void progress(chain, step, status)}
                />
              </div>
            ))
          ) : (
            <div ref={noResultsRef} className="scroll-mt-4">
              <ChainsEmpty searched mode={response.dateMode === "same" ? "same" : mode} reason={response.diagnostics?.reason} />
            </div>
          )}
        </div>
      ) : (
        <ChainsEmpty searched={false} mode={mode} />
      )}
    </section>
  );
}

function App() {
  const demo = new URLSearchParams(location.search).has("demo");
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [tab, setTab] = useState<string>(() => {
    const hash = location.hash.replace("#", "");
    const normalized = hash === "membership" ? "settings" : hash;
    return ["roster", "chains", "settings", "review", "airlabs"].includes(normalized) ? normalized : "market";
  });
  const [toasts, setToasts] = useState<{ id: number; message: string }[]>([]);
  const [pendingAdminOfferId, setPendingAdminOfferId] = useState<number | null>(null);
  const [marketScrollOfferId, setMarketScrollOfferId] = useState<number | null>(() => {
    const raw = new URLSearchParams(location.search).get("notifOffer");
    const id = Number(raw);
    return Number.isFinite(id) && id > 0 ? id : null;
  });
  const [membershipOpenSignal, setMembershipOpenSignal] = useState(0);
  const [pushPromptOpen, setPushPromptOpen] = useState(false);
  const [pushPromptBusy, setPushPromptBusy] = useState(false);
  const pushPromptCheckedRef = useRef<string | null>(null);
  const openMembershipAd = useCallback(() => {
    setTab("settings");
    history.replaceState(null, "", "#settings");
    setMembershipOpenSignal((value) => value + 1);
  }, []);
  const openMatchOffer = useCallback((offerId: number) => {
    setTab("market");
    history.replaceState(null, "", "#market");
    setMarketScrollOfferId(offerId);
  }, []);
  const clearMarketScrollOffer = useCallback(() => {
    setMarketScrollOfferId(null);
    const url = new URL(location.href);
    if (url.searchParams.has("notifOffer")) {
      url.searchParams.delete("notifOffer");
      history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }, []);
  useEffect(() => {
    const onHash = () => {
      const hash = location.hash.replace("#", "");
      if (hash === "membership") {
        openMembershipAd();
        return;
      }
      if (["market", "roster", "chains", "settings", "review", "airlabs"].includes(hash)) setTab(hash);
    };
    window.addEventListener("hashchange", onHash);
    if (location.hash.replace("#", "") === "membership") openMembershipAd();
    return () => window.removeEventListener("hashchange", onHash);
  }, [openMembershipAd]);

  useEffect(() => {
    const onOpenOffer = (event: Event) => {
      const offerId = Number((event as CustomEvent).detail?.offerId);
      if (!Number.isFinite(offerId) || offerId <= 0) return;
      setTab("market");
      history.replaceState(null, "", "#market");
      setPendingAdminOfferId(offerId);
    };
    window.addEventListener("crewsouk-admin-open-offer", onOpenOffer);
    return () => window.removeEventListener("crewsouk-admin-open-offer", onOpenOffer);
  }, []);
  const notify = useCallback((message: string) => {
    setToasts((prev) => [...prev.slice(-2), { id: Date.now() + Math.random(), message }]);
  }, []);
  const removeToast = useCallback((id: number) => setToasts((prev) => prev.filter((item) => item.id !== id)), []);

  const reloadSession = useCallback(async () => {
    try {
      const data = await api<Session>("/api/session");
      csrfToken = data.csrfToken || null;
      setSession(data);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reloadSession();
  }, [reloadSession]);

  useEffect(() => {
    const handler = () => {
      void reloadSession();
    };
    window.addEventListener("session-expired", handler);
    return () => window.removeEventListener("session-expired", handler);
  }, [reloadSession]);

  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void reloadSession();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [reloadSession]);

  useEffect(() => {
    if (demo || APP_BUILD_ID === "dev") return;
    let disposed = false;
    let busy = false;
    const checkForUpdate = async () => {
      if (disposed || busy) return;
      busy = true;
      try {
        const response = await fetch(`/version.json?t=${Date.now()}`, {
          cache: "no-store",
          credentials: "same-origin"
        });
        if (!response.ok) return;
        const data = await response.json().catch(() => null);
        const latest = String(data?.version || "");
        if (!latest) return;
        if (latest === APP_BUILD_ID) {
          try {
            for (let index = sessionStorage.length - 1; index >= 0; index -= 1) {
              const key = sessionStorage.key(index);
              if (key?.startsWith("crewsouk_update_")) sessionStorage.removeItem(key);
            }
          } catch {
            // ignore
          }
          return;
        }
        const reloadKey = `crewsouk_update_${latest}`;
        try {
          if (sessionStorage.getItem(reloadKey)) return;
          sessionStorage.setItem(reloadKey, "1");
        } catch {
          // ignore
        }
        window.location.reload();
      } catch {
        // offline or transient error; try again on the next return
      } finally {
        busy = false;
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void checkForUpdate();
    };
    const onFocus = () => void checkForUpdate();
    const onPageShow = () => void checkForUpdate();
    window.addEventListener("focus", onFocus);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const active = document.activeElement as HTMLElement | null;
      const typing = Boolean(
        active &&
          (active.tagName === "INPUT" ||
            active.tagName === "TEXTAREA" ||
            active.tagName === "SELECT" ||
            active.isContentEditable)
      );
      if (typing || document.querySelector('[role="dialog"]')) return;
      void checkForUpdate();
    }, 5 * 60_000);
    void checkForUpdate();
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [demo]);

  useEffect(() => {
    if (demo || loading || !session?.user?.pushPromptPending) return;
    const key = `${session.user.id || session.user.username || "user"}`;
    if (pushPromptCheckedRef.current === key) return;
    pushPromptCheckedRef.current = key;
    let alive = true;
    const markPrompted = async () => {
      await api("/api/push/prompt-seen", { method: "POST", body: {} }).catch(() => {});
      if (alive) {
        setSession((prev) =>
          prev && prev.user ? { ...prev, user: { ...prev.user, pushPromptPending: false } } : prev
        );
      }
    };
    const check = async () => {
      try {
        if (
          typeof Notification === "undefined" ||
          !("serviceWorker" in navigator) ||
          !("PushManager" in window) ||
          Notification.permission === "denied"
        ) {
          await markPrompted();
          return;
        }
        const info = await api<PushInfo>("/api/push/config").catch(() => null);
        if (!info?.enabled || !info.publicKey) {
          await markPrompted();
          return;
        }
        if (Notification.permission === "granted") {
          await enablePushForDevice();
          await markPrompted();
          return;
        }
        if (alive) setPushPromptOpen(true);
      } catch {
        if (alive) setPushPromptOpen(false);
      }
    };
    void check();
    return () => {
      alive = false;
    };
  }, [demo, loading, session?.user?.id, session?.user?.username, session?.user?.pushPromptPending]);

  const finishPushPrompt = async (enable: boolean) => {
    setPushPromptBusy(true);
    try {
      if (enable) await enablePushForDevice();
      const enabled = enable && typeof Notification !== "undefined" && Notification.permission === "granted";
      if (enable && !enabled) notify("Notifications were not enabled. You can turn them on in Settings.");
      await api("/api/push/prompt-seen", { method: "POST", body: {} }).catch(() => {});
      setSession((prev) =>
        prev && prev.user ? { ...prev, user: { ...prev.user, pushPromptPending: false } } : prev
      );
    } finally {
      setPushPromptBusy(false);
      setPushPromptOpen(false);
    }
  };

  const user = demo ? { displayName: "Demo crew" } : session?.user || null;
  const account = demo ? ({ referralId: "ABCD2345", verified: true } as SettingsAccount) : session?.account || null;
  const isAdmin = !demo && session?.user?.role === "admin";
  const tabs = isAdmin ? [...TABS, ...ADMIN_TABS] : TABS;
  const activeTab = !isAdmin && ["review", "airlabs"].includes(tab) ? "market" : tab;

  useEffect(() => {
    if (!user) return;
    const params = new URLSearchParams(location.search);
    if (params.get("checkout") !== "success") return;
    params.delete("checkout");
    const query = params.toString();
    history.replaceState(null, "", `${location.pathname}${query ? `?${query}` : ""}#settings`);
    setTab("settings");
    let alive = true;
    api<{ billing: BillingInfo }>("/api/billing/refresh", { method: "POST", body: {} })
      .then((data) => {
        if (!alive) return;
        if (data?.billing) setSession((prev) => (prev ? { ...prev, billing: data.billing } : prev));
        notify("Membership active. Welcome back inside.");
      })
      .catch(() => {
        if (alive) notify("Payment received. If access is still locked, refresh it in Settings.");
      });
    return () => {
      alive = false;
    };
  }, [user, notify]);

  if (!demo && !loading && !user) {
    return (
      <ToastContext.Provider value={notify}>
        <AuthView onAuthenticated={reloadSession} initialError={error ? "Couldn’t reach the API. Check your connection and try again." : ""} />
        <Toasts items={toasts} onDone={removeToast} />
      </ToastContext.Provider>
    );
  }

  return (
    <ToastContext.Provider value={notify}>
      <div className="app-bg min-h-dvh">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
          <InstallBanner />
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <img src="/brand/crewsouk-logo-transparent.png" alt="CrewSouk" className="size-10 object-contain" />
              <div className="text-base font-extrabold leading-[1.02] tracking-tight text-neutral-900 dark:text-white">
                <div>Crew</div>
                <div>Souk</div>
              </div>
            </div>
            <HeaderControls user={user as User} account={account} demo={demo} onOpenMembership={openMembershipAd} onOpenMatchOffer={openMatchOffer} />
          </header>

          <div className="-mx-2 flex justify-center sm:mx-0">
            <GlassTabs
              aria-label="Sections"
              value={activeTab}
              onValueChange={(value) => {
                setTab(value);
                history.replaceState(null, "", `#${value}`);
              }}
              options={tabs}
              size="lg"
              className="crewsouk-tabs !w-fit max-sm:!w-full !max-w-[calc(100vw-1rem)] !border !border-black/10 !bg-white/45 shadow-sm backdrop-blur-xl dark:!border-white/15 dark:!bg-neutral-900/45"
              highlightClassName="bg-white shadow-[0_2px_12px_rgba(10,40,54,0.14)] dark:bg-neutral-700"
            />
          </div>

          {demo && <div className="text-center text-xs font-medium text-neutral-500 dark:text-neutral-400">Design preview — sample data</div>}

          {loading && !demo ? (
            <MarketLoadingCard />
          ) : activeTab === "market" ? (
            <MarketView
              demo={demo}
              isAdmin={isAdmin}
              initialFreeze={session?.freeze ?? null}
              onOpenMembership={openMembershipAd}
              scrollToOfferId={marketScrollOfferId}
              onScrollToOfferHandled={clearMarketScrollOffer}
              pendingAdminOfferId={pendingAdminOfferId}
              onPendingAdminOfferHandled={() => setPendingAdminOfferId(null)}
              onOpenRoster={() => { setTab("roster"); history.replaceState(null, "", "#roster"); }}
            />
          ) : activeTab === "roster" ? (
            <RosterView demo={demo} />
          ) : activeTab === "chains" ? (
            <ChainsView />
          ) : activeTab === "settings" ? (
            <SettingsView
              demo={demo}
              session={session}
              openBillingSignal={membershipOpenSignal}
              onOpenBillingSignalHandled={() => setMembershipOpenSignal(0)}
            />
          ) : null}

          {isAdmin && activeTab === "review" && <AdminEmbed view="review" />}
          {isAdmin && activeTab === "airlabs" && <AdminEmbed view="airlabs" />}

          <footer className="pt-4 text-center text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-500">
            Matches are informational only. CrewSouk never approves a swap or assesses legality, rest, qualification, or airline approval.
          </footer>
        </div>
        <Toasts items={toasts} onDone={removeToast} />
        {pushPromptOpen && (
          <FirstLoginNotificationsModal
            onEnable={() => void finishPushPrompt(true)}
            onSkip={() => void finishPushPrompt(false)}
            busy={pushPromptBusy}
          />
        )}
      </div>
    </ToastContext.Provider>
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(<App />);
