export const ULR_AIRPORTS = new Set([
  "SEA",
  "SFO",
  "LAX",
  "DFW",
  "IAH",
  "IAD",
  "JFK",
  "MCO",
  "FLL",
  "ORD",
  "BOS",
  "YYZ",
  "YUL",
  "EWR",
  "MIA",
  "GIG",
  "EZE",
  "GRU",
  "PTY",
  "MEL",
  "BNE",
  "SYD",
  "ADL",
  "AKL",
  "WSI"
]);

export function isUlorRoute(codes = []) {
  return Array.isArray(codes) && codes.some((code) => ULR_AIRPORTS.has(String(code).toUpperCase()));
}
