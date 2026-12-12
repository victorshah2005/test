/**
 * The heavy sandbox jobs as plain functions of plain data, so the same code runs
 * inside the Web Worker (src/sim/worker.js) and, as a fallback, on the main thread.
 */
import { stochasticRun, summarise } from "./ensemble.js";
import { junkGrowth, solveMinimum, ranges } from "./requirements.js";

/** 30 randomised runs -> {lo, mid, hi, collisions}. */
export function ensembleJob(params, count = 30) {
  const runs = [];
  for (let i = 0; i < count; i++) runs.push(stochasticRun(params, i));
  return summarise(runs);
}

/** Smallest disposal rate and tow rate that stop junk growing -> {growth, pmd, adr}. */
export function requirementsJob(params) {
  const r = ranges(params);
  return {
    growth: junkGrowth(params),
    pmd: solveMinimum(params, "pmd", ...r.pmd),
    adr: solveMinimum(params, "adr", ...r.adr),
  };
}

export const JOBS = { ensemble: ensembleJob, requirements: requirementsJob };

/** Run one message {id, type, params} and return the reply {id, type, result}. */
export function handle({ id, type, params }) {
  const fn = JOBS[type];
  if (!fn) return { id, type, error: `unknown job ${type}` };
  return { id, type, result: fn(params) };
}
