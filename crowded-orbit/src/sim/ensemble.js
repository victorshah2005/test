/**
 * Monte Carlo ensemble: rerun the shell model with random collision draws and
 * summarise the spread as percentile bands.
 */
import { runModel, totalOf } from "./kessler.js";
import { mulberry32 } from "../core/rng.js";

/** Empirical quantile (nearest-rank) of an unsorted array, f in [0, 1]. */
export function quantile(values, f) {
  const a = values.slice().sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.floor(f * a.length))];
}

/** Seed for run i: distinct, reproducible streams (7919 is prime). */
export const runSeed = (i) => i * 7919 + 13;

/** One stochastic run, reduced to what the band needs. */
export function stochasticRun(params, i) {
  const r = runModel({ ...params, rng: mulberry32(runSeed(i)) });
  return { totals: r.tot.map(totalOf), collisions: r.cum };
}

/**
 * Per-year 10th / 50th / 90th percentiles across runs.
 * @param {{totals:number[]}[]} runs
 */
export function summarise(runs) {
  const T = runs[0].totals.length;
  const out = { lo: [], mid: [], hi: [], collisions: runs.map((r) => r.collisions) };
  for (let i = 0; i < T; i++) {
    const column = runs.map((r) => r.totals[i]);
    out.lo.push(quantile(column, 0.1));
    out.mid.push(quantile(column, 0.5));
    out.hi.push(quantile(column, 0.9));
  }
  return out;
}

/**
 * Run `count` simulations a few at a time without freezing the page: each chunk runs
 * inside a setTimeout so the browser can paint and handle input between chunks.
 * Returns a cancel function. Starting a new ensemble should cancel the old one.
 */
export function runEnsembleAsync(params, { count = 30, perChunk = 3, delay = 250, onDone }) {
  let cancelled = false,
    timer = 0;
  const runs = [];
  const chunk = () => {
    if (cancelled) return;
    for (let j = 0; j < perChunk && runs.length < count; j++) runs.push(stochasticRun(params, runs.length));
    if (runs.length < count) timer = setTimeout(chunk, 0);
    else onDone(summarise(runs));
  };
  timer = setTimeout(chunk, delay);
  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}
