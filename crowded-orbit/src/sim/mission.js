/**
 * "Plan a mission": everything about one satellite you might fly, from pure maths.
 *
 *  - Sun-synchronous tilt: the J2 node drift must equal the Earth's trip round the Sun,
 *    so cos i = Ω̇_sun / (−3/2 · n · J2 · (Rₑ/a)²). That has a solution only while the
 *    right side is ≥ −1, i.e. below about 5,980 km.
 *  - Natural decay: the shell model's drag lifetime, scaled by mass per area (a heavy,
 *    compact satellite falls slower than a light one with big solar panels).
 *  - Lifetime hit odds: the kinetic-gas rate n·σ·v in each 50 km shell, times the time
 *    spent there: the mission years at the working height, then the drift down through
 *    each lower shell if it can't steer itself out.
 *  - The deorbit burn: one Hohmann-style burn that drops perigee to 250 km, where drag
 *    finishes the job in weeks, and the propellant that costs (rocket equation).
 */
import { EARTH_RADIUS_KM as RE, TAU } from "../core/constants.js";
import { meanMotion, periodSeconds, circularSpeed, nodalPrecessionRate } from "../core/orbit.js";
import { lifetimeYears } from "./kessler.js";
import { hitOdds } from "./risk.js";

/** The Earth's mean motion round the Sun, rad/s (one tropical year). */
export const SUN_RATE = TAU / (365.2422 * 86400);
/** Mass per area that the shell model's drag curve represents, kg/m². */
export const REF_MASS_PER_AREA = 100;
/** Perigee that re-enters within weeks. */
export const DISPOSAL_PERIGEE_KM = 250;
export const G0 = 9.80665;

export const SIZES = [
  { name: "CubeSat (3U)", mass: 4, area: 0.03 },
  { name: "Small satellite", mass: 150, area: 1.5 },
  { name: "Broadband satellite", mass: 800, area: 20 },
];

/** Inclination (degrees) whose node drift follows the Sun, or null if none exists. */
export function ssoInclination(h) {
  const c = SUN_RATE / nodalPrecessionRate(RE + h, 1);
  return c < -1 ? null : Math.acos(c) / (Math.PI / 180);
}

/** Years to fall from altitude h with no thrust, for a given mass per area. */
export function naturalDecayYears(h, massPerArea = REF_MASS_PER_AREA, solar = 1) {
  return lifetimeYears(h, solar) * (massPerArea / REF_MASS_PER_AREA);
}

/** Δv (m/s) for one burn that lowers perigee from a circular orbit at h to hp. */
export function deorbitDeltaV(h, hp = DISPOSAL_PERIGEE_KM) {
  const r1 = RE + h,
    r2 = RE + hp;
  return circularSpeed(r1) * (1 - Math.sqrt((2 * r2) / (r1 + r2))) * 1000;
}

/** Propellant mass (kg) for Δv (m/s) from the rocket equation. */
export const propellantKg = (dryMass, dv, isp) => dryMass * (Math.exp(dv / (G0 * isp)) - 1);

/**
 * Starlink-scale caution: its satellites dodge every 8–10 days (207,152 burns in six
 * months, FCC filing), i.e. ~40 a year, in shells around 550 km. Scaled by the density of
 * tracked objects relative to the 550 km shell.
 */
export const STARLINK_DODGES_PER_YEAR = 40;

/** Count hits for at most this long after the mission (the sandbox's horizon too). */
export const HORIZON_YEARS = 200;

/**
 * Hits accumulated while drifting down from h to 250 km with no steering.
 * Time spent between two heights is the difference of their decay lifetimes. Stops
 * after `horizon` years: the drag curve is an exponential fit that overshoots badly
 * above ~1,000 km (real lifetimes there are millennia, not hundreds of millennia), and
 * nobody can say what the debris field looks like in 2300 anyway.
 */
export function descentRate(h, bins, area, scale, solar = 1, horizon = HORIZON_YEARS) {
  let sum = { tracked: 0, untracked: 0 },
    top = h,
    left = horizon;
  while (top > 250 && left > 0) {
    const bottom = Math.max(250, Math.ceil(top / 50) * 50 - 50);
    const years = Math.min(left, naturalDecayYears(top, scale, solar) - naturalDecayYears(bottom, scale, solar));
    left -= years;
    const o = hitOdds((top + bottom) / 2, bins);
    if (o) {
      sum.tracked += o.tracked * (area / 10) * years;
      sum.untracked += o.untracked * (area / 10) * years;
    }
    top = bottom;
  }
  return sum;
}

/**
 * @param {{h:number, years:number, size:{mass:number, area:number}, thrusters:boolean, solar?:number}} m
 * @param {Array} bins altitude census
 */
export function missionReport(m, bins) {
  const { h, years, size, thrusters, solar = 1 } = m;
  const a = RE + h,
    mpa = size.mass / size.area;
  const decay = naturalDecayYears(h, mpa, solar);
  const disposal = thrusters ? Math.min(decay, 0.1) : decay; // a 250 km perigee is gone in weeks
  const work = hitOdds(h, bins) ?? { tracked: 0, untracked: 0 };
  const k = size.area / 10; // hitOdds is per 10 m²
  const onStation = { tracked: work.tracked * k * years, untracked: work.untracked * k * years };
  const falling = thrusters ? { tracked: 0, untracked: 0 } : descentRate(h, bins, size.area, mpa, solar);
  const ref = hitOdds(550, bins);
  const dv = deorbitDeltaV(h);
  return {
    periodMin: periodSeconds(a) / 60,
    speedKms: circularSpeed(a),
    lapsPerDay: 86400 / periodSeconds(a),
    sso: ssoInclination(h),
    nodeDriftDegPerDay: (nodalPrecessionRate(a, 1) * 86400 * 180) / Math.PI,
    meanMotion: meanMotion(a),
    decayYears: decay,
    disposalYears: disposal,
    rule: disposal <= 5 ? "five" : disposal <= 25 ? "twentyfive" : "fail",
    fallsEarly: !thrusters && decay < years,
    // Expected hits (Poisson rates, not probabilities). While working, tracked objects
    // can be dodged; untracked 1-10 cm fragments can't, and a dead satellite can't dodge.
    hits: {
      dodgeable: onStation.tracked,
      undodgeable: onStation.untracked + falling.tracked + falling.untracked,
      afterMission: falling.tracked + falling.untracked,
    },
    dodgesPerYear: ref && ref.tracked > 0 ? (STARLINK_DODGES_PER_YEAR * work.tracked) / ref.tracked : 0,
    deltaV: dv,
    propellant: { chemical: propellantKg(size.mass, dv, 220), electric: propellantKg(size.mass, dv, 1500) },
  };
}
