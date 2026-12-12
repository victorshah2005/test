/**
 * Atmospheric decay of break-up fragments on the globe.
 *
 * The shell model's lifetime curve (lifetimeYears, 62 km scale height) is for a typical
 * 10 cm object; fragments have about twice the area-to-mass ratio, so they fall about
 * twice as fast (the same 0.5 factor the shell model applies). Real fragments differ a
 * lot in shape, so each one draws its own lifetime from an exponential distribution
 * with that mean: lifetime = −mean · ln(1 − u) for a uniform u in [0, 1).
 */
import { lifetimeYears } from "./kessler.js";

export const YEAR_S = 3.156e7;
export const FRAGMENT_DRAG_FACTOR = 0.5;

/** Mean orbital lifetime of a fragment at altitude h km, in seconds. */
export const meanFragmentLife = (h, solar = 1) => lifetimeYears(h, solar) * FRAGMENT_DRAG_FACTOR * YEAR_S;

/** One fragment's lifetime in seconds, from a uniform random number u in [0, 1). */
export const fragmentLife = (h, u, solar = 1) => -meanFragmentLife(h, solar) * Math.log(1 - u);
