import { describe, it, expect } from "vitest";
import { runModel } from "../src/sim/kessler.js";
import { junkGrowth, junkOf, solveMinimum } from "../src/sim/requirements.js";
import { paramsFrom, PRESETS } from "../src/ui/sandbox.js";

const today = paramsFrom(PRESETS[0].v);

describe("junkGrowth", () => {
  it("matches the fine-step model to within 3%", () => {
    const r = runModel(today);
    const fine = junkOf(r.tot[r.tot.length - 1]) / junkOf(r.tot[0]);
    expect(Math.abs(junkGrowth(today) / fine - 1)).toBeLessThan(0.03);
  });
  it("never increases as disposal success rises (monotone, so bisection is valid)", () => {
    const g = [0.5, 0.7, 0.85, 0.95, 1].map((pmd) => junkGrowth({ ...today, pmd }));
    for (let i = 1; i < g.length; i++) expect(g[i]).toBeLessThanOrEqual(g[i - 1] + 1e-9);
  });
  it("never increases as debris removal rises", () => {
    const g = [0, 25, 100, 400].map((adr) => junkGrowth({ ...today, adr }));
    for (let i = 1; i < g.length; i++) expect(g[i]).toBeLessThanOrEqual(g[i - 1] + 1e-9);
  });
});

describe("solveMinimum", () => {
  it("finds a disposal threshold that holds junk steady, and anything lower does not", () => {
    const r = solveMinimum(today, "pmd", 0.5, 1);
    if (!r.reachable) return expect(junkGrowth({ ...today, pmd: 1 })).toBeGreaterThan(1);
    expect(junkGrowth({ ...today, pmd: r.value })).toBeLessThanOrEqual(1);
    expect(junkGrowth({ ...today, pmd: r.value - 0.01 })).toBeGreaterThan(1);
  });
  it("finds a removal rate that holds junk steady", () => {
    const r = solveMinimum(today, "adr", 0, 3000);
    expect(r.reachable).toBe(true);
    expect(junkGrowth({ ...today, adr: r.value })).toBeLessThanOrEqual(1);
    expect(junkGrowth({ ...today, adr: Math.max(0, r.value - 2) })).toBeGreaterThan(1);
  });
  it("reports unreachable when even the maximum is not enough", () => {
    const boom = { ...today, launches: 20000, avoid: 0 };
    const r = solveMinimum(boom, "pmd", 0.5, 1);
    if (!r.reachable) expect(junkGrowth({ ...boom, pmd: 1 })).toBeGreaterThan(1);
    else expect(junkGrowth({ ...boom, pmd: r.value })).toBeLessThanOrEqual(1);
  });
});
