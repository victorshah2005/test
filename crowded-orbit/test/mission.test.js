import { describe, it, expect } from "vitest";
import {
  ssoInclination,
  naturalDecayYears,
  deorbitDeltaV,
  propellantKg,
  missionReport,
  descentRate,
  SIZES,
  HORIZON_YEARS,
} from "../src/sim/mission.js";
import { lifetimeYears } from "../src/sim/kessler.js";
import { nodalPrecessionRate } from "../src/core/orbit.js";
import { EARTH_RADIUS_KM as RE, DEG } from "../src/core/constants.js";
import { tiltedRaan, yearsWords } from "../src/ui/mission.js";

const bins = Array.from({ length: 35 }, (_, k) => ({ lo: 250 + k * 50, a: 300, d: 600 }));
const small = SIZES[1];

describe("sun-synchronous inclination", () => {
  it("matches published values (~97.4° at 500 km, ~98.6° at 800 km)", () => {
    expect(ssoInclination(500)).toBeCloseTo(97.4, 1);
    expect(ssoInclination(800)).toBeCloseTo(98.6, 1);
  });
  it("makes the node drift exactly once round per tropical year", () => {
    const h = 700,
      i = ssoInclination(h) * DEG;
    const perYear = nodalPrecessionRate(RE + h, Math.cos(i)) * 365.2422 * 86400;
    expect(perYear).toBeCloseTo(2 * Math.PI, 9);
  });
  it("has no solution above ~5,980 km, where J2 is too weak", () => {
    expect(ssoInclination(5900)).not.toBeNull();
    expect(ssoInclination(6100)).toBeNull();
  });
});

describe("decay and disposal", () => {
  it("scales the model's drag lifetime by mass per area", () => {
    expect(naturalDecayYears(600, 100)).toBeCloseTo(lifetimeYears(600), 12);
    expect(naturalDecayYears(600, 50)).toBeCloseTo(lifetimeYears(600) / 2, 12);
  });
  it("deorbit Δv from 550 to a 250 km perigee is about 85 m/s, and grows with height", () => {
    expect(deorbitDeltaV(550)).toBeGreaterThan(80);
    expect(deorbitDeltaV(550)).toBeLessThan(90);
    expect(deorbitDeltaV(1200)).toBeGreaterThan(deorbitDeltaV(800));
    expect(deorbitDeltaV(250)).toBeCloseTo(0, 9);
  });
  it("uses the rocket equation for propellant", () => {
    expect(propellantKg(100, 0, 220)).toBe(0);
    expect(propellantKg(100, 9.80665 * 220, 220)).toBeCloseTo(100 * (Math.E - 1), 9);
  });
});

describe("mission report", () => {
  it("thrusters make any height meet the 5-year rule; drifting from 800 km fails both", () => {
    const base = { h: 800, years: 5, size: small };
    expect(missionReport({ ...base, thrusters: true }, bins).rule).toBe("five");
    expect(missionReport({ ...base, thrusters: false }, bins).rule).toBe("fail");
  });
  it("a dead satellite drifting down adds risk that thrusters remove", () => {
    const base = { h: 800, years: 5, size: small };
    const off = missionReport({ ...base, thrusters: false }, bins),
      on = missionReport({ ...base, thrusters: true }, bins);
    expect(on.hits.afterMission).toBe(0);
    expect(off.hits.undodgeable).toBeGreaterThan(on.hits.undodgeable * 5);
    expect(off.hits.dodgeable).toBeCloseTo(on.hits.dodgeable, 12);
  });
  it("hit rates scale linearly with cross-section and mission length", () => {
    const r = (size, years) => missionReport({ h: 600, years, size, thrusters: true }, bins).hits.dodgeable;
    expect(r({ mass: 10, area: 2 }, 4) / r({ mass: 10, area: 1 }, 4)).toBeCloseTo(2, 12);
    expect(r(small, 10) / r(small, 5)).toBeCloseTo(2, 12);
  });
  it("flags satellites too low to last the mission without thrust", () => {
    expect(missionReport({ h: 350, years: 5, size: small, thrusters: false }, bins).fallsEarly).toBe(true);
    expect(missionReport({ h: 350, years: 5, size: small, thrusters: true }, bins).fallsEarly).toBe(false);
  });
  it("counts the descent for at most the horizon", () => {
    // with uniform bins the rate per year is the same everywhere, so time is the only factor
    const perYear = descentRate(300, bins, 10, 1e9, 1, 1); // 1 year cap
    const capped = descentRate(1500, bins, 10, 100);
    expect(capped.tracked).toBeLessThanOrEqual(perYear.tracked * HORIZON_YEARS * 1.2);
  });
});

describe("mission UI helpers", () => {
  it("words decay times", () => {
    expect(yearsWords(0.25)).toBe("3 months");
    expect(yearsWords(7.4)).toBe("7 years");
    expect(yearsWords(318)).toBe("about 320 years");
    expect(yearsWords(2e5)).toBe("more than 1,000 years");
  });
  it("picks a node angle in a full turn", () => {
    const O = tiltedRaan(550, 97.6, -0.6, 0.38);
    expect(O).toBeGreaterThanOrEqual(0);
    expect(O).toBeLessThan(2 * Math.PI);
  });
});
