/**
 * The synthetic object catalogue, stored as a "struct of arrays".
 *
 * Instead of 130,000 JavaScript objects ({a, inc, raan, ...}), each property lives in
 * its own typed array indexed by object number. That keeps memory compact and
 * contiguous (fast loops, no garbage collection pauses) and lets the arrays be handed
 * straight to WebGL as vertex data.
 *
 * Objects are not real TLEs: they are generated from public counts per constellation,
 * shell and debris family (see the README's data sources), so the overall picture is
 * right while individual dots are illustrative.
 */
import { EARTH_RADIUS_KM as RE, DEG, TAU } from "./constants.js";
import { meanMotion, nodalPrecessionRate } from "./orbit.js";

/** Display groups. Index in this array is the group id stored per object. */
export const GROUP_DEFS = [
  { id: "starlink", name: "Starlink", col: "#8fd3ff", active: true },
  { id: "oneweb", name: "OneWeb", col: "#c9b3ff", active: true },
  { id: "leo", name: "Amazon Leo", col: "#ffffff", active: true },
  { id: "china", name: "Qianfan and Guowang", col: "#7ef0d2", active: true },
  { id: "other", name: "Other working satellites", col: "#d7e3f0", active: true },
  { id: "debris", name: "Debris and dead objects", col: "#ff5c8a", active: false },
  { id: "frag", name: "New fragments", col: "#ffe066", active: false, hidden: true },
  { id: "none", name: "", col: "#000000", active: false, hidden: true },
];

export const G = { STARLINK: 0, ONEWEB: 1, LEO: 2, CHINA: 3, OTHER: 4, DEBRIS: 5, FRAG: 6, NONE: 7 };

/** Fresh, mutable copy of the groups with UI visibility flags. */
export function createGroups() {
  return GROUP_DEFS.map((g) => ({ ...g, on: g.id !== "none" }));
}

/**
 * Allocate an empty catalogue.
 * @param {number} capacity maximum number of objects
 * @param {{rng: () => number, gauss: () => number}} random seeded random sources
 */
export function createCatalogue(capacity, { rng, gauss }) {
  const cat = {
    capacity,
    count: 0,
    a: new Float32Array(capacity), // semi-major axis, km
    cosInc: new Float32Array(capacity),
    sinInc: new Float32Array(capacity),
    raan0: new Float32Array(capacity), // Ω at t = 0
    raanRate: new Float32Array(capacity), // dΩ/dt from J2
    u0: new Float32Array(capacity), // argument of latitude at t = 0
    n: new Float32Array(capacity), // mean motion, rad/s
    group: new Uint8Array(capacity),
    family: new Uint8Array(capacity), // index into families (descriptive label)
    families: [],
    currentFamily: 0,
  };

  /** Start labelling subsequently added objects with this description. */
  cat.beginFamily = (label) => {
    cat.families.push(label);
    cat.currentFamily = cat.families.length - 1;
    return cat.currentFamily;
  };

  /** Write one object's elements into slot k. */
  cat.set = (k, group, a, inc, raan, u, family = cat.currentFamily) => {
    const n = meanMotion(a);
    cat.a[k] = a;
    cat.cosInc[k] = Math.cos(inc);
    cat.sinInc[k] = Math.sin(inc);
    cat.raan0[k] = raan;
    cat.u0[k] = u;
    cat.n[k] = n;
    cat.raanRate[k] = nodalPrecessionRate(a, Math.cos(inc));
    cat.group[k] = group;
    cat.family[k] = family;
  };

  /** Append an object at altitude h (km). Returns its index, or -1 when full. */
  cat.add = (group, h, incDeg, raan, u) => {
    if (cat.count >= capacity) return -1;
    cat.set(cat.count, group, RE + h, incDeg * DEG, raan, u);
    return cat.count++;
  };

  /**
   * A constellation shell: `planes` orbital planes evenly spaced in Ω, each with
   * evenly phased slots, plus a little jitter so it doesn't look machine-perfect.
   */
  cat.shell = (group, total, h, incDeg, planes, jitterKm = 3) => {
    const perPlane = Math.ceil(total / planes);
    const offset = rng() * 6.28;
    let k = 0;
    for (let p = 0; p < planes && k < total; p++)
      for (let s = 0; s < perPlane && k < total; s++, k++)
        cat.add(
          group,
          h + gauss() * jitterKm,
          incDeg + gauss() * 0.05,
          offset + (p * TAU) / planes,
          ((s + p * 0.37) * TAU) / perPlane + gauss() * 0.01,
        );
  };

  /** A diffuse cloud (debris, assorted satellites): normal spread in altitude and inclination, random Ω and u. */
  cat.cloud = (group, total, h, sdH, incDeg, sdInc) => {
    for (let k = 0; k < total; k++) {
      let hh = h + gauss() * sdH;
      if (hh < 190) hh = 190 + rng() * 40; // nothing survives below ~190 km
      cat.add(group, hh, incDeg + gauss() * sdInc, rng() * TAU, rng() * TAU);
    }
  };

  /** Current Ω and u for object k at time t (exact). */
  cat.anglesAt = (k, t) => [cat.raan0[k] + cat.raanRate[k] * t, cat.u0[k] + cat.n[k] * t];

  return cat;
}

