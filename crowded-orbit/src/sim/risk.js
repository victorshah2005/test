/**
 * Collision odds for a single satellite, from kinetic gas theory.
 *
 * Treat the debris in a shell as gas molecules: a satellite of cross-section σ moving
 * at relative speed v sweeps out σ·v km³ per second, and the density of hazards is
 * n = N / V. So the expected number of hits per second is λ = n·σ·v. Hits are rare and
 * independent, so the count in a year is Poisson(λ·T) and P(at least one) = 1 − e^(−λT),
 * which is ≈ λT when small.
 */
import { EARTH_RADIUS_KM as RE, SECONDS_PER_YEAR } from "../core/constants.js";

/** Volume of a spherical shell at altitude h, thickness dh (km³). */
export const shellVolume = (h, dh = 50) => 4 * Math.PI * (RE + h) ** 2 * dh;

/**
 * Expected hits per year.
 * @param {number} count objects in the shell
 * @param {number} volume shell volume, km³
 * @param {number} sigmaKm2 cross-section (10 m² = 1e-5 km²)
 * @param {number} vKms closing speed, km/s
 */
export function annualHitRate(count, volume, sigmaKm2 = 1e-5, vKms = 10) {
  return (count / volume) * sigmaKm2 * vKms * SECONDS_PER_YEAR;
}

/** Exact probability of at least one hit in a year from the Poisson rate. */
export const probAtLeastOne = (rate) => 1 - Math.exp(-rate);

/** Untracked 1-10 cm fragments per tracked debris object (ESA: ~1.5M vs ~30k). */
export const UNTRACKED_PER_TRACKED = 50;

/**
 * Odds for a 10 m² satellite at altitude h, given the census bins.
 * @returns {{tracked:number, untracked:number} | null} annual rates, or null outside 250-2,000 km
 */
export function hitOdds(h, bins) {
  if (h < 250 || h >= 2000) return null;
  const b = bins[Math.floor((h - 250) / 50)];
  const V = shellVolume(h);
  return {
    tracked: annualHitRate(b.a + b.d, V),
    untracked: annualHitRate(b.d * UNTRACKED_PER_TRACKED, V),
  };
}

/** "1.2%" for likely events, "1 in 4,600" (two significant figures) for rare ones. */
export function formatOdds(x) {
  if (x >= 0.01) return (x * 100).toFixed(1) + "%";
  const n = 1 / x,
    p = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1);
  return "1 in " + (Math.round(n / p) * p).toLocaleString("en-US");
}
