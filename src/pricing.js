import countryToCurrency from "country-to-currency";

import { config } from "./config.js";

const FX_URL = "https://open.er-api.com/v6/latest/EUR";
const GEO_URL = "https://ipwho.is/";
const FX_TTL_MS = 6 * 60 * 60 * 1000;
const GEO_TTL_MS = 24 * 60 * 60 * 1000;
const GEO_CACHE_MAX = 5000;
const GEO_TIMEOUT_MS = 2500;
const FX_TIMEOUT_MS = 4000;

const COUNTRY_HEADERS = ["cf-ipcountry", "x-vercel-ip-country", "x-country-code", "x-geo-country"];

// Currencies Polar accepts as a presentment / price currency (API 2026-10).
const POLAR_CURRENCIES = new Set([
  "AED", "ALL", "AMD", "AOA", "ARS", "AUD", "AWG", "AZN", "BAM", "BBD", "BDT", "BIF", "BMD", "BND", "BOB",
  "BRL", "BSD", "BWP", "BZD", "CAD", "CDF", "CHF", "CLP", "CNY", "COP", "CRC", "CVE", "CZK", "DJF", "DKK",
  "DOP", "DZD", "EGP", "ETB", "EUR", "FJD", "FKP", "GBP", "GEL", "GIP", "GMD", "GNF", "GTQ", "GYD", "HKD",
  "HNL", "HTG", "HUF", "IDR", "ILS", "INR", "ISK", "JMD", "JPY", "KES", "KGS", "KHR", "KMF", "KRW", "KYD",
  "KZT", "LAK", "LKR", "LRD", "LSL", "MAD", "MDL", "MGA", "MKD", "MNT", "MOP", "MUR", "MVR", "MWK", "MXN",
  "MYR", "MZN", "NAD", "NGN", "NIO", "NOK", "NPR", "NZD", "PAB", "PEN", "PGK", "PHP", "PKR", "PLN", "PYG",
  "QAR", "RON", "RSD", "RWF", "SAR", "SBD", "SCR", "SEK", "SGD", "SHP", "SOS", "SRD", "SZL", "THB", "TJS",
  "TOP", "TRY", "TTD", "TWD", "TZS", "UAH", "UGX", "USD", "UYU", "UZS", "VND", "VUV", "WST", "XAF", "XCD",
  "XCG", "XOF", "XPF", "YER", "ZAR", "ZMW"
]);

// Used only if the exchange-rate API is unreachable. Approximate, and refreshed
// from the API whenever it responds.
const FALLBACK_RATES = {
  EUR: 1,
  AED: 4.02,
  USD: 1.08,
  GBP: 0.85,
  INR: 90.9,
  PKR: 301,
  AUD: 1.64,
  CAD: 1.47,
  ZAR: 19.8,
  PHP: 61.5,
  EGP: 52.5,
  LKR: 318,
  BDT: 128,
  NPR: 145,
  IDR: 17000,
  MYR: 4.8,
  SGD: 1.45,
  THB: 37.5,
  JPY: 163,
  KRW: 1460,
  CNY: 7.8,
  TRY: 37,
  BRL: 5.9,
  MXN: 19.5,
  NZD: 1.78
};

let fxCache = { at: 0, rates: null };
let fxInflight = null;
const geoCache = new Map();

function roundCurrency(value) {
  if (!Number.isFinite(value)) return 0;
  return Number(value.toFixed(4));
}

async function getRates() {
  if (fxCache.rates && Date.now() - fxCache.at < FX_TTL_MS) return fxCache.rates;
  if (fxInflight) return fxInflight;
  fxInflight = (async () => {
    try {
      const response = await fetch(FX_URL, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(FX_TIMEOUT_MS)
      });
      const payload = await response.json();
      if (payload?.result === "success" && payload?.rates) {
        fxCache = { at: Date.now(), rates: payload.rates };
        return fxCache.rates;
      }
    } catch {
      // fall back below
    }
    return fxCache.rates || FALLBACK_RATES;
  })().finally(() => {
    fxInflight = null;
  });
  return fxInflight;
}

