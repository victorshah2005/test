/**
 * The CRASH Clock (Thiele, Boley, Lawler et al., arXiv:2512.09643): if every satellite
 * stopped manoeuvring at once, how long until a collision is expected?
 *
 * Kinetic gas theory again. In a shell of volume V with number densities nᵢ, the rate
 * of collisions between populations i and j is
 *     Γ = v̄ᵣ · V · Σ_{j≤i} (1 − ½δᵢⱼ) nᵢ nⱼ Aᵢⱼ                (paper, eq. 7)
 * with v̄ᵣ = (4/3)·√(GM/r) the mean relative speed of randomly oriented circular
 * orbits. Collisions are independent, so the wait is exponential with mean τ = 1/ΣΓ.
 *
 * Cross-sections are the paper's "10-5-10" clock: two intact objects (satellites,
 * rocket bodies) count if they pass within 10 m (300 m²), debris on an intact object
 * within 5 m (79 m²), debris on debris within 10 cm (0.03 m²).
 */
import { EARTH_RADIUS_KM as RE, MU_EARTH } from "../core/constants.js";
import { shellVolume } from "./risk.js";

export const CROSS_SECTIONS_KM2 = { intact: 300e-6, mixed: 79e-6, debris: 0.03e-6 };

/**
 * Share of dead or junk tracked objects that are intact (dead satellites and rocket
 * bodies) rather than fragments. Space-Track counts give roughly a quarter in LEO.
 */
export const INTACT_SHARE = 0.25;

/** Published values, days. */
export const PUBLISHED = [
  { when: "2018", days: 164 },
  { when: "June 2025", days: 5.5 },
  { when: "May 2026", days: 2.5 },
];

export const meanRelativeSpeed = (h) => (4 / 3) * Math.sqrt(MU_EARTH / (RE + h));

/** Collision rate per second in one 50 km shell. */
export function shellRate(bin, intactShare = INTACT_SHARE) {
  const h = bin.lo + 25,
    V = shellVolume(h),
    I = bin.a + intactShare * bin.d, // working satellites + dead intact objects
    D = (1 - intactShare) * bin.d, // fragments
    A = CROSS_SECTIONS_KM2;
  return (meanRelativeSpeed(h) / V) * (0.5 * I * I * A.intact + I * D * A.mixed + 0.5 * D * D * A.debris);
}

/** @returns {{tauDays:number, rates:number[], total:number}} */
export function crashClock(bins, intactShare = INTACT_SHARE) {
  const rates = bins.map((b) => shellRate(b, intactShare));
  const total = rates.reduce((s, r) => s + r, 0);
  return { tauDays: total > 0 ? 1 / (total * 86400) : Infinity, rates, total };
}

/**
 * Draw when and where the first collision happens: exponential wait with mean τ, and
 * the shell chosen with probability proportional to its rate.
 * @param {() => number} rng uniform [0, 1)
 */
export function sampleFirstCollision(clock, bins, rng) {
  const days = -clock.tauDays * Math.log(1 - rng());
  let x = rng() * clock.total,
    k = 0;
  while (k < clock.rates.length - 1 && x > clock.rates[k]) x -= clock.rates[k++];
  return { days, h: bins[k].lo + 25, shell: k };
}

/** "2.9 days", "6 hours", "40 minutes". */
export function clockWords(days) {
  if (days >= 20) return `${Math.round(days)} days`;
  if (days >= 2) return `${days.toFixed(1)} days`;
  const hrs = days * 24;
  if (hrs >= 2) return `${Math.round(hrs)} hours`;
  return `${Math.max(1, Math.round(hrs * 60))} minutes`;
}
