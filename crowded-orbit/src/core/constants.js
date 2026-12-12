/**
 * Physical constants used throughout the simulator.
 * Units: kilometres, seconds, radians.
 */

/** Mean equatorial radius of the Earth (km). */
export const EARTH_RADIUS_KM = 6371;

/** Standard gravitational parameter GM of the Earth (km^3 / s^2). */
export const MU_EARTH = 398600.4418;

/** Second zonal harmonic: how much Earth's equatorial bulge distorts its gravity field. */
export const J2 = 1.08263e-3;

/** Earth's sidereal rotation rate (rad / s). */
export const EARTH_ROTATION_RATE = 7.2921159e-5;

export const DEG = Math.PI / 180;
export const TAU = 2 * Math.PI;

/** Seconds in a Julian year. */
export const SECONDS_PER_YEAR = 3.156e7;
