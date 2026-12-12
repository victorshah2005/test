/** Small display formatters shared by the UI. */

/** Time-warp factor: 200×, 50k×, 2.0M×. */
export const formatSpeed = (x) =>
  x < 1000 ? Math.round(x) + "×" : x < 1e6 ? Math.round(x / 1000) + "k×" : (x / 1e6).toFixed(1) + "M×";

/** Elapsed simulated time. */
export function formatElapsed(s) {
  if (s < 120) return "+" + Math.round(s) + " s";
  if (s < 7200) return "+" + Math.round(s / 60) + " min";
  if (s < 172800) return "+" + (s / 3600).toFixed(1) + " h";
  if (s < 63e6) return "+" + (s / 86400).toFixed(1) + " days";
  return "+" + (s / 3.156e7).toFixed(2) + " yr";
}

/** Compact counts: 1.2M, 48k, 9,500. */
export const formatCount = (n) =>
  n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e4 ? Math.round(n / 1000) + "k" : Math.round(n).toLocaleString("en-US");

/** How long a dead object at altitude h stays up, in words. */
export function lifetimeWords(h) {
  if (h < 450) return "falls back within about a year";
  if (h < 600) return "stays up for years";
  if (h < 800) return "stays up for decades";
  if (h < 2000) return "stays up for centuries";
  return "effectively forever";
}
