/**
 * Orbital mechanics for circular orbits with J2 nodal precession.
 *
 * Every object is described by five numbers:
 *   a     semi-major axis (km) = Earth radius + altitude
 *   i     inclination (rad), stored as cos(i) and sin(i) to save trig per frame
 *   raan  right ascension of the ascending node, Ω (rad): where the orbit crosses the equator going north
 *   u     argument of latitude (rad): how far around the orbit the object is, measured from that node
 *   t     time (s) since the page opened
 *
 * Because every orbit is circular, Kepler's equation is trivial: u advances at the
 * constant mean motion n. The only perturbation modelled is J2, which makes Ω drift.
 */
import { EARTH_RADIUS_KM as RE, MU_EARTH as MU, J2, TAU } from "./constants.js";

/** Mean motion n = sqrt(μ / a³) in rad/s (Kepler's third law). */
export const meanMotion = (a) => Math.sqrt(MU / a ** 3);

/** Orbital period in seconds. */
export const periodSeconds = (a) => TAU / meanMotion(a);

/** Speed on a circular orbit, v = sqrt(μ / a), in km/s. */
export const circularSpeed = (a) => Math.sqrt(MU / a);

/**
 * Secular drift of the ascending node caused by Earth's oblateness (J2), rad/s:
 *   dΩ/dt = -3/2 · n · J2 · (Rₑ/a)² · cos i     (circular orbit, e = 0)
 * Prograde orbits (i < 90°) drift west, retrograde ones east; at ~97.8° the drift
 * matches the Earth's yearly trip round the Sun, which is what "sun-synchronous" means.
 */
export function nodalPrecessionRate(a, cosInc) {
  return -1.5 * meanMotion(a) * J2 * (RE / a) ** 2 * cosInc;
}

/** Wrap an angle into [0, 2π). */
export const wrapAngle = (x) => x - TAU * Math.floor(x / TAU);

/**
 * Position in the Earth-centred inertial frame (km) for a circular orbit.
 * This is the rotation R_z(Ω) · R_x(i) applied to (a cos u, a sin u, 0).
 */
export function orbitPosition(a, cosInc, sinInc, raan, u) {
  const cu = Math.cos(u),
    su = Math.sin(u),
    cO = Math.cos(raan),
    sO = Math.sin(raan);
  return [a * (cO * cu - sO * su * cosInc), a * (sO * cu + cO * su * cosInc), a * su * sinInc];
}

/**
 * Rotate the unit vector (c, s) = (cos θ, sin θ) by a small angle d using a
 * third-order Taylor expansion of cos d and sin d. Used to advance ~100k objects per
 * frame without calling Math.cos/Math.sin; error is O(d⁴), so callers re-sync with
 * exact trig whenever d grows.
 * @returns {[number, number]} (cos(θ+d), sin(θ+d)) approximately
 */
export function rotateSmall(c, s, d) {
  const d2 = d * d,
    cd = 1 - d2 / 2,
    sd = d - (d2 * d) / 6;
  return [c * cd - s * sd, s * cd + c * sd];
}

/**
 * Orbital elements of one fragment thrown off a break-up, from a velocity kick
 * (Δv along-track, cross-track and radial, in m/s). First-order Gauss variational
 * equations for a circular orbit:
 *   Δa/a ≈ 2 Δv_t / v          (speeding up raises the orbit)
 *   Δi   ≈ Δv_n cos u / v       (cross-track kicks tilt the plane most at the nodes)
 *   ΔΩ   ≈ Δv_n sin u / (v sin i)
 * The radial kick mainly makes the orbit eccentric; with circular orbits only we
 * approximate it as a small change in a.
 */
export function fragmentElements({ a, inc, raan, u }, { dvT, dvN, dvR }) {
  const v = circularSpeed(a) * 1000; // m/s
  return {
    a: a * (1 + (2 * dvT) / v) + dvR * 0.06,
    inc: inc + (dvN * Math.cos(u)) / v,
    raan: raan + (dvN * Math.sin(u)) / (v * Math.sin(inc)),
  };
}
