import { describe, it, expect } from "vitest";
import {
  crashClock,
  shellRate,
  sampleFirstCollision,
  meanRelativeSpeed,
  clockWords,
  CROSS_SECTIONS_KM2,
} from "../src/sim/crashclock.js";
import { shellVolume } from "../src/sim/risk.js";
import { mulberry32, gaussian } from "../src/core/rng.js";
import { createCatalogue, createGroups, populateToday, altitudeCensus } from "../src/core/catalogue.js";

const bin = (lo, a, d) => ({ lo, a, d });

describe("CRASH Clock", () => {
  it("uses v̄ᵣ = 4/3 of orbital speed: about 10 km/s at 550 km", () => {
    expect(meanRelativeSpeed(550)).toBeGreaterThan(10);
    expect(meanRelativeSpeed(550)).toBeLessThan(10.2);
  });

  it("reduces to the single-population formula Γ = ½ n² A v V", () => {
    const N = 5000,
      h = 575,
      V = shellVolume(h);
    const expected = 0.5 * (N / V) ** 2 * CROSS_SECTIONS_KM2.intact * meanRelativeSpeed(h) * V;
    expect(shellRate(bin(550, N, 0))).toBeCloseTo(expected, 15);
  });

  it("scales with the square of the population, so doubling it quarters τ", () => {
    const one = crashClock([bin(550, 4000, 2000)]).tauDays,
      two = crashClock([bin(550, 8000, 4000)]).tauDays;
    expect(one / two).toBeCloseTo(4, 10);
  });

  it("reproduces the published 2.5 days (May 2026) from this page's catalogue to within 20%", () => {
    const rng = mulberry32(20261212);
    const cat = createCatalogue(130000, { rng, gauss: gaussian(rng) });
    populateToday(cat);
    const { tauDays } = crashClock(altitudeCensus(cat, cat.count, createGroups()));
    expect(tauDays).toBeGreaterThan(2.5 * 0.8);
    expect(tauDays).toBeLessThan(2.5 * 1.2);
  });

  it("samples first-collision times with mean τ and shells by rate", () => {
    const bins = [bin(500, 1000, 0), bin(550, 3000, 0)];
    const c = crashClock(bins),
      rng = mulberry32(7);
    let sum = 0,
      upper = 0;
    const N = 20000;
    for (let i = 0; i < N; i++) {
      const s = sampleFirstCollision(c, bins, rng);
      sum += s.days;
      if (s.shell === 1) upper++;
    }
    expect(sum / N / c.tauDays).toBeCloseTo(1, 1);
    expect(upper / N).toBeCloseTo(c.rates[1] / c.total, 1);
  });

  it("words durations", () => {
    expect(clockWords(164)).toBe("164 days");
    expect(clockWords(2.85)).toBe("2.9 days");
    expect(clockWords(0.25)).toBe("6 hours");
    expect(clockWords(0.02)).toBe("29 minutes");
  });
});
