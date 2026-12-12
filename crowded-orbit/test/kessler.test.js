import { describe, it, expect } from "vitest";
import { mulberry32 } from "../src/core/rng.js";
import { runModel, initialPopulation, lifetimeYears, samplePoisson, totalOf, SHELLS } from "../src/sim/kessler.js";
import { quantile, summarise, stochasticRun } from "../src/sim/ensemble.js";
import { paramsFrom, PRESETS, verdictOf } from "../src/ui/sandbox.js";

const sum = (a) => a.reduce((x, y) => x + y, 0);
const today = paramsFrom(PRESETS[0].v);
const quiet = { launches: 0, pmd: 0, avoid: 0, adr: 0, years: 50, solar: 1, explode: 0, kf: 0 };

describe("lifetimeYears", () => {
  it("is ~0.1 years at 300 km and grows exponentially with altitude", () => {
    expect(lifetimeYears(300)).toBeCloseTo(0.1, 12);
    expect(lifetimeYears(362) / lifetimeYears(300)).toBeCloseTo(Math.E, 9); // 62 km scale height
  });
  it("shrinks when the Sun is busy (denser upper atmosphere)", () => {
    expect(lifetimeYears(600, 1.6)).toBeLessThan(lifetimeYears(600, 1));
  });
});

describe("samplePoisson", () => {
  for (const m of [0.1, 4, 120]) {
    it(`has mean ≈ variance ≈ ${m}`, () => {
      const r = mulberry32(99);
      const n = 40000,
        xs = Array.from({ length: n }, () => samplePoisson(m, r));
      const mean = sum(xs) / n,
        variance = sum(xs.map((x) => (x - mean) ** 2)) / n;
      expect(mean / m).toBeCloseTo(1, 1);
      // Bernoulli branch has variance m(1−m), so allow that for tiny m
      expect(variance / m).toBeGreaterThan(0.85);
      expect(variance / m).toBeLessThan(1.15);
    });
  }
  it("never returns a negative count", () => {
    const r = mulberry32(1);
    for (let i = 0; i < 1000; i++) expect(samplePoisson(31, r)).toBeGreaterThanOrEqual(0);
    expect(samplePoisson(0, r)).toBe(0);
  });
});

describe("initialPopulation", () => {
  it("matches the December 2026 starting counts", () => {
    const { S, D, N } = initialPopulation();
    expect(S).toHaveLength(SHELLS.n);
    expect(sum(S)).toBeCloseTo(16088, 6);
    expect(sum(D)).toBeCloseTo(4000, 6);
    expect(sum(N)).toBeCloseTo(24600, 6);
  });
});

describe("runModel", () => {
  it("records one snapshot per year", () => {
    const r = runModel({ ...today, years: 20 });
    expect(r.years).toHaveLength(21);
    expect(r.years[20]).toBeCloseTo(20, 9);
    expect(r.heat[0]).toHaveLength(SHELLS.n);
  });

  it("only loses objects when nothing is added (drag drains the lowest shell)", () => {
    const r = runModel(quiet);
    const totals = r.tot.map(totalOf);
    for (let i = 1; i < totals.length; i++) expect(totals[i]).toBeLessThanOrEqual(totals[i - 1] + 1e-6);
    expect(r.cum).toBe(0);
  });

  it("conserves retiring satellites as derelicts when disposal fails (pmd = 0)", () => {
    // turn drag off by making the Sun absurdly quiet: residence times become huge
    const r = runModel({ ...quiet, years: 5, solar: 1e-9 });
    expect(totalOf(r.tot[5])).toBeCloseTo(totalOf(r.tot[0]), 3);
    expect(r.tot[5].S).toBeLessThan(r.tot[0].S);
    expect(r.tot[5].D).toBeGreaterThan(r.tot[0].D);
  });

  it("is calibrated to roughly one catastrophic collision per decade or two today", () => {
    const r = runModel({ ...today, years: 15 });
    const perYear = sum(r.col.slice(1, 16)) / 15;
    expect(1 / perYear).toBeGreaterThan(5);
    expect(1 / perYear).toBeLessThan(40);
  });

  it("gets worse with more launches and better with debris removal", () => {
    const at100 = (p) => totalOf(runModel({ ...p, years: 100 }).tot[100]);
    expect(at100({ ...today, launches: 12000 })).toBeGreaterThan(at100(today));
    const derelicts = (p) => runModel({ ...p, years: 50 }).tot[50].D;
    expect(derelicts({ ...today, adr: 60 })).toBeLessThan(derelicts(today));
  });

  it("is reproducible in Monte Carlo mode for a seed", () => {
    const a = runModel({ ...today, years: 30, rng: mulberry32(5) });
    const b = runModel({ ...today, years: 30, rng: mulberry32(5) });
    expect(a.cum).toBe(b.cum);
    expect(a.tot.map(totalOf)).toEqual(b.tot.map(totalOf));
    expect(a.heat).toHaveLength(0); // heat map only for the deterministic run
  });

  it("Monte Carlo runs scatter around the deterministic answer", () => {
    const det = totalOf(runModel({ ...today, years: 60 }).tot[60]);
    const runs = Array.from({ length: 12 }, (_, i) => stochasticRun({ ...today, years: 60 }, i));
    const s = summarise(runs);
    expect(s.lo[60]).toBeLessThanOrEqual(s.mid[60]);
    expect(s.mid[60]).toBeLessThanOrEqual(s.hi[60]);
    expect(s.mid[60] / det).toBeGreaterThan(0.8);
    expect(s.mid[60] / det).toBeLessThan(1.25);
  });
});

describe("verdicts for the presets", () => {
  const tagFor = (i) => verdictOf(runModel(paramsFrom(PRESETS[i].v))).tag;
  it("today's rules are worsening, the boom and no-steering cases are worse, clean-up holds", () => {
    expect(tagFor(0)).toMatch(/Worsening/);
    expect(tagFor(1)).not.toMatch(/Holding/);
    expect(tagFor(2)).not.toMatch(/Holding/);
    expect(tagFor(3)).toMatch(/Holding/);
  });
});

describe("quantile", () => {
  it("uses nearest rank on a sorted copy", () => {
    const xs = [5, 1, 4, 2, 3];
    expect(quantile(xs, 0)).toBe(1);
    expect(quantile(xs, 0.5)).toBe(3);
    expect(quantile(xs, 1)).toBe(5);
    expect(xs).toEqual([5, 1, 4, 2, 3]); // input untouched
  });
});
