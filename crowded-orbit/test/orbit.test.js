import { describe, it, expect } from "vitest";
import { EARTH_RADIUS_KM as RE, DEG, TAU } from "../src/core/constants.js";
import {
  meanMotion,
  periodSeconds,
  circularSpeed,
  nodalPrecessionRate,
  orbitPosition,
  rotateSmall,
  wrapAngle,
  fragmentElements,
} from "../src/core/orbit.js";

const norm = (p) => Math.hypot(...p);

describe("Kepler's third law", () => {
  it("gives the ISS a ~92.7 minute period at 420 km", () => {
    expect(periodSeconds(RE + 420) / 60).toBeCloseTo(92.8, 0);
  });

  it("puts geostationary orbit at one sidereal day", () => {
    // 35,786 km altitude is defined from a 6,378 km equatorial radius; with our 6,371 km mean
    // radius the period is within 0.05% of 86,164 s.
    expect(periodSeconds(RE + 35786) / 86164.1).toBeCloseTo(1, 3);
  });

  it("gives ~7.66 km/s circular speed at 420 km", () => {
    expect(circularSpeed(RE + 420)).toBeCloseTo(7.66, 2);
  });

  it("mean motion and period are consistent", () => {
    const a = RE + 550;
    expect(meanMotion(a) * periodSeconds(a)).toBeCloseTo(TAU, 12);
  });
});

describe("J2 nodal precession", () => {
  it("is zero for a polar orbit", () => {
    expect(nodalPrecessionRate(RE + 800, Math.cos(90 * DEG))).toBeCloseTo(0, 15);
  });

  it("drifts west (negative) for prograde orbits and east for retrograde", () => {
    expect(nodalPrecessionRate(RE + 550, Math.cos(53 * DEG))).toBeLessThan(0);
    expect(nodalPrecessionRate(RE + 550, Math.cos(97.6 * DEG))).toBeGreaterThan(0);
  });

  it("makes ~98.6° at 800 km sun-synchronous (≈ +0.9856°/day, one turn per year)", () => {
    // Circular orbit + spherical-Earth radius makes this a few % off the textbook value.
    const degPerDay = (nodalPrecessionRate(RE + 800, Math.cos(98.6 * DEG)) * 86400) / DEG;
    expect(degPerDay).toBeGreaterThan(0.95);
    expect(degPerDay).toBeLessThan(1.1);
  });

  it("is about −5°/day for Starlink's 53° shell at 550 km", () => {
    const degPerDay = (nodalPrecessionRate(RE + 550, Math.cos(53 * DEG)) * 86400) / DEG;
    expect(degPerDay).toBeCloseTo(-4.5, 0);
  });
});

describe("orbitPosition", () => {
  it("always sits at distance a from the Earth's centre", () => {
    for (const [inc, raan, u] of [
      [0, 0, 0],
      [53, 1, 2],
      [98, 4, 5.5],
      [180, 3, 1],
    ]) {
      const i = inc * DEG;
      expect(norm(orbitPosition(7000, Math.cos(i), Math.sin(i), raan, u))).toBeCloseTo(7000, 6);
    }
  });

  it("is on the ascending node at u = 0", () => {
    const raan = 0.7;
    const p = orbitPosition(7000, Math.cos(1), Math.sin(1), raan, 0);
    expect(p[0]).toBeCloseTo(7000 * Math.cos(raan), 9);
    expect(p[1]).toBeCloseTo(7000 * Math.sin(raan), 9);
    expect(p[2]).toBeCloseTo(0, 9);
  });

  it("reaches latitude equal to the inclination at u = 90°", () => {
    const i = 53 * DEG;
    const p = orbitPosition(7000, Math.cos(i), Math.sin(i), 0, Math.PI / 2);
    expect(Math.asin(p[2] / 7000) / DEG).toBeCloseTo(53, 9);
  });

  it("stays in the equatorial plane for i = 0", () => {
    for (let u = 0; u < TAU; u += 0.5) expect(orbitPosition(7000, 1, 0, 0.3, u)[2]).toBeCloseTo(0, 12);
  });
});

describe("rotateSmall (incremental propagation)", () => {
  it("matches exact trig to O(d^4) in one step", () => {
    const th = 1.2,
      d = 0.04;
    const [c, s] = rotateSmall(Math.cos(th), Math.sin(th), d);
    expect(Math.abs(c - Math.cos(th + d))).toBeLessThan(d ** 4);
    expect(Math.abs(s - Math.sin(th + d))).toBeLessThan(d ** 4);
  });

  it("drifts slowly over the 90 frames between exact re-syncs", () => {
    // ~200x warp at 60 fps on the fastest LEO orbit: d = n·dt ≈ 0.00125 · 3.3 s
    const d = 0.00125 * 3.3;
    let c = 1,
      s = 0;
    for (let i = 0; i < 90; i++) [c, s] = rotateSmall(c, s, d);
    expect(Math.hypot(c - Math.cos(90 * d), s - Math.sin(90 * d))).toBeLessThan(1e-6);
  });
});

describe("wrapAngle", () => {
  it("maps into [0, 2π)", () => {
    for (const x of [-10, -TAU, 0, 1, TAU, 100]) {
      const w = wrapAngle(x);
      expect(w).toBeGreaterThanOrEqual(0);
      expect(w).toBeLessThan(TAU);
      expect(Math.cos(w)).toBeCloseTo(Math.cos(x), 9);
    }
  });
});

describe("fragmentElements (break-up kicks)", () => {
  const parent = { a: RE + 550, inc: 53 * DEG, raan: 1, u: 0.5 };

  it("returns the parent orbit for a zero kick", () => {
    const f = fragmentElements(parent, { dvT: 0, dvN: 0, dvR: 0 });
    expect(f.a).toBeCloseTo(parent.a, 9);
    expect(f.inc).toBeCloseTo(parent.inc, 12);
    expect(f.raan).toBeCloseTo(parent.raan, 12);
  });

  it("raises the orbit by Δa/a ≈ 2Δv/v for a prograde kick", () => {
    const dv = 50; // m/s
    const f = fragmentElements(parent, { dvT: dv, dvN: 0, dvR: 0 });
    const v = circularSpeed(parent.a) * 1000;
    expect((f.a - parent.a) / parent.a).toBeCloseTo((2 * dv) / v, 9);
    expect(f.a).toBeGreaterThan(parent.a);
  });

  it("tilts the plane most when kicked at the node (u = 0)", () => {
    const atNode = fragmentElements({ ...parent, u: 0 }, { dvT: 0, dvN: 50, dvR: 0 });
    const atApex = fragmentElements({ ...parent, u: Math.PI / 2 }, { dvT: 0, dvN: 50, dvR: 0 });
    expect(Math.abs(atNode.inc - parent.inc)).toBeGreaterThan(Math.abs(atApex.inc - parent.inc));
    expect(Math.abs(atApex.raan - parent.raan)).toBeGreaterThan(Math.abs(atNode.raan - parent.raan));
  });
});