function isPrivateIp(ip) {
  if (!ip) return true;
  if (ip === "::1" || ip === "127.0.0.1") return true;
  if (/^10\./.test(ip) || /^127\./.test(ip) || /^0\./.test(ip)) return true;
  if (/^192\.168\./.test(ip)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return true;
  if (/^169\.254\./.test(ip)) return true;
  if (/^(fc|fd|fe8|fe9|fea|feb)/i.test(ip)) return true;
  return false;
}

function clientIp(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const real = String(req.headers["x-real-ip"] || "").trim();
  const edge = String(req.headers["x-crewsouk-client-ip"] || "").trim();
  return forwarded || edge || real || String(req.ip || "");
}

async function countryForRequest(req) {
  for (const header of COUNTRY_HEADERS) {
    const value = String(req.headers[header] || "").trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(value) && value !== "XX" && value !== "T1") return value;
  }
  const ip = clientIp(req);
  if (!ip || isPrivateIp(ip)) return null;
  const cached = geoCache.get(ip);
  if (cached && Date.now() - cached.at < GEO_TTL_MS) return cached.country;
  try {
    const response = await fetch(`${GEO_URL}${encodeURIComponent(ip)}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(GEO_TIMEOUT_MS)
    });
    const payload = await response.json();
    const code = String(payload?.country_code || "").toUpperCase();
    const country = payload?.success && /^[A-Z]{2}$/.test(code) ? code : null;
    if (geoCache.size >= GEO_CACHE_MAX) {
      const oldest = geoCache.keys().next().value;
      if (oldest) geoCache.delete(oldest);
    }
    geoCache.set(ip, { at: Date.now(), country });
    return country;
  } catch {
    return null;
  }
}

/** Amount in the currency's smallest unit, as Polar expects it. */
export function toMinorUnits(amount, currency) {
  let digits = 2;
  try {
    digits = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits;
  } catch {
    digits = 2;
  }
  return Math.max(1, Math.round(Number(amount || 0) * 10 ** digits));
}

/** The local display price for a request, converted from the AED base amount. */
export async function localPrice(req, interval = "month") {
  const billingInterval = interval === "year" ? "year" : "month";
  const country = await countryForRequest(req);
  // AED is the product's default presentment currency.
  const resolved = (country && countryToCurrency[country]) || "AED";
  const currency = POLAR_CURRENCIES.has(resolved) ? resolved : "AED";
  const aed =
    (billingInterval === "year"
      ? config.billingPriceYearlyAedCents
      : config.billingPriceMonthlyAedCents) / 100;
  if (currency === "AED") {
    return {
      currency: "AED",
      amount: aed,
      country,
      interval: billingInterval,
      baseCurrency: "AED",
      baseAmount: aed
    };
  }
  const rates = await getRates();
  const aedRate = Number(rates?.AED);
  const rate = Number(rates?.[currency]);
  if (!Number.isFinite(rate) || !Number.isFinite(aedRate) || rate <= 0 || aedRate <= 0) {
    return {
      currency: "AED",
      amount: aed,
      country,
      interval: billingInterval,
      baseCurrency: "AED",
      baseAmount: aed
    };
  }
  return {
    currency,
    amount: roundCurrency((aed * rate) / aedRate),
    country,
    interval: billingInterval,
    baseCurrency: "AED",
    baseAmount: aed
  };
}

/** Adds a `pricing` object to a serialized billing payload for this request. */
export async function withPricing(billing, req) {
  if (!billing) return billing;
  try {
    const [month, year] = await Promise.all([
      localPrice(req, "month"),
      localPrice(req, "year")
    ]);
    return {
      ...billing,
      pricing: month,
      pricingByInterval: { month, year },
      prices: {
        ...(billing.prices || {}),
        aed: month.baseAmount,
        monthlyAed: month.baseAmount,
        yearlyAed: year.baseAmount
      }
    };
  } catch {
    return billing;
  }
}
