/**
 * "What would it take?" Solve for the smallest clean-up effort that keeps the junk
 * population (dead satellites + fragments) from growing over the model horizon.
 *
 * junkGrowth(p) = junk(final year) / junk(today). Both disposal success (pmd) and
 * active debris removal (adr) only ever take objects out of orbit, so junkGrowth is
 * non-increasing in each of them (checked on a grid in test/requirements.test.js).
 * For a monotone function, bisection on [lo, hi] finds the threshold to within
 * (hi − lo) / 2^iters, which is why 12 iterations give pmd to ±0.01 percentage
 * points and adr to better than ±1 tow a year.
 */
import { runModel } from "./kessler.js";

export const junkOf = (t) => t.D + t.N;

/** Ratio of junk at the horizon to junk today, using a coarser 0.1-year step. */
export function junkGrowth(p) {
  const r = runModel({ ...p, rng: undefined, dt: 0.1, lite: true });
  return junkOf(r.tot[r.tot.length - 1]) / junkOf(r.tot[0]);
}

/**
 * Bisection as a step-by-step iterator so the UI can run one model per tick.
 * Yields nothing useful; its return value is {reachable, value}.
 */
export function* solveSteps(p, key, lo, hi, { target = 1, iters = 12 } = {}) {
  const g = (x) => junkGrowth({ ...p, [key]: x });
  if (g(hi) > target) return { reachable: false, value: hi };
  yield;
  if (g(lo) <= target) return { reachable: true, value: lo };
  for (let i = 0; i < iters; i++) {
    yield;
    const m = (lo + hi) / 2;
    if (g(m) <= target) hi = m;
    else lo = m;
  }
  return { reachable: true, value: hi };
}

/** Synchronous solve (tests and scripts). */
export function solveMinimum(p, key, lo, hi, opts) {
  const it = solveSteps(p, key, lo, hi, opts);
  let r = it.next();
  while (!r.done) r = it.next();
  return r.value;
}

/** Search ranges: disposal 50–100%, removal from the current setting up to 3,000 a year. */
export const ranges = (p) => ({ pmd: [0.5, 1], adr: [p.adr, 3000] });

/**
 * Solve both requirements without freezing the page (one model run per setTimeout).
 * Returns a cancel function; onDone gets {growth, pmd, adr}.
 */
export function requirementsAsync(p, { onDone, delay = 400 }) {
  let cancelled = false,
    timer = 0;
  const growth = junkGrowth(p);
  const out = { growth };
  const jobs = [
    ["pmd", solveSteps(p, "pmd", ...ranges(p).pmd)],
    ["adr", solveSteps(p, "adr", ...ranges(p).adr)],
  ];
  const tick = () => {
    if (cancelled) return;
    const [key, it] = jobs[0];
    const r = it.next();
    if (r.done) {
      out[key] = r.value;
      jobs.shift();
      if (!jobs.length) return onDone(out);
    }
    timer = setTimeout(tick, 0);
  };
  timer = setTimeout(tick, delay);
  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}
