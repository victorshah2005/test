/**
 * GLSL for the point renderer. The vertex shader does the orbital propagation, so the
 * CPU never touches per-object positions while WebGL is active: the GPU evaluates
 * ~100k (or 1.6M with untracked fragments) tiny Kepler problems in parallel each frame.
 *
 * It mirrors core/orbit.js (meanMotion, nodalPrecessionRate, orbitPosition) and
 * core/geometry.js (project, isBehindEarth, inEarthShadow). If you change one, change both:
 * test/shader-parity.test.js re-implements this shader in JS to catch drift.
 */
export const VERTEX_SHADER = `
precision highp float;
attribute float aA, aI, aO, aU, aG;        // semi-major axis, inclination, node, arg. of latitude, group
uniform float uT;                           // seconds since the buffer was uploaded
uniform float uCy, uSy, uCp, uSp;           // camera yaw/pitch cos & sin
uniform float uS, uW, uH, uDpr, uSz;        // km->px scale, canvas size, pixel ratio, base point size
uniform float uLo, uHi, uBand, uCityOn;     // highlighted altitude band; city-sky mode
uniform vec3 uSun, uCity;
uniform vec4 uCol[9];                       // rgba per group (a = 0 hides the group)
varying vec4 vC;
const float MU = 398600.4418, RE = 6371.0, J2 = 1.08263e-3, SIN10 = 0.173648;

void main() {
  int g = int(aG + .5);
  vec4 col = uCol[0];
  for (int i = 0; i < 9; i++) { if (i == g) col = uCol[i]; } // GLSL ES 1.0: no dynamic indexing
  gl_Position = vec4(2., 2., 2., 1.); gl_PointSize = 0.; vC = vec4(0.);  // default: clipped away
  if (col.a <= 0.) return;

  // Kepler + J2 (circular orbit)
  float n = sqrt(MU / (aA * aA * aA)), ci = cos(aI), si = sin(aI), q = RE / aA;
  float od = -1.5 * n * J2 * q * q * ci;
  float u = aU + n * uT, O = aO + od * uT;
  float cu = cos(u), su = sin(u), cO = cos(O), sO = sin(O);
  vec3 p = aA * vec3(cO * cu - sO * su * ci, sO * cu + cO * su * ci, su * si);

  // camera: x right, up, tw toward viewer
  float x = p.x * uCy - p.y * uSy, y = p.x * uSy + p.y * uCy;
  float up = p.z * uCp + y * uSp, tw = p.z * uSp - y * uCp;
  if (tw < 0. && x * x + up * up < RE * RE) return;  // hidden behind the Earth

  float a = col.a, sz = uSz;
  if (g == 6) sz += 1.3;                               // fresh fragments drawn bigger
  bool dim = false; float h = aA - RE;
  if (uBand > .5 && (h < uLo || h >= uHi)) dim = true;
  if (uCityOn > .5) {
    vec3 v = p - RE * uCity;                           // line of sight from the city
    if (dot(v, uCity) <= SIN10 * length(v)) dim = true; else if (g < 8) sz += .8;  // below 10° elevation
  } else if (uBand > .5 && !dim && g < 8) sz += .8;
  if (dim) a = min(a, uCityOn > .5 ? .12 : .08);
  else if (tw < 0.) a = min(a, .3);                    // behind the limb but visible
  else { float d = dot(p, uSun); if (d < 0. && dot(p, p) - d * d < RE * RE) a = min(a, .25); } // in shadow

  vC = vec4(col.rgb, a);
  gl_PointSize = max(1., floor(sz * uDpr + .8));
  gl_Position = vec4((uW * .5 + x * uS) / uW * 2. - 1., 1. - (uH * .5 - up * uS) / uH * 2., 0., 1.);
}`;

/** Premultiplied alpha so overlapping dots add up like light. */
export const FRAGMENT_SHADER = `
precision mediump float;
varying vec4 vC;
void main() { if (vC.a <= 0.) discard; gl_FragColor = vec4(vC.rgb * vC.a, vC.a); }`;