/**
 * Populate the catalogue with low Earth orbit as of December 2026.
 * Counts come from CelesTrak / ESA / McDowell (see README).
 */
export function populateToday(cat) {
  const { STARLINK, ONEWEB, LEO, CHINA, OTHER, DEBRIS } = G;
  cat.beginFamily("Starlink");
  cat.shell(STARLINK, 3000, 480, 53, 72);
  cat.shell(STARLINK, 2700, 550, 53, 72);
  cat.shell(STARLINK, 1500, 540, 53.2, 72);
  cat.shell(STARLINK, 2600, 530, 43, 48);
  cat.shell(STARLINK, 700, 570, 70, 36);
  cat.shell(STARLINK, 658, 560, 97.6, 12);
  cat.beginFamily("OneWeb (Eutelsat)");
  cat.shell(ONEWEB, 651, 1200, 87.9, 18, 4);
  cat.beginFamily("Amazon Leo, formerly Kuiper");
  cat.shell(LEO, 427, 630, 51.9, 34);
  cat.beginFamily("Qianfan (Spacesail)");
  cat.shell(CHINA, 275, 800, 89, 18, 5);
  cat.beginFamily("Guowang (China SatNet)");
  cat.shell(CHINA, 249, 1100, 50, 16, 8);
  cat.beginFamily("Earth-observation satellite, sun-synchronous");
  cat.cloud(OTHER, 1900, 560, 90, 97.6, 0.6);
  cat.beginFamily("Working satellite");
  cat.cloud(OTHER, 800, 700, 220, 60, 25);
  cat.beginFamily("Iridium");
  cat.shell(OTHER, 80, 780, 86.4, 6);
  cat.beginFamily("Globalstar");
  cat.shell(OTHER, 48, 1414, 52, 8);
  cat.beginFamily("Space station neighbourhood: ISS, Tiangong, cubesats");
  cat.cloud(OTHER, 450, 420, 15, 51.6, 0.2);
  cat.beginFamily("Navigation satellite (GPS, Galileo, BeiDou)");
  cat.shell(OTHER, 130, 20200, 55, 6, 30);
  cat.shell(OTHER, 30, 23222, 56, 3, 30);
  cat.shell(OTHER, 30, 21528, 55, 3, 30);
  cat.beginFamily("Geostationary satellite");
  cat.cloud(OTHER, 577, 35786, 8, 0.05, 0.6);
  cat.beginFamily("Working satellite");
  cat.cloud(OTHER, 100, 1000, 300, 80, 15);
  cat.beginFamily("Fengyun-1C fragment, 2007 missile test");
  cat.cloud(DEBRIS, 2500, 865, 110, 98.6, 0.6);
  cat.beginFamily("Cosmos 2251 fragment, 2009 collision");
  cat.cloud(DEBRIS, 1000, 790, 90, 74, 0.4);
  cat.beginFamily("Iridium 33 fragment, 2009 collision");
  cat.cloud(DEBRIS, 300, 790, 90, 86.4, 0.4);
  cat.beginFamily("Sun-synchronous debris or dead satellite");
  cat.cloud(DEBRIS, 7000, 800, 140, 98.3, 0.8);
  cat.beginFamily("Soviet-era rocket body or debris");
  cat.cloud(DEBRIS, 2600, 850, 170, 74, 1.5);
  cat.cloud(DEBRIS, 2400, 850, 170, 82.5, 1.5);
  cat.beginFamily("Rocket body or dead satellite");
  cat.cloud(DEBRIS, 800, 1450, 70, 52, 2);
  cat.cloud(DEBRIS, 700, 1450, 70, 82, 2);
  cat.beginFamily("Long March 6A stage fragment, 2024 breakup");
  cat.cloud(DEBRIS, 700, 810, 60, 98.5, 0.5);
  cat.beginFamily("Debris");
  cat.cloud(DEBRIS, 7000, 900, 420, 65, 25);
  cat.cloud(DEBRIS, 3000, 500, 90, 60, 30);
  cat.beginFamily("Dead geostationary satellite or fragment");
  cat.cloud(DEBRIS, 800, 35786, 150, 1.5, 2.5);
  cat.beginFamily("Rocket stage on a stretched orbit");
  cat.cloud(DEBRIS, 1000, 8000, 6000, 30, 20);
}

