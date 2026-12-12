import { describe, it, expect } from "vitest";
import { mulberry32 } from "../src/core/rng.js";
import { meanFragmentLife, fragmentLife, YEAR_S } from "../src/sim/decay.js";

describe("fragment decay", () => {
  it("lasts a few years at 550 km but centuries at 865 km", () => {
    expect(meanFragmentLife(550) / YEAR_S).toBeGreaterThan(1);
    expect(meanFragmentLife(550) / YEAR_S).toBeLessThan(5);
    expect(meanFragmentLife(865) / YEAR_S).toBeGreaterThan(100);
  });
  it("samples an exponential distribution with the right mean and median", () => {
    const r = mulberry32(7),
      n = 50000,
      xs = Array.from({ length: n }, () => fragmentLife(550, r()));
    const mean = xs.reduce((a, b) => a + b, 0) / n;
    expect(mean / meanFragmentLife(550)).toBeCloseTo(1, 1);
    const median = xs.sort((a, b) => a - b)[n >> 1];
    expect(median / meanFragmentLife(550)).toBeCloseTo(Math.LN2, 1);
  });
});
