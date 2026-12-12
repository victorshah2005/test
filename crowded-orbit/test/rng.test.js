import { describe, it, expect } from "vitest";
import { mulberry32, gaussian } from "../src/core/rng.js";

describe("mulberry32", () => {
  it("is reproducible", () => {
    const a = mulberry32(42),
      b = mulberry32(42);
    for (let i = 0; i < 100; i++) expect(a()).toBe(b());
  });
  it("stays in [0, 1) with mean ≈ 0.5", () => {
    const r = mulberry32(7);
    let sum = 0;
    for (let i = 0; i < 1e5; i++) {
      const x = r();
      expect(x >= 0 && x < 1).toBe(true);
      sum += x;
    }
    expect(sum / 1e5).toBeCloseTo(0.5, 2);
  });
});

describe("gaussian", () => {
  it("has mean 0 and standard deviation 1", () => {
    const g = gaussian(mulberry32(3));
    const n = 1e5;
    let s = 0,
      s2 = 0;
    for (let i = 0; i < n; i++) {
      const x = g();
      s += x;
      s2 += x * x;
    }
    expect(s / n).toBeCloseTo(0, 1);
    expect(Math.sqrt(s2 / n - (s / n) ** 2)).toBeCloseTo(1, 1);
  });
});
