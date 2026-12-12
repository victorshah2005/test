import { describe, it, expect } from "vitest";
import { EARTH_RADIUS_KM as RE } from "../src/core/constants.js";
import { shellVolume, annualHitRate, probAtLeastOne, formatOdds, hitOdds } from "../src/sim/risk.js";

describe("kinetic-gas collision odds", () => {
  it("computes shell volume as surface area × thickness", () => {
    expect(shellVolume(550)).toBeCloseTo(4 * Math.PI * (RE + 550) ** 2 * 50, 3);
  });

  it("scales linearly with the number of objects", () => {
    const V = shellVolume(800);
    expect(annualHitRate(2000, V) / annualHitRate(1000, V)).toBeCloseTo(2, 12);
  });

  it("gives ~1 in 10,000 per year for 1,000 objects in a 50 km shell at 550 km", () => {
    // 1,000 / 3.0e10 km³ × 1e-5 km² × 10 km/s × 3.156e7 s ≈ 1.05e-4
    expect(annualHitRate(1000, shellVolume(550))).toBeCloseTo(1.05e-4, 5);
  });

  it("converts a Poisson rate to P(at least one)", () => {
    expect(probAtLeastOne(0)).toBe(0);
    expect(probAtLeastOne(1)).toBeCloseTo(1 - 1 / Math.E, 12);
    expect(probAtLeastOne(1e-6)).toBeCloseTo(1e-6, 10); // small-rate limit
  });

  it("is only defined between 250 and 2,000 km", () => {
    const bins = Array.from({ length: 35 }, (_, k) => ({ lo: 250 + k * 50, a: 100, d: 100 }));
    expect(hitOdds(200, bins)).toBeNull();
    expect(hitOdds(2000, bins)).toBeNull();
    const o = hitOdds(800, bins);
    expect(o.untracked / o.tracked).toBeCloseTo(25, 9); // 50 × 100 debris vs 200 tracked
  });
});

describe("formatOdds", () => {
  it("uses percent for likely events and '1 in N' with two significant figures otherwise", () => {
    expect(formatOdds(0.25)).toBe("25.0%");
    expect(formatOdds(0.01)).toBe("1.0%");
    expect(formatOdds(1 / 3456)).toBe("1 in 3,500");
    expect(formatOdds(1 / 34567)).toBe("1 in 35,000");
    expect(formatOdds(1 / 7)).toBe("14.3%");
  });
});
