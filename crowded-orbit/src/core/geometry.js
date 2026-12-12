/**
 * Camera projection, visibility and sky geometry.
 * All vectors are [x, y, z] arrays in km in the Earth-centred inertial frame.
 */
import { EARTH_RADIUS_KM as RE, EARTH_ROTATION_RATE, DEG } from "./constants.js";

/**
 * Precompute the camera rotation. The camera orbits the Earth: yaw spins it around
 * the polar (z) axis, pitch tilts it up or down.
 */
export function makeCamera(yaw, pitch) {
  return { cy: Math.cos(yaw), sy: Math.sin(yaw), cp: Math.cos(pitch), sp: Math.sin(pitch) };
}

/**
 * Project an inertial point into camera space.
 * @returns {[number, number, number]} [screen right, screen up, toward the viewer] in km
 */
export function project(cam, p) {
  const x = p[0] * cam.cy - p[1] * cam.sy,
    y = p[0] * cam.sy + p[1] * cam.cy;
  return [x, p[2] * cam.cp + y * cam.sp, p[2] * cam.sp - y * cam.cp];
}

/**
 * True when a camera-space point is hidden behind the Earth: it is on the far side
 * (toward < 0) and its screen position falls inside the Earth's disc.
 * Orthographic projection makes this a simple 2D circle test.
 */
export function isBehindEarth(q) {
  return q[2] < 0 && q[0] * q[0] + q[1] * q[1] < RE * RE;
}

/**
 * True when a point is inside Earth's shadow (cylindrical model; the Sun is far
 * enough away that its rays are treated as parallel).
 * d = p·ŝ is the distance along the sun direction; the point is shadowed if it is on
 * the night side (d < 0) and its distance from the Earth–Sun axis, sqrt(|p|² − d²), is
 * less than one Earth radius.
 */
export function inEarthShadow(p, sun) {
  const d = p[0] * sun[0] + p[1] * sun[1] + p[2] * sun[2];
  return d < 0 && p[0] * p[0] + p[1] * p[1] + p[2] * p[2] - d * d < RE * RE;
}

/**
 * Unit vector from the Earth's centre toward the Sun, with the Sun on the +x axis at
 * the given declination. December solstice ≈ −23° (good enough for this page).
 */
export function sunDirection(declinationDeg = -23.05) {
  const d = declinationDeg * DEG;
  return [Math.cos(d), 0, Math.sin(d)];
}

/**
 * Earth rotation angle at page load. With the Sun fixed on +x, longitude λ is at local
 * noon when λ + θ₀ = 0. Includes a 6.6-minute equation-of-time correction for mid-December.
 */
export function earthAngleAt(date) {
  const utcH = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  return -((12 - utcH + 6.6 / 60) * 15) * DEG;
}

/**
 * Local "up / east / north" frame for an observer at (lat, lon) when the Earth has
 * turned by theta. Inertial = rotate the Earth-fixed frame by theta about z.
 */
export function siteFrame(latDeg, lonDeg, theta) {
  const la = latDeg * DEG,
    L = lonDeg * DEG + theta;
  const cl = Math.cos(la),
    sl = Math.sin(la),
    cL = Math.cos(L),
    sL = Math.sin(L);
  return { u: [cl * cL, cl * sL, sl], e: [-sL, cL, 0], n: [-sl * cL, -sl * sL, cl] };
}

/** Earth rotation angle at simulated time t. */
export const earthAngle = (theta0, t) => theta0 + EARTH_ROTATION_RATE * t;

/**
 * Elevation and azimuth of point p seen by an observer standing on the surface at
 * the site frame f. Returns null when the point is below the horizon.
 * @returns {{el:number, az:number, range:number} | null} radians and km
 */
export function lookAngles(p, f) {
  const vx = p[0] - RE * f.u[0],
    vy = p[1] - RE * f.u[1],
    vz = p[2] - RE * f.u[2];
  const up = vx * f.u[0] + vy * f.u[1] + vz * f.u[2];
  if (up <= 0) return null;
  const range = Math.sqrt(vx * vx + vy * vy + vz * vz);
  const east = vx * f.e[0] + vy * f.e[1] + vz * f.e[2],
    north = vx * f.n[0] + vy * f.n[1] + vz * f.n[2];
  return { el: Math.asin(up / range), az: Math.atan2(east, north), range };
}

/** Sun elevation (degrees) for a site frame. */
export function sunElevationDeg(f, sun) {
  return Math.asin(f.u[0] * sun[0] + f.u[1] * sun[1] + f.u[2] * sun[2]) / DEG;
}