/** Megaconstellations that have been filed with regulators but not yet launched (~59k). */
export function populateFiledPlans(cat) {
  const { STARLINK, LEO, CHINA } = G;
  cat.beginFamily("Planned: Starlink second generation (filed)");
  cat.shell(STARLINK, 10000, 350, 53, 100);
  cat.shell(STARLINK, 10000, 360, 43, 100);
  cat.shell(STARLINK, 10000, 525, 48, 100);
  cat.beginFamily("Planned: Guowang (filed)");
  cat.shell(CHINA, 6700, 590, 55, 60);
  cat.shell(CHINA, 6000, 1145, 60, 48, 8);
  cat.beginFamily("Planned: Qianfan (filed)");
  cat.shell(CHINA, 13700, 1160, 89, 40, 6);
  cat.beginFamily("Planned: Amazon Leo (filed)");
  cat.shell(LEO, 1500, 610, 42, 36);
  cat.shell(LEO, 1300, 590, 33, 28);
}

/**
 * Count working vs dead objects in 50 km altitude bins from 250 to 2,000 km.
 * Pass `start` to count only objects from that index on (e.g. just the filed plans).
 * @returns {{lo:number, a:number, d:number}[]} a = active, d = debris/dead
 */
export function altitudeCensus(cat, end, groups = GROUP_DEFS, { h0 = 250, dh = 50, n = 35, start = 0 } = {}) {
  const bins = Array.from({ length: n }, (_, k) => ({ lo: h0 + k * dh, a: 0, d: 0 }));
  for (let k = start; k < end; k++) {
    const b = Math.floor((cat.a[k] - RE - h0) / dh);
    if (b < 0 || b >= n) continue;
    if (groups[cat.group[k]].active) bins[b].a++;
    else bins[b].d++;
  }
  return bins;
}

/**
 * Decode the packed coastline dots: each point is six base-36 characters,
 * three for longitude and three for latitude, in tenths of a degree offset by
 * +180 / +90 so they are never negative.
 * @returns {{lon: Float32Array, cosLat: Float32Array, sinLat: Float32Array}}
 */
export function decodeLand(packed) {
  const n = packed.length / 6;
  const lon = new Float32Array(n),
    cosLat = new Float32Array(n),
    sinLat = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const lo = parseInt(packed.substr(i * 6, 3), 36) / 10 - 180,
      la = parseInt(packed.substr(i * 6 + 3, 3), 36) / 10 - 90;
    lon[i] = lo * DEG;
    cosLat[i] = Math.cos(la * DEG);
    sinLat[i] = Math.sin(la * DEG);
  }
  return { lon, cosLat, sinLat, count: n };
}
